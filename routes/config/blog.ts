import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import multer from "multer";
import { prisma } from "../../lib/prisma.js";
import {
    readAllBlogPosts,
    readPublishedBlogPosts,
    sanitizeBlogImageKey,
    sanitizeBlogImageUrl,
    sanitizeBlogPostRecord,
    slugifyBlogTitle,
    writeBlogPosts,
    type BlogPostRecord,
} from "../../lib/blog-posts.js";
import {
    ALLOWED_BLOG_IMAGE_MIMES,
    MAX_BLOG_IMAGE_BYTES,
    deleteBlogImageFromR2,
    getBlogImageFromR2,
    isSafeBlogImageFileName,
    uploadBlogImageToR2,
} from "../../lib/r2-storage.js";

const router = Router();

const blogImageUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: MAX_BLOG_IMAGE_BYTES,
        files: 1,
    },
    fileFilter: (_req, file, cb) => {
        const cleanMime = (file.mimetype || "").split(";")[0]?.trim().toLowerCase() || "";
        if (!ALLOWED_BLOG_IMAGE_MIMES.has(cleanMime)) {
            cb(new Error("Unsupported image format. Please upload a PNG, JPG, JPEG, or WebP image."));
            return;
        }
        cb(null, true);
    },
});

function handleOptionalBlogImageUpload(req: Request, res: Response, next: NextFunction) {
    if (!req.is("multipart/form-data")) {
        return next();
    }

    blogImageUpload.single("image")(req, res, (err: unknown) => {
        if (!err) return next();

        if (err instanceof multer.MulterError) {
            const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
            const message =
                err.code === "LIMIT_FILE_SIZE"
                    ? "Blog image exceeds the 5MB size limit."
                    : err.code === "LIMIT_UNEXPECTED_FILE"
                      ? 'Unexpected file field. Please upload using the "image" field.'
                      : "Invalid blog image upload.";
            return res.status(status).json({ success: false, message });
        }

        const message = err instanceof Error ? err.message : "Invalid blog image upload.";
        return res.status(400).json({ success: false, message });
    });
}

const BLOG_MEDIA_GRANT_PREFIX = "__blog_media_grant:";
const SAFE_BLOG_GRANT_RE = /^[a-f0-9]{64}$/;

type AdminSecretCandidate = {
    envName: string;
    secret: string;
};

const BACKEND_ADMIN_SECRET_ENVS = [
    "ADMIN_SECRETE_KEY",
    "ADMIN_SECRET_KEY",
    "ADMIN_JWT_SECRET",
    "SECRETE_KEY",
    "SECRET_KEY",
    "JWT_SECRET",
] as const;

function getAdminJwtSecrets(): AdminSecretCandidate[] {
    const seen = new Set<string>();
    const secrets: AdminSecretCandidate[] = [];
    for (const envName of BACKEND_ADMIN_SECRET_ENVS) {
        const clean = (process.env[envName] || "").trim();
        if (!clean) continue;
        if (!seen.has(clean)) {
            seen.add(clean);
            secrets.push({ envName, secret: clean });
        }
        if (
            clean.length >= 2 &&
            ((clean.startsWith("'") && clean.endsWith("'")) ||
                (clean.startsWith('"') && clean.endsWith('"')))
        ) {
            const unquoted = clean.slice(1, -1).trim();
            if (unquoted && !seen.has(unquoted)) {
                seen.add(unquoted);
                secrets.push({ envName, secret: unquoted });
            }
        }
    }
    return secrets;
}

type GrantConsumeResult =
    | { ok: true; adminEmail: string }
    | { ok: false; reason: "grant_invalid" | "grant_not_found" | "grant_expired" };

async function getPostgresIdentityAndNowMs(): Promise<{ db: string; schema: string; nowMs: number } | null> {
    try {
        const rows = (await prisma.$queryRawUnsafe(
            "SELECT current_database() AS db, current_schema() AS schema, (EXTRACT(EPOCH FROM NOW()) * 1000)::double precision AS now_ms"
        )) as Array<{ db?: unknown; schema?: unknown; now_ms?: unknown }> | undefined;
        const row = rows?.[0];
        const val = Number(row?.now_ms);
        if (!Number.isFinite(val) || val <= 0) return null;
        return {
            db: typeof row?.db === "string" ? row.db : "unknown",
            schema: typeof row?.schema === "string" ? row.schema : "unknown",
            nowMs: val,
        };
    } catch {
        return null;
    }
}

