import crypto from "node:crypto";
import sharp, { type Metadata } from "sharp";

export const MAX_BLOG_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_BLOG_IMAGE_MIMES = new Set([
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/webp",
]);

const ALLOWED_SHARP_FORMATS = new Set(["png", "jpeg", "webp"]);
const MAX_IMAGE_DIMENSION_PX = 1920;
const MAX_INPUT_DIMENSION_PX = 12000;
const SAFE_BLOG_IMAGE_FILENAME_RE = /^[a-zA-Z0-9._-]{1,180}$/;

export interface R2StorageConfig {
    accessKeyId: string;
    secretAccessKey: string;
    endpointOrigin: string;
    endpointHost: string;
    bucket: string;
    publicUrl: string;
}

export type R2UploadResult =
    | { ok: true; imageKey: string; imageUrl: string; mimeType: string; size: number }
    | { ok: false; status: 400 | 500 | 502; error: string };

export type R2GetResult =
    | { ok: true; buffer: Buffer; contentType: string; etag?: string }
    | { ok: false; status: 400 | 404 | 500 | 502; error: string };

export type R2DeleteResult =
    | { ok: true }
    | { ok: false; status: 400 | 500 | 502; error: string };

export class BlogImageValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "BlogImageValidationError";
    }
}

export function isSafeBlogImageFileName(fileName: string): boolean {
    return SAFE_BLOG_IMAGE_FILENAME_RE.test(fileName) && !fileName.includes("..");
}

export function isSafeBlogImageKey(objectKey: string): boolean {
    if (!objectKey.startsWith("blog/")) return false;
    return isSafeBlogImageFileName(objectKey.slice(5));
}

export function getR2StorageConfig(): R2StorageConfig | null {
    const accessKeyId = (process.env.Access_Key_ID || "").trim();
    const secretAccessKey = (process.env.Secret_Access_Key || "").trim();
    const endpointRaw = (process.env.S3_API || process.env.end_point || "").trim();
    const bucket = (process.env.r2_name || "").trim();
    const publicUrl = (process.env.R2_PUBLIC_URL || "").trim().replace(/\/+$/, "");

    if (!accessKeyId || !secretAccessKey || !endpointRaw || !bucket) {
        return null;
    }

    try {
        const parsed = new URL(endpointRaw);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
            return null;
        }
        return {
            accessKeyId,
            secretAccessKey,
            endpointOrigin: parsed.origin,
            endpointHost: parsed.host,
            bucket,
            publicUrl,
        };
    } catch {
        return null;
    }
}

export function buildBlogImageUrl(objectKey: string, config: R2StorageConfig): string {
    if (config.publicUrl) {
        return `${config.publicUrl}/${objectKey}`;
    }
    const fileName = objectKey.startsWith("blog/") ? objectKey.slice(5) : objectKey;
    return `/api/config/blog/image/${encodeURIComponent(fileName)}`;
}

