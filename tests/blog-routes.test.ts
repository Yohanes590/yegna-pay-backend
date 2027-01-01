import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import "dotenv/config";

process.env.DATABASE_URL =
    process.env.DATABASE_URL || "postgresql://test:test@127.0.0.1:5432/yegnapay_test";
process.env.SECRETE_KEY = process.env.SECRETE_KEY || "test-blog-secret-key-32-chars-ok";

import Express from "express";
import jwt from "jsonwebtoken";
import sharp from "sharp";
import { prisma } from "../lib/prisma.js";
import blogRouter from "../routes/config/blog.js";
import { BLOG_POSTS_SETTING_KEY } from "../lib/blog-posts.js";
import { deleteBlogImageFromR2 } from "../lib/r2-storage.js";

describe("blog config API routes with R2 upload", () => {
    let server: Server;
    let baseUrl = "";
    let storedPosts: { posts: unknown[] } | null = null;
    const grantStore = new Map<string, { value: unknown; updated_at: Date }>();
    const uploadedKeys: string[] = [];

    const origAdminFindFirst = prisma.admin.findFirst;
    const origSettingFindUnique = prisma.platformSetting.findUnique;
    const origSettingUpsert = prisma.platformSetting.upsert;
    const origSettingDeleteMany = prisma.platformSetting.deleteMany;

    const mainAdminToken = jwt.sign(
        { id: "admin-1", admin_email: "admin@yegnapay.com" },
        process.env.SECRETE_KEY!,
        { algorithm: "HS256" }
    );
    const supportToken = jwt.sign(
        { id: "admin-2", admin_email: "support@yegnapay.com" },
        process.env.SECRETE_KEY!,
        { algorithm: "HS256" }
    );

    before(async () => {
        (prisma.admin as unknown as { findFirst: unknown }).findFirst = async (args: {
            where?: { user_email?: string };
        }) => {
            const email = args?.where?.user_email;
            if (email === "admin@yegnapay.com") {
                return {
                    id: "admin-1",
                    user_email: "admin@yegnapay.com",
                    user_role: "main-admin",
                    is_active: true,
                };
            }
            if (email === "support@yegnapay.com") {
                return {
                    id: "admin-2",
                    user_email: "support@yegnapay.com",
                    user_role: "customer-support",
                    is_active: true,
                };
            }
            return null;
        };

        (prisma.platformSetting as unknown as { findUnique: unknown }).findUnique = async (args: {
            where?: { key?: string };
        }) => {
            const key = args?.where?.key;
            if (key === BLOG_POSTS_SETTING_KEY && storedPosts) {
                return { key: BLOG_POSTS_SETTING_KEY, value: storedPosts, updated_at: new Date() };
            }
            if (key && grantStore.has(key)) {
                const entry = grantStore.get(key)!;
                return { key, value: entry.value, updated_at: entry.updated_at };
            }
            return null;
        };

        (prisma.platformSetting as unknown as { upsert: unknown }).upsert = async (args: {
            where?: { key?: string };
            create?: { value: unknown };
            update?: { value: unknown };
        }) => {
            const key = args?.where?.key;
            if (key === BLOG_POSTS_SETTING_KEY) {
                storedPosts = (args.update?.value ?? args.create?.value ?? { posts: [] }) as { posts: unknown[] };
                return { key: BLOG_POSTS_SETTING_KEY, value: storedPosts, updated_at: new Date() };
            }
            if (key) {
                const value = args.update?.value ?? args.create?.value;
                const entry = { value, updated_at: new Date() };
                grantStore.set(key, entry);
                return { key, value, updated_at: entry.updated_at };
            }
            return null;
        };

        (prisma.platformSetting as unknown as { deleteMany: unknown }).deleteMany = async (args: {
            where?: { key?: string };
        }) => {
            const key = args?.where?.key;
            if (typeof key === "string" && grantStore.delete(key)) {
                return { count: 1 };
            }
            return { count: 0 };
        };

        const app = Express();
        app.use(Express.json());
        app.use("/api/config/blog", blogRouter);

        await new Promise<void>((resolve) => {
            server = app.listen(0, "127.0.0.1", () => resolve());
        });
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}/api/config/blog`;
    });

    after(async () => {
        for (const key of uploadedKeys) {
            await deleteBlogImageFromR2(key).catch(() => undefined);
        }
        await new Promise<void>((resolve) => server.close(() => resolve()));
        (prisma.admin as unknown as { findFirst: unknown }).findFirst = origAdminFindFirst;
        (prisma.platformSetting as unknown as { findUnique: unknown }).findUnique =
            origSettingFindUnique;
        (prisma.platformSetting as unknown as { upsert: unknown }).upsert = origSettingUpsert;
        (prisma.platformSetting as unknown as { deleteMany: unknown }).deleteMany = origSettingDeleteMany;
    });

    it("rejects unauthorized and customer-support uploads", async () => {
        const resUnauth = await fetch(`${baseUrl}/image`, { method: "POST" });
        assert.equal(resUnauth.status, 401);

        const resSupport = await fetch(`${baseUrl}/image`, {
            method: "POST",
            headers: { Authorization: `Bearer ${supportToken}` },
        });
        assert.equal(resSupport.status, 403);
    });

    it("rejects unsupported file types cleanly", async () => {
        const form = new FormData();
        form.append("image", new Blob(["hello"], { type: "text/plain" }), "bad.txt");
        const res = await fetch(`${baseUrl}/image`, {
            method: "POST",
            headers: { Authorization: `Bearer ${mainAdminToken}` },
            body: form,
        });
        assert.equal(res.status, 400);
        const json = (await res.json()) as { success: boolean };
        assert.equal(json.success, false);
    });

    it("supports creating, fetching, and editing posts with and without R2 images", async () => {
        const pngA = await sharp({
            create: { width: 400, height: 225, channels: 3, background: { r: 5, g: 150, b: 105 } },
        })
            .png()
            .toBuffer();

        const pngB = await sharp({
            create: { width: 400, height: 225, channels: 3, background: { r: 14, g: 116, b: 144 } },
        })
            .png()
            .toBuffer();

        // 1. Create post WITH image
        const createForm = new FormData();
        createForm.append("title", "Post With Banner");
        createForm.append("description", "Has an R2 image");
        createForm.append("excerpt", "Intro excerpt");
        createForm.append("contentPreview", JSON.stringify(["Paragraph one", "Paragraph two"]));
        createForm.append("category", "API");
        createForm.append("image", new Blob([new Uint8Array(pngA)], { type: "image/png" }), "a.png");

        const createWithImgRes = await fetch(baseUrl, {
            method: "POST",
            headers: { Authorization: `Bearer ${mainAdminToken}` },
            body: createForm,
        });
        assert.equal(createWithImgRes.status, 201);
        const createdWithImg = (await createWithImgRes.json()) as {
            success: boolean;
            post: { id: string; slug: string; imageUrl?: string; imageKey?: string };
        };
        assert.equal(createdWithImg.success, true);
        assert.ok(createdWithImg.post.imageUrl);
        assert.ok(createdWithImg.post.imageKey);
        const firstKey = createdWithImg.post.imageKey!;
        uploadedKeys.push(firstKey);

        // Verify GET /api/config/blog/image/:key serves WebP from R2
        const imgFileName = firstKey.replace(/^blog\//, "");
        const imgRes = await fetch(`${baseUrl}/image/${encodeURIComponent(imgFileName)}`);
        assert.equal(imgRes.status, 200);
        assert.equal(imgRes.headers.get("content-type"), "image/webp");
        assert.equal(imgRes.headers.get("cross-origin-resource-policy"), "cross-origin");
        assert.ok((await imgRes.arrayBuffer()).byteLength > 0);

        // 2. Create post WITHOUT image
        const createNoImgRes = await fetch(baseUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${mainAdminToken}`,
            },
            body: JSON.stringify({
                title: "Post Without Image",
                description: "Text only post",
                excerpt: "Text excerpt",
                contentPreview: ["Only text here"],
                category: "Guides",
            }),
        });
        assert.equal(createNoImgRes.status, 201);
        const createdNoImg = (await createNoImgRes.json()) as {
            post: { id: string; imageUrl?: string; imageKey?: string };
        };
        assert.equal(createdNoImg.post.imageUrl, undefined);
        assert.equal(createdNoImg.post.imageKey, undefined);

        // 3. Public listing returns both posts accurately without CDN caching
        const listRes = await fetch(baseUrl);
        assert.equal(listRes.status, 200);
        assert.equal(listRes.headers.get("cache-control"), "no-store, must-revalidate");
        const listData = (await listRes.json()) as {
            success: boolean;
            posts: Array<{ title: string; imageUrl?: string }>;
        };
        assert.equal(listData.success, true);
        assert.equal(listData.posts.length, 2);
        const withImg = listData.posts.find((p) => p.title === "Post With Banner");
        const withoutImg = listData.posts.find((p) => p.title === "Post Without Image");
        assert.ok(withImg?.imageUrl);
        assert.equal(withoutImg?.imageUrl, undefined);

        // 4. Edit post and replace its image (old R2 object should be deleted)
        const editForm = new FormData();
        editForm.append("title", "Post With Updated Banner");
        editForm.append("image", new Blob([new Uint8Array(pngB)], { type: "image/png" }), "b.png");

        const editRes = await fetch(`${baseUrl}/${encodeURIComponent(createdWithImg.post.id)}`, {
            method: "PUT",
            headers: { Authorization: `Bearer ${mainAdminToken}` },
            body: editForm,
        });
        assert.equal(editRes.status, 200);
        const edited = (await editRes.json()) as {
            success: boolean;
            post: { imageKey?: string; imageUrl?: string };
        };
        assert.ok(edited.post.imageKey);
        assert.notEqual(edited.post.imageKey, firstKey);
        uploadedKeys.push(edited.post.imageKey!);

        // Old R2 object should now return 404
        const oldImgRes = await fetch(`${baseUrl}/image/${encodeURIComponent(imgFileName)}`);
        assert.equal(oldImgRes.status, 404);

        // New R2 object should return 200
        const newImgFileName = edited.post.imageKey!.replace(/^blog\//, "");
        const newImgRes = await fetch(`${baseUrl}/image/${encodeURIComponent(newImgFileName)}`);
        assert.equal(newImgRes.status, 200);
    });

    it("accepts ADMIN_SECRETE_KEY and single-use DB upload grants across mismatched secrets", async () => {
        const origAdminSecret = process.env.ADMIN_SECRETE_KEY;
        const origStdAdminSecret = process.env.ADMIN_SECRET_KEY;
        try {
            const separateSecret = "vercel-admin-secret-distinct-key-123";
            process.env.ADMIN_SECRETE_KEY = separateSecret;
            delete process.env.ADMIN_SECRET_KEY;
            const separateJwt = jwt.sign(
                { id: "admin-1", admin_email: "admin@yegnapay.com" },
                separateSecret,
                { algorithm: "HS256" }
            );

            const pngSample = await sharp({
                create: { width: 120, height: 80, channels: 3, background: { r: 16, g: 185, b: 129 } },
            })
                .png()
                .toBuffer();

            const secretForm = new FormData();
            secretForm.append("image", new Blob([new Uint8Array(pngSample)], { type: "image/png" }), "admin-secret.png");
            const secretRes = await fetch(`${baseUrl}/image`, {
                method: "POST",
                headers: { Authorization: `Bearer ${separateJwt}` },
                body: secretForm,
            });
            assert.equal(secretRes.status, 201);
            const secretPayload = (await secretRes.json()) as { imageKey?: string };
            assert.ok(secretPayload.imageKey);
            uploadedKeys.push(secretPayload.imageKey!);

            delete process.env.ADMIN_SECRETE_KEY;
            const rawGrant = crypto.randomBytes(32).toString("hex");
            const grantHash = crypto.createHash("sha256").update(rawGrant).digest("hex");
            grantStore.set(`__blog_media_grant:${grantHash}`, {
                value: {
                    adminEmail: "admin@yegnapay.com",
                    action: "blog_media",
                    expiresAt: Date.now() + 60_000,
                },
                updated_at: new Date(),
            });

            const grantForm = new FormData();
            grantForm.append("image", new Blob([new Uint8Array(pngSample)], { type: "image/png" }), "grant.png");
            const grantRes = await fetch(`${baseUrl}/image`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${separateJwt}`,
                    "x-blog-admin-grant": rawGrant,
                },
                body: grantForm,
            });
            assert.equal(grantRes.status, 201);
            const grantPayload = (await grantRes.json()) as { imageKey?: string };
            assert.ok(grantPayload.imageKey);
            uploadedKeys.push(grantPayload.imageKey!);

            // Reusing the consumed single-use grant with invalid JWT must fail with 401
            const replayForm = new FormData();
            replayForm.append("image", new Blob([new Uint8Array(pngSample)], { type: "image/png" }), "replay.png");
            const replayRes = await fetch(`${baseUrl}/image`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${separateJwt}`,
                    "x-blog-admin-grant": rawGrant,
                },
                body: replayForm,
            });
            assert.equal(replayRes.status, 401);
            const replayJson = (await replayRes.json()) as { message?: string };
            assert.match(replayJson.message || "", /grant not found/i);

            // Missing grant still falls back cleanly when valid ADMIN_SECRET_KEY (standard spelling) or quoted secret JWT is sent
            delete process.env.ADMIN_SECRETE_KEY;
            process.env.ADMIN_SECRET_KEY = `'${separateSecret}'`;
            const fallbackForm = new FormData();
            fallbackForm.append("image", new Blob([new Uint8Array(pngSample)], { type: "image/png" }), "fallback.png");
            const fallbackRes = await fetch(`${baseUrl}/image`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${separateJwt}`,
                    "x-blog-admin-grant": rawGrant,
                },
                body: fallbackForm,
            });
            assert.equal(fallbackRes.status, 201);
            const fallbackPayload = (await fallbackRes.json()) as { imageKey?: string };
            assert.ok(fallbackPayload.imageKey);
            uploadedKeys.push(fallbackPayload.imageKey!);

            // Expired grant with invalid JWT must fail with 401
            delete process.env.ADMIN_SECRET_KEY;
            const expiredGrant = crypto.randomBytes(32).toString("hex");
            const expiredHash = crypto.createHash("sha256").update(expiredGrant).digest("hex");
            grantStore.set(`__blog_media_grant:${expiredHash}`, {
                value: {
                    adminEmail: "admin@yegnapay.com",
                    action: "blog_media",
                    expiresAt: Date.now() - 10_000,
                },
                updated_at: new Date(),
            });

            const expiredForm = new FormData();
            expiredForm.append("image", new Blob([new Uint8Array(pngSample)], { type: "image/png" }), "expired.png");
            const expiredRes = await fetch(`${baseUrl}/image`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer invalid-jwt-token`,
                    "x-blog-admin-grant": expiredGrant,
                },
                body: expiredForm,
            });
            assert.equal(expiredRes.status, 401);
            const expiredJson = (await expiredRes.json()) as { message?: string };
            assert.match(expiredJson.message || "", /expired/i);

            // Invalid JWT without grant must fail with 401
            const invalidJwtRes = await fetch(`${baseUrl}/image`, {
                method: "POST",
                headers: { Authorization: "Bearer invalid-jwt-token" },
            });
            assert.equal(invalidJwtRes.status, 401);
        } finally {
            if (origAdminSecret === undefined) {
                delete process.env.ADMIN_SECRETE_KEY;
            } else {
                process.env.ADMIN_SECRETE_KEY = origAdminSecret;
            }
            if (origStdAdminSecret === undefined) {
                delete process.env.ADMIN_SECRET_KEY;
            } else {
                process.env.ADMIN_SECRET_KEY = origStdAdminSecret;
            }
        }
    });
});