async function consumeAdminMediaGrant(rawGrant: string): Promise<GrantConsumeResult> {
    if (!SAFE_BLOG_GRANT_RE.test(rawGrant)) {
        console.warn("[blog-admin-auth] grant lookup rejected", { status: "grant_invalid_format" });
        return { ok: false, reason: "grant_invalid" };
    }

    const grantHash = crypto.createHash("sha256").update(rawGrant).digest("hex");
    const hashPrefix = grantHash.slice(0, 8);
    const key = `${BLOG_MEDIA_GRANT_PREFIX}${grantHash}`;
    const pgInfo = await getPostgresIdentityAndNowMs();
    const record = await prisma.platformSetting.findUnique({ where: { key } });
    const consumed = await prisma.platformSetting.deleteMany({ where: { key } });
    if (!record || consumed.count !== 1) {
        console.warn("[blog-admin-auth] grant lookup failed", {
            hashPrefix,
            status: "grant_not_found",
            recordFound: Boolean(record),
            consumedCount: consumed.count,
            db: pgInfo?.db || "unknown",
            schema: pgInfo?.schema || "unknown",
        });
        return { ok: false, reason: "grant_not_found" };
    }

    const payload = record.value as {
        adminEmail?: unknown;
        action?: unknown;
        expiresAt?: unknown;
        clockSource?: unknown;
    } | null;
    const expiresAt = typeof payload?.expiresAt === "number" ? payload.expiresAt : 0;
    const adminEmail = typeof payload?.adminEmail === "string" ? payload.adminEmail.trim() : "";
    if (payload?.action !== "blog_media" || !adminEmail) {
        console.warn("[blog-admin-auth] grant lookup rejected", {
            hashPrefix,
            status: "grant_invalid_payload",
            db: pgInfo?.db || "unknown",
            schema: pgInfo?.schema || "unknown",
        });
        return { ok: false, reason: "grant_invalid" };
    }

    const clockSource = payload?.clockSource === "pg" && pgInfo ? "pg" : "js";
    const nowMs = clockSource === "pg" && pgInfo ? pgInfo.nowMs : Date.now();
    if (expiresAt <= nowMs) {
        console.warn("[blog-admin-auth] grant expired", {
            hashPrefix,
            status: "grant_expired",
            expiredByMs: Math.round(nowMs - expiresAt),
            clockSource,
            db: pgInfo?.db || "unknown",
            schema: pgInfo?.schema || "unknown",
        });
        return { ok: false, reason: "grant_expired" };
    }

    console.info("[blog-admin-auth] grant consumed", {
        hashPrefix,
        status: "valid",
        clockSource,
        db: pgInfo?.db || "unknown",
        schema: pgInfo?.schema || "unknown",
    });
    return { ok: true, adminEmail };
}

function extractAdminTokenFromRequest(req: Request): string {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const bodyToken =
        req.body && typeof req.body === "object" && typeof (req.body as { token?: unknown }).token === "string"
            ? String((req.body as { token: string }).token).trim()
            : "";
    const headerToken = typeof req.headers["x-admin-token"] === "string" ? req.headers["x-admin-token"].trim() : "";
    return bearer || headerToken || bodyToken;
}

