import { prisma } from "./prisma.js";
import { isSafeBlogImageKey } from "./r2-storage.js";
export const BLOG_POSTS_SETTING_KEY = "blog_posts";
export function slugifyBlogTitle(title) {
    return title
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, "")
        .replace(/\s+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "")
        .trim();
}
export function sanitizeBlogImageUrl(raw) {
    if (typeof raw !== "string")
        return undefined;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed))
        return undefined;
    if (trimmed.startsWith("/api/"))
        return trimmed;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === "https:" || parsed.protocol === "http:") {
            return parsed.toString();
        }
    }
    catch {
        return undefined;
    }
    return undefined;
}
export function sanitizeBlogImageKey(raw) {
    if (typeof raw !== "string")
        return undefined;
    const trimmed = raw.trim();
    return isSafeBlogImageKey(trimmed) ? trimmed : undefined;
}
function toStringArray(raw) {
    if (Array.isArray(raw)) {
        return raw.map((item) => String(item ?? "").trim()).filter(Boolean);
    }
    if (typeof raw === "string") {
        return raw
            .split(/\r?\n/)
            .map((item) => item.trim())
            .filter(Boolean);
    }
    return [];
}
export function sanitizeBlogPostRecord(raw, fallbackId) {
    if (!raw || typeof raw !== "object")
        return null;
    const row = raw;
    if (typeof row.title !== "string" || !row.title.trim())
        return null;
    const title = row.title.trim();
    const id = typeof row.id === "string" && row.id.trim()
        ? row.id.trim()
        : typeof row.id === "number" && Number.isFinite(row.id)
            ? String(row.id)
            : fallbackId || `post-${Date.now()}`;
    const slug = typeof row.slug === "string" && row.slug.trim()
        ? row.slug.trim()
        : slugifyBlogTitle(title) || id;
    const imageUrl = sanitizeBlogImageUrl(row.imageUrl);
    const imageKey = sanitizeBlogImageKey(row.imageKey);
    const highlights = Array.isArray(row.highlights) ? toStringArray(row.highlights) : undefined;
    const published = typeof row.published === "boolean" ? row.published : undefined;
    return {
        id,
        slug,
        title,
        description: String(row.description ?? ""),
        excerpt: String(row.excerpt ?? row.description ?? ""),
        contentPreview: Array.isArray(row.contentPreview)
            ? row.contentPreview.map((item) => String(item ?? ""))
            : [],
        ...(highlights !== undefined ? { highlights } : {}),
        category: typeof row.category === "string" && row.category.trim() ? row.category.trim() : "Guides",
        tags: toStringArray(row.tags),
        date: typeof row.date === "string" && row.date.trim()
            ? row.date.trim()
            : new Date().toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
            }),
        readingTime: typeof row.readingTime === "string" && row.readingTime.trim()
            ? row.readingTime.trim()
            : "5 min read",
        ...(published !== undefined ? { published } : {}),
        ...(imageUrl ? { imageUrl } : {}),
        ...(imageKey ? { imageKey } : {}),
    };
}
function normalizePosts(raw) {
    if (!raw || typeof raw !== "object")
        return [];
    const posts = raw.posts;
    if (!Array.isArray(posts))
        return [];
    return posts
        .map((p, index) => sanitizeBlogPostRecord(p, `post-${index + 1}`))
        .filter((p) => p !== null);
}
export async function readAllBlogPosts() {
    const row = await prisma.platformSetting.findUnique({ where: { key: BLOG_POSTS_SETTING_KEY } }).catch(() => null);
    return normalizePosts(row?.value);
}
export async function readPublishedBlogPosts() {
    return (await readAllBlogPosts()).filter((post) => post.published !== false);
}
export async function writeBlogPosts(posts) {
    await prisma.platformSetting.upsert({
        where: { key: BLOG_POSTS_SETTING_KEY },
        create: { key: BLOG_POSTS_SETTING_KEY, value: { posts } },
        update: { value: { posts } },
    });
}
//# sourceMappingURL=blog-posts.js.map