import { Router } from "express";
import * as blog from "../controllers/adminBlogController.js";
import BlogPost from "../models/BlogPost.js";
import { ApiError } from "../utils/ApiError.js";
import { hasStaffPermission, requireStaff } from "../services/staffPermissions.js";

/* Changing a post between draft, published and archived needs its own permission. Editing the words of a published post does not. */
async function publishGuard(req, res, next) {
  if (hasStaffPermission(req.userDoc, "blog.posts.publish")) return next();
  const wanted = req.body?.status;
  let current = "draft";
  if (req.params.id) current = (await BlogPost.findById(req.params.id).select("status").lean())?.status || "draft";
  if (wanted && wanted !== "draft" && wanted !== current) throw new ApiError(403, "You do not have permission to publish or archive posts.", { code: "STAFF_PERMISSION_DENIED", permission: "blog.posts.publish" });
  next();
}

/* Mounted under /api/admin/blog. The admin login and role check happen in adminRoutes.js. */
const router = Router();

router.get("/posts", requireStaff("blog.posts.view"), blog.listPosts);
router.post("/posts", requireStaff("blog.posts.create"), publishGuard, blog.createPost);
router.get("/posts/:id", requireStaff("blog.posts.view"), blog.getPost);
router.put("/posts/:id", requireStaff("blog.posts.edit"), publishGuard, blog.updatePost);
router.delete("/posts/:id", requireStaff("blog.posts.delete"), blog.deletePost);
router.post("/posts/:id/duplicate", requireStaff("blog.posts.create"), blog.duplicatePost);
router.post("/preview", requireStaff("blog.posts.view"), blog.previewPost);
router.post("/upload", requireStaff("blog.upload"), blog.uploadImage);

router.get("/categories", requireStaff("blog.posts.view"), blog.listCategories);
router.post("/categories", requireStaff("blog.categories.manage"), blog.saveCategory);
router.put("/categories/:id", requireStaff("blog.categories.manage"), blog.saveCategory);
router.delete("/categories/:id", requireStaff("blog.categories.manage"), blog.deleteCategory);

router.get("/tags", requireStaff("blog.posts.view"), blog.listTags);
router.put("/tags/:slug", requireStaff("blog.tags.manage"), blog.renameTag);
router.delete("/tags/:slug", requireStaff("blog.tags.manage"), blog.deleteTag);

router.get("/authors", requireStaff("blog.posts.view"), blog.listAuthors);
router.post("/authors", requireStaff("blog.authors.manage"), blog.saveAuthor);
router.put("/authors/:id", requireStaff("blog.authors.manage"), blog.saveAuthor);
router.delete("/authors/:id", requireStaff("blog.authors.manage"), blog.deleteAuthor);

router.get("/settings", requireStaff("blog.posts.view"), blog.getSettings);
router.put("/settings", requireStaff("blog.settings.edit"), blog.updateSettings);
router.get("/link-targets", requireStaff("blog.posts.view"), blog.linkTargets);

export default router;