function encodeRfc3986(value: string): string {
    return encodeURIComponent(value).replace(
        /[!'()*]/g,
        (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
    );
}

function sha256Hex(data: Buffer | string): string {
    return crypto.createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
    return crypto.createHmac("sha256", key).update(data).digest();
}

function signR2Request(params: {
    config: R2StorageConfig;
    method: "GET" | "PUT" | "DELETE";
    objectKey: string;
    payload: Buffer | string;
    extraHeaders?: Record<string, string>;
}): { url: string; headers: Record<string, string> } {
    const { config, method, objectKey, payload, extraHeaders = {} } = params;
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const region = "auto";
    const service = "s3";

    const payloadHash = sha256Hex(payload);
    const canonicalUri = `/${[config.bucket, ...objectKey.split("/")].map(encodeRfc3986).join("/")}`;

    const headerMap: Record<string, string> = {
        host: config.endpointHost,
        "x-amz-content-sha256": payloadHash,
        "x-amz-date": amzDate,
    };

    for (const [rawKey, rawValue] of Object.entries(extraHeaders)) {
        const lowerKey = rawKey.toLowerCase();
        headerMap[lowerKey] = rawValue.trim();
    }

    const sortedKeys = Object.keys(headerMap).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headerMap[k]}\n`).join("");
    const signedHeaders = sortedKeys.join(";");

    const canonicalRequest = [
        method,
        canonicalUri,
        "",
        canonicalHeaders,
        signedHeaders,
        payloadHash,
    ].join("\n");

    const scope = `${dateStamp}/${region}/${service}/aws4_request`;
    const stringToSign = [
        "AWS4-HMAC-SHA256",
        amzDate,
        scope,
        sha256Hex(canonicalRequest),
    ].join("\n");

    const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, region);
    const kService = hmacSha256(kRegion, service);
    const kSigning = hmacSha256(kService, "aws4_request");
    const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex");

    const authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const requestHeaders: Record<string, string> = {
        ...headerMap,
        authorization,
    };
    delete requestHeaders.host;

    return {
        url: `${config.endpointOrigin}${canonicalUri}`,
        headers: requestHeaders,
    };
}

function normalizeMime(mimetype?: string): string {
    return (mimetype || "").split(";")[0]?.trim().toLowerCase() || "";
}

async function validateAndOptimizeBlogImage(
    inputBuffer: Buffer,
    mimetype?: string
): Promise<{ buffer: Buffer; mimeType: string; extension: string }> {
    if (!inputBuffer || !Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
        throw new BlogImageValidationError("Uploaded image file is empty.");
    }

    if (inputBuffer.length > MAX_BLOG_IMAGE_BYTES) {
        throw new BlogImageValidationError("Blog image exceeds the 5MB size limit.");
    }

    const cleanMime = normalizeMime(mimetype);
    if (cleanMime && !ALLOWED_BLOG_IMAGE_MIMES.has(cleanMime)) {
        throw new BlogImageValidationError(
            "Unsupported image format. Please upload a PNG, JPG, JPEG, or WebP image."
        );
    }

    let metadata: Metadata;
    try {
        metadata = await sharp(inputBuffer).metadata();
    } catch {
        throw new BlogImageValidationError("Invalid or corrupted image file.");
    }

    if (
        !metadata.format ||
        !ALLOWED_SHARP_FORMATS.has(metadata.format) ||
        !metadata.width ||
        !metadata.height
    ) {
        throw new BlogImageValidationError(
            "Unsupported or corrupted image file. Only PNG, JPG, JPEG, and WebP images are accepted."
        );
    }

    if (metadata.width > MAX_INPUT_DIMENSION_PX || metadata.height > MAX_INPUT_DIMENSION_PX) {
        throw new BlogImageValidationError("Image dimensions are too large.");
    }

    try {
        const optimized = await sharp(inputBuffer)
            .rotate()
            .resize({
                width: MAX_IMAGE_DIMENSION_PX,
                height: MAX_IMAGE_DIMENSION_PX,
                fit: "inside",
                withoutEnlargement: true,
                kernel: "lanczos3",
            })
            .webp({ quality: 84 })
            .toBuffer();

        return {
            buffer: optimized,
            mimeType: "image/webp",
            extension: "webp",
        };
    } catch {
        throw new BlogImageValidationError("Failed to process the uploaded image.");
    }
}

function buildBlogObjectKey(slugOrTitle: string | undefined, extension: string): string {
    const safeBase =
        (slugOrTitle || "post")
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, "-")
            .replace(/-+/g, "-")
            .replace(/^-|-$/g, "")
            .slice(0, 48) || "post";
    const fileName = `${safeBase}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${extension}`;
    return `blog/${fileName}`;
}

export async function uploadBlogImageToR2(
    buffer: Buffer,
    options?: { mimetype?: string; slugOrTitle?: string }
): Promise<R2UploadResult> {
    const config = getR2StorageConfig();
    if (!config) {
        return {
            ok: false,
            status: 500,
            error: "Cloudflare R2 storage is not configured on the backend.",
        };
    }

    let prepared: { buffer: Buffer; mimeType: string; extension: string };
    try {
        prepared = await validateAndOptimizeBlogImage(buffer, options?.mimetype);
    } catch (err) {
        if (err instanceof BlogImageValidationError) {
            return { ok: false, status: 400, error: err.message };
        }
        return { ok: false, status: 400, error: "Invalid image upload." };
    }

    const objectKey = buildBlogObjectKey(options?.slugOrTitle, prepared.extension);
    const signed = signR2Request({
        config,
        method: "PUT",
        objectKey,
        payload: prepared.buffer,
        extraHeaders: {
            "content-type": prepared.mimeType,
            "cache-control": "public, max-age=31536000, immutable",
        },
    });

    try {
        const res = await fetch(signed.url, {
            method: "PUT",
            headers: signed.headers,
            body: new Uint8Array(prepared.buffer),
            signal: AbortSignal.timeout(20_000),
        });

        if (!res.ok) {
            const detail = await res.text().catch(() => "");
            console.error("[r2-storage] PutObject failed:", res.status, detail.slice(0, 200));
            return {
                ok: false,
                status: 502,
                error: "Cloudflare R2 rejected the image upload.",
            };
        }

        return {
            ok: true,
            imageKey: objectKey,
            imageUrl: buildBlogImageUrl(objectKey, config),
            mimeType: prepared.mimeType,
            size: prepared.buffer.length,
        };
    } catch (err) {
        console.error(
            "[r2-storage] PutObject error:",
            err instanceof Error ? err.message : "unknown error"
        );
        return {
            ok: false,
            status: 502,
            error: "Failed to upload image to Cloudflare R2.",
        };
    }
}

export async function getBlogImageFromR2(objectKey: string): Promise<R2GetResult> {
    if (!isSafeBlogImageKey(objectKey)) {
        return { ok: false, status: 400, error: "Invalid blog image key." };
    }

    const config = getR2StorageConfig();
    if (!config) {
        return {
            ok: false,
            status: 500,
            error: "Cloudflare R2 storage is not configured on the backend.",
        };
    }

    const signed = signR2Request({
        config,
        method: "GET",
        objectKey,
        payload: "",
    });

    try {
        const res = await fetch(signed.url, {
            method: "GET",
            headers: signed.headers,
            signal: AbortSignal.timeout(15_000),
        });

        if (res.status === 404) {
            return { ok: false, status: 404, error: "Blog image not found." };
        }

        if (!res.ok) {
            console.error("[r2-storage] GetObject failed:", res.status);
            return { ok: false, status: 502, error: "Failed to load blog image." };
        }

        const buffer = Buffer.from(await res.arrayBuffer());
        const contentType = res.headers.get("content-type") || "image/webp";
        const etag = res.headers.get("etag");

        return {
            ok: true,
            buffer,
            contentType,
            ...(etag ? { etag } : {}),
        };
    } catch (err) {
        console.error(
            "[r2-storage] GetObject error:",
            err instanceof Error ? err.message : "unknown error"
        );
        return { ok: false, status: 502, error: "Failed to retrieve blog image." };
    }
}

export async function deleteBlogImageFromR2(objectKey: string): Promise<R2DeleteResult> {
    if (!isSafeBlogImageKey(objectKey)) {
        return { ok: false, status: 400, error: "Invalid blog image key." };
    }

    const config = getR2StorageConfig();
    if (!config) {
        return {
            ok: false,
            status: 500,
            error: "Cloudflare R2 storage is not configured on the backend.",
        };
    }

    const signed = signR2Request({
        config,
        method: "DELETE",
        objectKey,
        payload: "",
    });

    try {
        const res = await fetch(signed.url, {
            method: "DELETE",
            headers: signed.headers,
            signal: AbortSignal.timeout(15_000),
        });

        if (res.ok || res.status === 204 || res.status === 404) {
            return { ok: true };
        }

        console.error("[r2-storage] DeleteObject failed:", res.status);
        return { ok: false, status: 502, error: "Failed to delete blog image from R2." };
    } catch (err) {
        console.error(
            "[r2-storage] DeleteObject error:",
            err instanceof Error ? err.message : "unknown error"
        );
        return { ok: false, status: 502, error: "Failed to delete blog image from R2." };
    }
}