async function requireAdminBlogAuth(req: Request, res: Response, next: NextFunction) {
    let adminEmail: string | undefined;
    let grantFailureReason: "grant_invalid" | "grant_not_found" | "grant_expired" | null = null;

    const rawGrant =
        typeof req.headers["x-blog-admin-grant"] === "string"
            ? req.headers["x-blog-admin-grant"].trim()
            : "";

    if (rawGrant) {
        try {
            const grantResult = await consumeAdminMediaGrant(rawGrant);
            if (grantResult.ok) {
                adminEmail = grantResult.adminEmail;
            } else {
                grantFailureReason = grantResult.reason;
            }
        } catch (error: unknown) {
            console.error("[blog admin grant auth]", error instanceof Error ? error.message : error);
            grantFailureReason = "grant_invalid";
        }
    }

    if (!adminEmail) {
        const token = extractAdminTokenFromRequest(req);

        if (!token) {
            if (grantFailureReason) {
                return res.status(401).json({
                    success: false,
                    message:
                        grantFailureReason === "grant_not_found"
                            ? "Admin upload grant not found in backend database (verify Vercel and Dokploy share the same DATABASE_URL)."
                            : grantFailureReason === "grant_expired"
                              ? "Admin upload grant expired. Please try uploading again."
                              : "Invalid admin upload grant.",
                });
            }
            return res.status(401).json({ success: false, message: "Unauthorized admin access." });
        }

        const secrets = getAdminJwtSecrets();
        if (secrets.length === 0) {
            console.error("[blog-admin-auth] missing admin JWT secrets", {
                missingEnv: [...BACKEND_ADMIN_SECRET_ENVS],
            });
            return res.status(500).json({ success: false, message: "Server admin authentication is not configured." });
        }

        let verifiedPayload: JwtPayload | null = null;
        let matchedEnv: string | null = null;
        let lastJwtError = "VerifyError";
        for (const candidate of secrets) {
            try {
                verifiedPayload = jwt.verify(token, candidate.secret, { algorithms: ["HS256"] }) as JwtPayload;
                matchedEnv = candidate.envName;
                break;
            } catch (error: unknown) {
                lastJwtError = error instanceof Error ? error.name : "VerifyError";
            }
        }

        if (!verifiedPayload) {
            console.warn("[blog-admin-auth] jwt verification failed", {
                errorName: lastJwtError,
                configuredSecretEnvs: Array.from(new Set(secrets.map((s) => s.envName))),
                grantFailureReason,
            });
            if (grantFailureReason === "grant_not_found") {
                return res.status(401).json({
                    success: false,
                    message:
                        "Upload grant not found in backend database (Vercel and Dokploy may use different DATABASE_URLs) and admin JWT did not match backend SECRETE_KEY / ADMIN_SECRETE_KEY.",
                });
            }
            if (grantFailureReason === "grant_expired") {
                return res.status(401).json({
                    success: false,
                    message:
                        "Admin upload grant expired and admin JWT did not match backend SECRETE_KEY / ADMIN_SECRETE_KEY.",
                });
            }
            if (grantFailureReason) {
                return res.status(401).json({ success: false, message: "Invalid or expired admin upload grant." });
            }
            return res.status(401).json({ success: false, message: "Invalid or expired admin token." });
        }

        console.info("[blog-admin-auth] jwt verified", { matchedEnv });

        adminEmail = typeof verifiedPayload.admin_email === "string" ? verifiedPayload.admin_email : undefined;
        if (!adminEmail) {
            return res.status(401).json({ success: false, message: "Invalid admin token payload." });
        }
    }

    try {
        const admin = await prisma.admin.findFirst({
            where: { user_email: adminEmail },
            select: { id: true, user_email: true, user_role: true, is_active: true },
        });
        if (!admin || !admin.is_active) {
            return res.status(401).json({ success: false, message: "Admin account not found or inactive." });
        }
        if (admin.user_role === "customer-support") {
            return res.status(403).json({ success: false, message: "Not allowed to edit blog posts." });
        }
        return next();
    } catch (error: unknown) {
        console.error("[blog admin auth]", error instanceof Error ? error.message : error);
        return res.status(500).json({ success: false, message: "Failed to verify admin credentials." });
    }
}

function parseListField(raw: unknown, separator: RegExp): string[] {
    if (Array.isArray(raw)) {
        return raw.map((item) => String(item ?? "").trim()).filter(Boolean);
    }
    if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith("[")) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) {
                    return parsed.map((item) => String(item ?? "").trim()).filter(Boolean);
                }
            } catch {
                // Fallback to text splitting
            }
        }
        return trimmed
            .split(separator)
            .map((item) => item.trim())
            .filter(Boolean);
    }
    return [];
}

function parsePostBody(body: unknown): Record<string, unknown> {
    if (!body || typeof body !== "object") return {};
    const record = body as Record<string, unknown>;
    if (typeof record.post === "string") {
        try {
            const parsed = JSON.parse(record.post);
            if (parsed && typeof parsed === "object") {
                return parsed as Record<string, unknown>;
            }
        } catch {
            // Keep raw fields if JSON parse fails
        }
    } else if (record.post && typeof record.post === "object") {
        return record.post as Record<string, unknown>;
    }
    return record;
}

