import { prisma } from "./prisma.js";

export const BLOG_POSTS_SETTING_KEY = "blog_posts";

export type BlogPostRecord = {
    id: string;
    slug: string;
    title: string;
    description: string;
    excerpt: string;
    contentPreview: string[];
    highlights?: string[];
    category: string;
    tags: string[];
    date: string;
    readingTime: string;
    published?: boolean;
};

function normalizePosts(raw: unknown): BlogPostRecord[] {
    if (!raw || typeof raw !== "object") return [];
    const posts = (raw as { posts?: unknown }).posts;
    if (!Array.isArray(posts)) return [];
    return posts.filter((p): p is BlogPostRecord => {
        return Boolean(p && typeof p === "object" && typeof (p as BlogPostRecord).title === "string");
    });
}

export async function readAllBlogPosts(): Promise<BlogPostRecord[]> {
    const row = await prisma.platformSetting.findUnique({ where: { key: BLOG_POSTS_SETTING_KEY } }).catch(() => null);
    return normalizePosts(row?.value);
}

export async function readPublishedBlogPosts(): Promise<BlogPostRecord[]> {
    return (await readAllBlogPosts()).filter((post) => post.published !== false);
}

export async function writeBlogPosts(posts: BlogPostRecord[]): Promise<void> {
    await prisma.platformSetting.upsert({
        where: { key: BLOG_POSTS_SETTING_KEY },
        create: { key: BLOG_POSTS_SETTING_KEY, value: { posts } },
        update: { value: { posts } },
    });
}