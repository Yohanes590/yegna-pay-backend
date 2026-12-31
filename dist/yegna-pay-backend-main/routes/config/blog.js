import { Router } from "express";
import { readPublishedBlogPosts } from "../../lib/blog-posts.js";
const router = Router();
router.get("/", async (_req, res) => {
    try {
        const posts = await readPublishedBlogPosts();
        return res.status(200).json({
            success: true,
            posts,
        });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "Failed to load blog posts";
        return res.status(500).json({ success: false, message, posts: [] });
    }
});
export default router;
//# sourceMappingURL=blog.js.map