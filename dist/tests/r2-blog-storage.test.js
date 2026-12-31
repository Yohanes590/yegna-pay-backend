import { describe, it } from "node:test";
import assert from "node:assert/strict";
import "dotenv/config";
import sharp from "sharp";
import { MAX_BLOG_IMAGE_BYTES, deleteBlogImageFromR2, getBlogImageFromR2, getR2StorageConfig, isSafeBlogImageFileName, isSafeBlogImageKey, uploadBlogImageToR2, } from "../lib/r2-storage.js";
describe("r2 blog image storage", () => {
    it("reads existing R2 configuration from .env", () => {
        const cfg = getR2StorageConfig();
        assert.ok(cfg, "Expected R2 config to load from backend .env");
        assert.equal(cfg.bucket, "yegnapay");
    });
    it("enforces safe image key and filename validation", () => {
        assert.equal(isSafeBlogImageFileName("hello-123.webp"), true);
        assert.equal(isSafeBlogImageFileName("../secret.webp"), false);
        assert.equal(isSafeBlogImageFileName("a/b.webp"), false);
        assert.equal(isSafeBlogImageKey("blog/hello-123.webp"), true);
        assert.equal(isSafeBlogImageKey("other/hello-123.webp"), false);
        assert.equal(isSafeBlogImageKey("blog/../secret.webp"), false);
    });
    it("rejects empty, oversized, and non-image uploads", async () => {
        const empty = await uploadBlogImageToR2(Buffer.alloc(0), { mimetype: "image/png" });
        assert.equal(empty.ok, false);
        if (!empty.ok)
            assert.equal(empty.status, 400);
        const svg = await uploadBlogImageToR2(Buffer.from("<svg><script>alert(1)</script></svg>"), {
            mimetype: "image/svg+xml",
        });
        assert.equal(svg.ok, false);
        if (!svg.ok)
            assert.equal(svg.status, 400);
        const tooBig = await uploadBlogImageToR2(Buffer.alloc(MAX_BLOG_IMAGE_BYTES + 1), {
            mimetype: "image/png",
        });
        assert.equal(tooBig.ok, false);
        if (!tooBig.ok)
            assert.equal(tooBig.status, 400);
        const fakePng = await uploadBlogImageToR2(Buffer.from("not-really-a-png"), {
            mimetype: "image/png",
        });
        assert.equal(fakePng.ok, false);
        if (!fakePng.ok)
            assert.equal(fakePng.status, 400);
    });
    it("uploads, reads, and deletes a real image in Cloudflare R2 bucket", async () => {
        const pngBuffer = await sharp({
            create: {
                width: 320,
                height: 180,
                channels: 3,
                background: { r: 16, g: 185, b: 129 },
            },
        })
            .png()
            .toBuffer();
        const uploaded = await uploadBlogImageToR2(pngBuffer, {
            mimetype: "image/png",
            slugOrTitle: "verify-r2-roundtrip",
        });
        assert.equal(uploaded.ok, true, uploaded.ok ? "" : uploaded.error);
        if (!uploaded.ok)
            return;
        assert.match(uploaded.imageKey, /^blog\/verify-r2-roundtrip-.*\.webp$/);
        assert.ok(uploaded.imageUrl.includes("/api/config/blog/image/"));
        assert.equal(uploaded.mimeType, "image/webp");
        try {
            const fetched = await getBlogImageFromR2(uploaded.imageKey);
            assert.equal(fetched.ok, true, fetched.ok ? "" : fetched.error);
            if (fetched.ok) {
                assert.equal(fetched.contentType, "image/webp");
                assert.ok(fetched.buffer.length > 0);
                const meta = await sharp(fetched.buffer).metadata();
                assert.equal(meta.format, "webp");
                assert.equal(meta.width, 320);
                assert.equal(meta.height, 180);
            }
        }
        finally {
            const deleted = await deleteBlogImageFromR2(uploaded.imageKey);
            assert.equal(deleted.ok, true);
        }
        const afterDelete = await getBlogImageFromR2(uploaded.imageKey);
        assert.equal(afterDelete.ok, false);
        if (!afterDelete.ok) {
            assert.equal(afterDelete.status, 404);
        }
    });
});
//# sourceMappingURL=r2-blog-storage.test.js.map