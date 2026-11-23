import { Router } from "express";
import * as blog from "../controllers/adminBlogController.js";

/* Mounted under /api/admin/blog. The admin login and role check happen in adminRoutes.js. */
const router = Router();

router.get("/posts", blog.listPosts);
router.post("/posts", blog.createPost);
router.get("/posts/:id", blog.getPost);
router.put("/posts/:id", blog.updatePost);
router.delete("/posts/:id", blog.deletePost);
router.post("/posts/:id/duplicate", blog.duplicatePost);
router.post("/preview", blog.previewPost);
router.post("/upload", blog.uploadImage);

router.get("/categories", blog.listCategories);
router.post("/categories", blog.saveCategory);
router.put("/categories/:id", blog.saveCategory);
router.delete("/categories/:id", blog.deleteCategory);

router.get("/tags", blog.listTags);
router.put("/tags/:slug", blog.renameTag);
router.delete("/tags/:slug", blog.deleteTag);

router.get("/authors", blog.listAuthors);
router.post("/authors", blog.saveAuthor);
router.put("/authors/:id", blog.saveAuthor);
router.delete("/authors/:id", blog.deleteAuthor);

router.get("/settings", blog.getSettings);
router.put("/settings", blog.updateSettings);
router.get("/link-targets", blog.linkTargets);

export default router;