function buildPostFromBody(
    input: Record<string, unknown>,
    existing?: BlogPostRecord
): BlogPostRecord | null {
    const title = typeof input.title === "string" ? input.title.trim() : existing?.title || "";
    if (!title) return null;

    const id =
        typeof input.id === "string" && input.id.trim()
            ? input.id.trim()
            : existing?.id || `post-${Date.now()}`;
    const slug =
        typeof input.slug === "string" && input.slug.trim()
            ? input.slug.trim()
            : existing?.slug || slugifyBlogTitle(title) || id;

    const description =
        input.description !== undefined ? String(input.description ?? "") : existing?.description || "";
    const excerpt =
        input.excerpt !== undefined
            ? String(input.excerpt ?? "")
            : existing?.excerpt || description;

    const contentPreview =
        input.contentPreview !== undefined
            ? parseListField(input.contentPreview, /\n\n+/)
            : existing?.contentPreview || [];
    const highlights =
        input.highlights !== undefined
            ? parseListField(input.highlights, /\r?\n/)
            : existing?.highlights;
    const tags =
        input.tags !== undefined ? parseListField(input.tags, /,/) : existing?.tags || [];

    const published =
        typeof input.published === "boolean"
            ? input.published
            : typeof input.published === "string"
              ? input.published !== "false"
              : existing?.published ?? true;

    const removeImage = input.removeImage === true || input.removeImage === "true";
    const imageUrl = removeImage
        ? undefined
        : sanitizeBlogImageUrl(input.imageUrl) ?? existing?.imageUrl;
    const imageKey = removeImage
        ? undefined
        : sanitizeBlogImageKey(input.imageKey) ?? existing?.imageKey;

    return {
        id,
        slug,
        title,
        description,
        excerpt,
        contentPreview,
        ...(highlights !== undefined ? { highlights } : {}),
        category:
            typeof input.category === "string" && input.category.trim()
                ? input.category.trim()
                : existing?.category || "Guides",
        tags,
        date:
            typeof input.date === "string" && input.date.trim()
                ? input.date.trim()
                : existing?.date ||
                  new Date().toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                  }),
        readingTime:
            typeof input.readingTime === "string" && input.readingTime.trim()
                ? input.readingTime.trim()
                : existing?.readingTime || "5 min read",
        published,
        ...(imageUrl ? { imageUrl } : {}),
        ...(imageKey ? { imageKey } : {}),
    };
}

// Public: list published blog posts
router.get("/", async (_req, res) => {
    try {
        const posts = await readPublishedBlogPosts();
        res.setHeader("Cache-Control", "no-store, must-revalidate");
        return res.status(200).json({
            success: true,
            posts,
        });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Failed to load blog posts";
        res.setHeader("Cache-Control", "no-store, must-revalidate");
        return res.status(500).json({ success: false, message, posts: [] });
    }
});

// Public: stream a blog image stored in Cloudflare R2
router.get("/image/:key", async (req, res) => {
    const key = String(req.params.key || "").trim();
    if (!isSafeBlogImageFileName(key)) {
        return res.status(400).json({ success: false, message: "Invalid image key." });
    }

    const result = await getBlogImageFromR2(`blog/${key}`);
    if (!result.ok) {
        return res.status(result.status).json({ success: false, message: result.error });
    }

    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    if (result.etag) {
        res.setHeader("ETag", result.etag);
    }
    return res.status(200).send(result.buffer);
});

// Admin: upload a single blog image to Cloudflare R2
router.post("/image", requireAdminBlogAuth, handleOptionalBlogImageUpload, async (req, res) => {
    if (!req.file) {
        return res.status(400).json({
            success: false,
            message: 'Missing image file. Upload using the "image" multipart field.',
        });
    }

    const slugOrTitle =
        typeof req.body?.slug === "string" && req.body.slug.trim()
            ? req.body.slug.trim()
            : typeof req.body?.title === "string" && req.body.title.trim()
              ? req.body.title.trim()
              : "blog";

    const upload = await uploadBlogImageToR2(req.file.buffer, {
        mimetype: req.file.mimetype,
        slugOrTitle,
    });

    if (!upload.ok) {
        return res.status(upload.status).json({
            success: false,
            message: upload.error,
        });
    }

    return res.status(201).json({
        success: true,
        imageUrl: upload.imageUrl,
        imageKey: upload.imageKey,
        mimeType: upload.mimeType,
        size: upload.size,
    });
});

// Admin: delete a blog image from Cloudflare R2
router.delete("/image", requireAdminBlogAuth, async (req, res) => {
    const imageKey = sanitizeBlogImageKey(req.body?.imageKey);
    if (!imageKey) {
        return res.status(400).json({ success: false, message: "Valid imageKey is required." });
    }

    const result = await deleteBlogImageFromR2(imageKey);
    if (!result.ok) {
        return res.status(result.status).json({ success: false, message: result.error });
    }

    return res.status(200).json({ success: true, message: "Image deleted from R2." });
});

// Admin: list all blog posts (including drafts)
router.get("/admin", requireAdminBlogAuth, async (_req, res) => {
    try {
        const posts = await readAllBlogPosts();
        res.setHeader("Cache-Control", "no-store, must-revalidate");
        return res.status(200).json({ success: true, posts });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Failed to load blog posts";
        res.setHeader("Cache-Control", "no-store, must-revalidate");
        return res.status(500).json({ success: false, message, posts: [] });
    }
});

