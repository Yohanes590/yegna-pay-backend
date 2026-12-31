export declare const BLOG_POSTS_SETTING_KEY = "blog_posts";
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
export declare function readAllBlogPosts(): Promise<BlogPostRecord[]>;
export declare function readPublishedBlogPosts(): Promise<BlogPostRecord[]>;
export declare function writeBlogPosts(posts: BlogPostRecord[]): Promise<void>;
//# sourceMappingURL=blog-posts.d.ts.map