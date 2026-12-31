import { prisma } from "./prisma.js";
export const BLOG_POSTS_SETTING_KEY = "blog_posts";
function normalizePosts(raw) {
    if (!raw || typeof raw !== "object")
        return [];
    const posts = raw.posts;
    if (!Array.isArray(posts))
        return [];
    return posts.filter((p) => {
        return Boolean(p && typeof p === "object" && typeof p.title === "string");
    });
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