// Admin: create a blog post (JSON or multipart/form-data with optional "image" file)
router.post("/", requireAdminBlogAuth, handleOptionalBlogImageUpload, async (req, res) => {
    const payload = parsePostBody(req.body);
    let uploadedKey: string | undefined;

    try {
        let nextPost = buildPostFromBody(payload);
        if (!nextPost) {
            return res.status(400).json({ success: false, message: "Post title is required." });
        }

        if (req.file) {
            const upload = await uploadBlogImageToR2(req.file.buffer, {
                mimetype: req.file.mimetype,
                slugOrTitle: nextPost.slug || nextPost.title,
            });
            if (!upload.ok) {
                return res.status(upload.status).json({ success: false, message: upload.error });
            }
            uploadedKey = upload.imageKey;
            nextPost = {
                ...nextPost,
                imageUrl: upload.imageUrl,
                imageKey: upload.imageKey,
            };
        }

        const existing = await readAllBlogPosts();
        const updated = [nextPost, ...existing];
        await writeBlogPosts(updated);

        return res.status(201).json({
            success: true,
            post: nextPost,
            posts: updated,
        });
    } catch (error: unknown) {
        if (uploadedKey) {
            await deleteBlogImageFromR2(uploadedKey).catch(() => undefined);
        }
        const message = error instanceof Error ? error.message : "Failed to create blog post";
        return res.status(500).json({ success: false, message });
    }
});

async function handleUpdateBlogPost(req: Request, res: Response) {
    const target = String(req.params.id || "").trim();
    if (!target) {
        return res.status(400).json({ success: false, message: "Post ID or slug is required." });
    }

    const payload = parsePostBody(req.body);
    let uploadedKey: string | undefined;

    try {
        const posts = await readAllBlogPosts();
        const index = posts.findIndex((p) => p.id === target || p.slug === target);
        const existingPost = index >= 0 ? posts[index] : undefined;
        if (!existingPost) {
            return res.status(404).json({ success: false, message: "Blog post not found." });
        }

        let nextPost = buildPostFromBody(payload, existingPost);
        if (!nextPost) {
            return res.status(400).json({ success: false, message: "Post title is required." });
        }

        const previousKey = existingPost.imageKey;
        const removeImage = payload.removeImage === true || payload.removeImage === "true";

        if (req.file) {
            const upload = await uploadBlogImageToR2(req.file.buffer, {
                mimetype: req.file.mimetype,
                slugOrTitle: nextPost.slug || nextPost.title,
            });
            if (!upload.ok) {
                return res.status(upload.status).json({ success: false, message: upload.error });
            }
            uploadedKey = upload.imageKey;
            nextPost = {
                ...nextPost,
                imageUrl: upload.imageUrl,
                imageKey: upload.imageKey,
            };
        }

        const nextPosts = [...posts];
        nextPosts[index] = nextPost;
        await writeBlogPosts(nextPosts);

        if (previousKey && ((uploadedKey && previousKey !== uploadedKey) || (removeImage && !uploadedKey))) {
            await deleteBlogImageFromR2(previousKey).catch(() => undefined);
        }

        return res.status(200).json({
            success: true,
            post: nextPost,
            posts: nextPosts,
        });
    } catch (error: unknown) {
        if (uploadedKey) {
            await deleteBlogImageFromR2(uploadedKey).catch(() => undefined);
        }
        const message = error instanceof Error ? error.message : "Failed to update blog post";
        return res.status(500).json({ success: false, message });
    }
}

// Admin: edit an existing blog post (JSON or multipart/form-data with optional "image" file)
router.put("/:id", requireAdminBlogAuth, handleOptionalBlogImageUpload, handleUpdateBlogPost);
router.patch("/:id", requireAdminBlogAuth, handleOptionalBlogImageUpload, handleUpdateBlogPost);

// Admin: bulk save blog posts array
router.post("/save", requireAdminBlogAuth, async (req, res) => {
    const rawPosts = (req.body as { posts?: unknown })?.posts;
    if (!Array.isArray(rawPosts)) {
        return res.status(400).json({ success: false, message: "posts array required" });
    }

    const sanitized = rawPosts
        .map((item, idx) => sanitizeBlogPostRecord(item, `post-${idx + 1}`))
        .filter((item): item is BlogPostRecord => item !== null);

    try {
        await writeBlogPosts(sanitized);
        return res.status(200).json({ success: true, message: "Blog posts saved", posts: sanitized });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Failed to save blog posts";
        return res.status(500).json({ success: false, message });
    }
});

export default router;