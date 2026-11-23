import mongoose from "mongoose";
import multer from "multer";
import sharp from "sharp";
import BlogPost from "../models/BlogPost.js";
import BlogCategory from "../models/BlogCategory.js";
import BlogAuthor from "../models/BlogAuthor.js";
import BlogRedirect from "../models/BlogRedirect.js";
import AdminUser from "../models/AdminUser.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { persistWebp } from "../middleware/upload.js";
import {
  RESERVED_SLUGS,
  extractFaqs,
  plainText,
  readingMinutes,
  renderContent,
  sanitizeContent,
  slugify,
  wordCount,
} from "../utils/blogContent.js";
import { renderPost, slugForTag } from "../utils/blogRender.js";
import { getBlogSettings } from "./blogController.js";
import { siteOrigin } from "./seoController.js";

const isId = (v) => mongoose.isValidObjectId(v);
const str = (v, max) => String(v ?? "").trim().slice(0, max);
const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const STATIC_LINKS = [
  ["Home", "/"], ["About", "/about"], ["Pricing", "/pricing"], ["FAQ", "/faq"], ["Contact", "/contact"],
  ["Privacy policy", "/privacy-policy"], ["Blog", "/blog"], ["Create an account", "/signup"],
  ["Get hired (job seeker signup)", "/signup/jobseeker"], ["Hire talent (company signup)", "/signup/company"], ["Log in", "/login"],
];

/* ───────────────────────── authors ───────────────────────── */

export async function ensureDefaultAuthor() {
  const existing = await BlogAuthor.findOne({ isDefault: true });
  if (existing) return existing;
  const any = await BlogAuthor.findOne();
  if (any) {
    any.isDefault = true;
    await any.save();
    return any;
  }
  return BlogAuthor.create({
    name: "Bhautik Bhuva",
    slug: "bhautik-bhuva",
    jobTitle: "Founder and CEO",
    bio: "Bhautik Bhuva is the founder and CEO of My Profile Live, the executive hiring platform operated by NILKANTH ENTERPRISE in Surat.",
    /* The same photo the About page uses for him. */
    image: "/marketing/team/bhutik-bhai-bhuva.jpg",
    isDefault: true,
  });
}

function presentAuthor(a) {
  return {
    id: String(a._id), name: a.name, slug: a.slug, jobTitle: a.jobTitle || "", bio: a.bio || "", image: a.image || "",
    url: a.url || "", sameAs: a.sameAs || [], isDefault: Boolean(a.isDefault),
  };
}

function authorFields(body) {
  const name = str(body.name, 120);
  if (name.length < 2) throw new ApiError(400, "Author name is required.");
  const sameAs = (Array.isArray(body.sameAs) ? body.sameAs : String(body.sameAs || "").split(/[\n,]+/))
    .map((u) => str(u, 300)).filter((u) => /^https?:\/\//i.test(u)).slice(0, 8);
  return { name, jobTitle: str(body.jobTitle, 120), bio: str(body.bio, 1200), image: str(body.image, 500), url: str(body.url, 300), sameAs };
}

async function uniqueSlug(Model, base, excludeId) {
  const root = slugify(base) || "item";
  let slug = root;
  let n = 2;
  while (await Model.exists({ slug, ...(excludeId ? { _id: { $ne: excludeId } } : {}) })) {
    slug = `${root}-${n}`;
    n += 1;
  }
  return slug;
}

export async function listAuthors(req, res) {
  await ensureDefaultAuthor();
  const authors = await BlogAuthor.find().sort({ isDefault: -1, name: 1 }).lean();
  /* `mine` is the signed-in blog manager's own author profile, used to pre-select the author on new posts. */
  const me = await AdminUser.findById(req.user._id).select("author").lean();
  res.json(new ApiResponse(200, { results: authors.map(presentAuthor), mine: me?.author ? String(me.author) : "" }));
}

export async function saveAuthor(req, res) {
  const fields = authorFields(req.body);
  let author;
  if (req.params.id) {
    if (!isId(req.params.id)) throw new ApiError(400, "Invalid author.");
    author = await BlogAuthor.findById(req.params.id);
    if (!author) throw new ApiError(404, "Author not found.");
    Object.assign(author, fields);
  } else {
    author = new BlogAuthor({ ...fields, slug: await uniqueSlug(BlogAuthor, req.body.slug || fields.name) });
  }
  if (req.params.id && req.body.slug) {
    const wanted = slugify(req.body.slug);
    if (wanted && wanted !== author.slug) author.slug = await uniqueSlug(BlogAuthor, wanted, author._id);
  }
  if (req.body.isDefault) {
    await BlogAuthor.updateMany({}, { $set: { isDefault: false } });
    author.isDefault = true;
  }
  await author.save();
  res.json(new ApiResponse(200, presentAuthor(author), "Author saved."));
}

export async function deleteAuthor(req, res) {
  if (!isId(req.params.id)) throw new ApiError(400, "Invalid author.");
  const author = await BlogAuthor.findById(req.params.id);
  if (!author) throw new ApiError(404, "Author not found.");
  if (author.isDefault) throw new ApiError(409, "The default author cannot be deleted. Make another author the default first.");
  const fallback = await ensureDefaultAuthor();
  await BlogPost.updateMany({ author: author._id }, { $set: { author: fallback._id } });
  await author.deleteOne();
  res.json(new ApiResponse(200, {}, "Author deleted. Their posts moved to the default author."));
}

/* ───────────────────────── categories ───────────────────────── */

function presentCategory(c, count = 0) {
  return {
    id: String(c._id), name: c.name, slug: c.slug, description: c.description || "", seoTitle: c.seoTitle || "",
    seoDescription: c.seoDescription || "", index: c.index !== false, order: c.order || 0, posts: count,
  };
}

export async function listCategories(req, res) {
  const [cats, counts] = await Promise.all([
    BlogCategory.find().sort({ order: 1, name: 1 }).lean(),
    BlogPost.aggregate([{ $match: { category: { $ne: null } } }, { $group: { _id: "$category", n: { $sum: 1 } } }]),
  ]);
  const byId = new Map(counts.map((c) => [String(c._id), c.n]));
  res.json(new ApiResponse(200, { results: cats.map((c) => presentCategory(c, byId.get(String(c._id)) || 0)) }));
}

export async function saveCategory(req, res) {
  const name = str(req.body.name, 80);
  if (name.length < 2) throw new ApiError(400, "Category name is required.");
  const fields = {
    name,
    description: str(req.body.description, 400),
    seoTitle: str(req.body.seoTitle, 120),
    seoDescription: str(req.body.seoDescription, 320),
    index: req.body.index !== false,
    order: Number.isFinite(Number(req.body.order)) ? Number(req.body.order) : 0,
  };
  let cat;
  if (req.params.id) {
    if (!isId(req.params.id)) throw new ApiError(400, "Invalid category.");
    cat = await BlogCategory.findById(req.params.id);
    if (!cat) throw new ApiError(404, "Category not found.");
    Object.assign(cat, fields);
    if (req.body.slug) {
      const wanted = slugify(req.body.slug);
      if (wanted && wanted !== cat.slug) cat.slug = await uniqueSlug(BlogCategory, wanted, cat._id);
    }
  } else {
    cat = new BlogCategory({ ...fields, slug: await uniqueSlug(BlogCategory, req.body.slug || name) });
  }
  await cat.save();
  res.json(new ApiResponse(200, presentCategory(cat), "Category saved."));
}

export async function deleteCategory(req, res) {
  if (!isId(req.params.id)) throw new ApiError(400, "Invalid category.");
  const cat = await BlogCategory.findById(req.params.id);
  if (!cat) throw new ApiError(404, "Category not found.");
  await BlogPost.updateMany({ category: cat._id }, { $set: { category: null } });
  await cat.deleteOne();
  res.json(new ApiResponse(200, {}, "Category deleted. Its posts are now uncategorised."));
}

/* ───────────────────────── tags ───────────────────────── */

export async function listTags(req, res) {
  const rows = await BlogPost.aggregate([
    { $unwind: "$tags" },
    { $group: { _id: { $toLower: "$tags" }, name: { $first: "$tags" }, n: { $sum: 1 } } },
    { $sort: { n: -1, _id: 1 } },
  ]);
  res.json(new ApiResponse(200, { results: rows.map((r) => ({ name: r.name, slug: slugForTag(r.name), posts: r.n })) }));
}

function cleanTags(input) {
  const list = Array.isArray(input) ? input : String(input || "").split(",");
  const seen = new Set();
  const tags = [];
  for (const raw of list) {
    const name = str(raw, 40).replace(/^#/, "");
    const slug = slugForTag(name);
    if (!name || !slug || seen.has(slug)) continue;
    seen.add(slug);
    tags.push(name);
    if (tags.length >= 15) break;
  }
  return { tags, tagSlugs: tags.map(slugForTag) };
}

export async function renameTag(req, res) {
  const oldSlug = String(req.params.slug || "").toLowerCase();
  const next = str(req.body.name, 40).replace(/^#/, "");
  if (!next || !slugForTag(next)) throw new ApiError(400, "Enter a tag name.");
  const posts = await BlogPost.find({ tagSlugs: oldSlug });
  for (const post of posts) {
    const { tags, tagSlugs } = cleanTags(post.tags.map((t) => (slugForTag(t) === oldSlug ? next : t)));
    post.tags = tags;
    post.tagSlugs = tagSlugs;
    await post.save();
  }
  res.json(new ApiResponse(200, { updated: posts.length }, "Tag renamed."));
}

export async function deleteTag(req, res) {
  const slug = String(req.params.slug || "").toLowerCase();
  const posts = await BlogPost.find({ tagSlugs: slug });
  for (const post of posts) {
    const { tags, tagSlugs } = cleanTags(post.tags.filter((t) => slugForTag(t) !== slug));
    post.tags = tags;
    post.tagSlugs = tagSlugs;
    await post.save();
  }
  res.json(new ApiResponse(200, { updated: posts.length }, "Tag removed from all posts."));
}

/* ───────────────────────── posts ───────────────────────── */

function stateOf(post) {
  if (post.status === "published") return post.publishedAt && new Date(post.publishedAt) > new Date() ? "scheduled" : "published";
  return post.status;
}

function presentPostRow(p) {
  return {
    id: String(p._id), title: p.title, slug: p.slug, state: stateOf(p), status: p.status, publishedAt: p.publishedAt,
    updatedAt: p.updatedAt, category: p.category ? { id: String(p.category._id), name: p.category.name } : null,
    author: p.author ? { id: String(p.author._id), name: p.author.name } : null,
    tags: p.tags || [], wordCount: p.wordCount || 0, noindex: p.seo?.index === false, featured: Boolean(p.featured),
    image: p.featuredImage?.url || "",
  };
}

function presentPostFull(p) {
  return {
    id: String(p._id), title: p.title, slug: p.slug, excerpt: p.excerpt || "", contentHtml: p.contentHtml || "",
    featuredImage: {
      url: p.featuredImage?.url || "", alt: p.featuredImage?.alt || "", caption: p.featuredImage?.caption || "",
      width: p.featuredImage?.width || 0, height: p.featuredImage?.height || 0,
    },
    category: p.category ? String(p.category._id || p.category) : "",
    tags: p.tags || [],
    author: p.author ? String(p.author._id || p.author) : "",
    status: p.status, state: stateOf(p), publishedAt: p.publishedAt,
    seo: {
      title: p.seo?.title || "", description: p.seo?.description || "", canonical: p.seo?.canonical || "",
      index: p.seo?.index !== false, follow: p.seo?.follow !== false, noarchive: Boolean(p.seo?.noarchive),
      nosnippet: Boolean(p.seo?.nosnippet), maxImagePreview: p.seo?.maxImagePreview || "large",
      focusKeyword: p.seo?.focusKeyword || "", ogTitle: p.seo?.ogTitle || "", ogDescription: p.seo?.ogDescription || "",
      ogImage: p.seo?.ogImage || "",
    },
    schemaType: p.schemaType || "BlogPosting",
    featured: Boolean(p.featured), showToc: p.showToc !== false, showAuthor: p.showAuthor !== false,
    relatedPosts: (p.relatedPosts || []).map(String),
    wordCount: p.wordCount || 0, readingMinutes: p.readingMinutes || 1,
    createdAt: p.createdAt, updatedAt: p.updatedAt,
  };
}

/** Copies the editor's input onto a post document, cleaning every field. Saves nothing. */
async function applyInput(post, body, { preview = false } = {}) {
  const title = str(body.title, 200);
  if (title.length < 3) throw new ApiError(400, "Write a title of at least 3 characters.");
  post.title = title;

  const contentHtml = sanitizeContent(body.contentHtml);
  if (contentHtml !== post.contentHtml) post.contentUpdatedAt = new Date();
  post.contentHtml = contentHtml;
  post.faqs = extractFaqs(contentHtml);
  post.wordCount = wordCount(contentHtml);
  post.readingMinutes = readingMinutes(post.wordCount);
  post.excerpt = str(body.excerpt, 400) || str(plainText(contentHtml), 160);

  const fi = body.featuredImage || {};
  post.featuredImage = {
    url: str(fi.url, 500), alt: str(fi.alt, 200), caption: str(fi.caption, 300),
    width: Math.max(0, Math.min(10000, Number(fi.width) || 0)), height: Math.max(0, Math.min(10000, Number(fi.height) || 0)),
  };

  /* Category. An unknown id is ignored. */
  post.category = isId(body.category) && (await BlogCategory.exists({ _id: body.category })) ? body.category : null;
  const { tags, tagSlugs } = cleanTags(body.tags);
  post.tags = tags;
  post.tagSlugs = tagSlugs;

  const author = isId(body.author) && (await BlogAuthor.findById(body.author));
  post.author = (author || (await ensureDefaultAuthor()))._id;

  const seo = body.seo || {};
  post.seo = {
    title: str(seo.title, 120), description: str(seo.description, 320), canonical: str(seo.canonical, 500),
    index: seo.index !== false, follow: seo.follow !== false, noarchive: Boolean(seo.noarchive), nosnippet: Boolean(seo.nosnippet),
    maxImagePreview: ["none", "standard", "large"].includes(seo.maxImagePreview) ? seo.maxImagePreview : "large",
    focusKeyword: str(seo.focusKeyword, 80), ogTitle: str(seo.ogTitle, 120), ogDescription: str(seo.ogDescription, 320),
    ogImage: str(seo.ogImage, 500),
  };
  if (post.seo.canonical && !/^(https?:\/\/|\/)/i.test(post.seo.canonical)) throw new ApiError(400, "The canonical URL must start with https:// or /.");
  post.schemaType = ["BlogPosting", "Article", "NewsArticle"].includes(body.schemaType) ? body.schemaType : "BlogPosting";
  post.featured = Boolean(body.featured);
  post.showToc = body.showToc !== false;
  post.showAuthor = body.showAuthor !== false;
  post.relatedPosts = (Array.isArray(body.relatedPosts) ? body.relatedPosts : []).filter(isId).slice(0, 6);

  /* Status and date. "Published" with a future date is a scheduled post. */
  const status = ["draft", "published", "archived"].includes(body.status) ? body.status : "draft";
  post.status = status;
  let when = body.publishedAt ? new Date(body.publishedAt) : null;
  if (when && Number.isNaN(when.getTime())) throw new ApiError(400, "That publish date is not valid.");
  if (status === "published") {
    if (post.wordCount < 30) throw new ApiError(400, "Add at least 30 words of content before publishing.");
    if (!when) when = post.publishedAt || new Date();
  }
  post.publishedAt = when || post.publishedAt || null;

  /* Slug. Changing the slug of a post that was public keeps the old address working. */
  const wanted = slugify(body.slug || "") || slugify(title);
  if (!wanted) throw new ApiError(400, "Add a title with letters or numbers.");
  if (RESERVED_SLUGS.has(wanted)) throw new ApiError(400, `“${wanted}” is reserved. Choose a different URL.`);
  if (preview) {
    post.slug = wanted;
  } else if (wanted !== post.slug) {
    const hadSlug = post.slug;
    const clash = await BlogPost.exists({ slug: wanted, ...(post._id ? { _id: { $ne: post._id } } : {}) });
    if (clash) throw new ApiError(409, "Another post already uses this URL. Choose a different one.");
    if (hadSlug) post.$locals.oldSlug = hadSlug;
    post.slug = wanted;
  }
}

async function afterSave(post) {
  const old = post.$locals.oldSlug;
  if (old && post.publishedAt) {
    await BlogRedirect.updateOne({ from: old }, { $set: { post: post._id } }, { upsert: true });
  }
  await BlogRedirect.deleteOne({ from: post.slug });
}

export async function listPosts(req, res) {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const page = Math.max(1, Number(req.query.page) || 1);
  const filter = {};
  const now = new Date();
  const status = String(req.query.status || "");
  if (status === "published") Object.assign(filter, { status: "published", publishedAt: { $lte: now } });
  else if (status === "scheduled") Object.assign(filter, { status: "published", publishedAt: { $gt: now } });
  else if (status === "draft" || status === "archived") filter.status = status;
  if (isId(req.query.category)) filter.category = req.query.category;
  const q = str(req.query.q, 80);
  if (q) filter.$or = [{ title: new RegExp(escapeRegex(q), "i") }, { slug: new RegExp(escapeRegex(q), "i") }, { tags: new RegExp(escapeRegex(q), "i") }];

  const [total, rows, counts] = await Promise.all([
    BlogPost.countDocuments(filter),
    BlogPost.find(filter).populate("category", "name").populate("author", "name").sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    BlogPost.aggregate([{ $group: { _id: { s: "$status", future: { $gt: ["$publishedAt", now] } }, n: { $sum: 1 } } }]),
  ]);
  const summary = { all: 0, published: 0, scheduled: 0, draft: 0, archived: 0 };
  for (const c of counts) {
    summary.all += c.n;
    if (c._id.s === "published") summary[c._id.future ? "scheduled" : "published"] += c.n;
    else summary[c._id.s] += c.n;
  }
  res.json(new ApiResponse(200, { total, page, pages: Math.max(1, Math.ceil(total / limit)), summary, results: rows.map(presentPostRow) }));
}

export async function getPost(req, res) {
  if (!isId(req.params.id)) throw new ApiError(400, "Invalid post.");
  const post = await BlogPost.findById(req.params.id).lean();
  if (!post) throw new ApiError(404, "Post not found.");
  res.json(new ApiResponse(200, presentPostFull(post)));
}

export async function createPost(req, res) {
  const post = new BlogPost();
  await applyInput(post, req.body);
  await post.save();
  await afterSave(post);
  res.status(201).json(new ApiResponse(201, presentPostFull(post), "Post saved."));
}

export async function updatePost(req, res) {
  if (!isId(req.params.id)) throw new ApiError(400, "Invalid post.");
  const post = await BlogPost.findById(req.params.id);
  if (!post) throw new ApiError(404, "Post not found.");
  await applyInput(post, req.body);
  await post.save();
  await afterSave(post);
  res.json(new ApiResponse(200, presentPostFull(post), "Post saved."));
}

export async function deletePost(req, res) {
  if (!isId(req.params.id)) throw new ApiError(400, "Invalid post.");
  const post = await BlogPost.findById(req.params.id);
  if (!post) throw new ApiError(404, "Post not found.");
  await BlogRedirect.deleteMany({ post: post._id });
  await BlogPost.updateMany({ relatedPosts: post._id }, { $pull: { relatedPosts: post._id } });
  await post.deleteOne();
  res.json(new ApiResponse(200, {}, "Post deleted."));
}

export async function duplicatePost(req, res) {
  if (!isId(req.params.id)) throw new ApiError(400, "Invalid post.");
  const source = await BlogPost.findById(req.params.id).lean();
  if (!source) throw new ApiError(404, "Post not found.");
  const { _id, createdAt, updatedAt, __v, ...rest } = source;
  const slug = await uniqueSlug(BlogPost, `${source.slug}-copy`);
  const copy = await BlogPost.create({ ...rest, title: `Copy of ${source.title}`.slice(0, 200), slug, status: "draft", publishedAt: null, featured: false, contentUpdatedAt: new Date() });
  res.status(201).json(new ApiResponse(201, presentPostFull(copy), "Copy created as a draft."));
}

/** POST /preview renders the editor's current content without saving it. */
export async function previewPost(req, res) {
  const post = new BlogPost({ slug: "preview" });
  await applyInput(post, { ...req.body, status: "draft" }, { preview: true });
  if (!post.publishedAt) post.publishedAt = new Date();
  const [category, author] = await Promise.all([
    post.category ? BlogCategory.findById(post.category).lean() : null,
    BlogAuthor.findById(post.author).lean(),
  ]);
  const plain = post.toObject();
  plain.category = category;
  plain.author = author;
  const html = renderPost({ origin: siteOrigin(), post: plain, rendered: renderContent(plain.contentHtml), related: [], preview: true });
  res.set("Content-Type", "text/html; charset=utf-8");
  res.set("X-Robots-Tag", "noindex, nofollow");
  res.send(html);
}

/* ───────────────────────── images ───────────────────────── */

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024, files: 1 } }).single("image");

function looksLikeImage(buf) {
  if (!buf || buf.length < 12) return false;
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const webp = buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP";
  return jpeg || png || webp;
}

export function uploadImage(req, res, next) {
  upload(req, res, async (err) => {
    try {
      if (err) throw new ApiError(400, err.code === "LIMIT_FILE_SIZE" ? "That image is larger than 6 MB." : "Upload rejected.");
      if (!req.file) throw new ApiError(400, "Choose an image to upload.");
      if (!looksLikeImage(req.file.buffer)) throw new ApiError(400, "Only JPG, PNG or WebP images are allowed.");
      const meta = await sharp(req.file.buffer, { limitInputPixels: 40_000_000 }).metadata().catch(() => null);
      if (!meta?.width) throw new ApiError(400, "Could not read that image.");
      const id = await persistWebp(req.file.buffer, 1600);
      const scale = Math.min(1, 1600 / Math.max(meta.width, meta.height));
      res.json(new ApiResponse(200, { url: `/uploads/${id}.webp`, width: Math.round(meta.width * scale), height: Math.round(meta.height * scale) }, "Image uploaded."));
    } catch (e) {
      next(e);
    }
  });
}

/* ───────────────────────── settings and link finder ───────────────────────── */

export async function getSettings(req, res) {
  const s = await getBlogSettings();
  res.json(new ApiResponse(200, { title: s.title, heading: s.heading, intro: s.intro, seoTitle: s.seoTitle, seoDescription: s.seoDescription, index: s.index !== false, postsPerPage: s.postsPerPage }));
}

export async function updateSettings(req, res) {
  const s = await getBlogSettings();
  const b = req.body || {};
  if (b.title !== undefined) s.title = str(b.title, 80) || "Blog";
  if (b.heading !== undefined) s.heading = str(b.heading, 120) || "Blog";
  if (b.intro !== undefined) s.intro = str(b.intro, 400);
  if (b.seoTitle !== undefined) s.seoTitle = str(b.seoTitle, 120) || "Blog | My Profile Live";
  if (b.seoDescription !== undefined) s.seoDescription = str(b.seoDescription, 320);
  if (b.index !== undefined) s.index = Boolean(b.index);
  if (b.postsPerPage !== undefined) s.postsPerPage = Math.min(30, Math.max(3, Number(b.postsPerPage) || 9));
  await s.save();
  res.json(new ApiResponse(200, { title: s.title }, "Blog settings saved."));
}

/** GET /link-targets?q= finds site pages and posts for the internal-link picker. */
export async function linkTargets(req, res) {
  const q = str(req.query.q, 60).toLowerCase();
  const pages = STATIC_LINKS.filter(([label, url]) => !q || label.toLowerCase().includes(q) || url.includes(q)).map(([label, url]) => ({ label, url, type: "page" }));
  const filter = q ? { $or: [{ title: new RegExp(escapeRegex(q), "i") }, { slug: new RegExp(escapeRegex(q), "i") }] } : {};
  const posts = await BlogPost.find({ ...filter, status: { $ne: "archived" } }).select("title slug status").sort({ updatedAt: -1 }).limit(12).lean();
  const cats = await BlogCategory.find(q ? { name: new RegExp(escapeRegex(q), "i") } : {}).select("name slug").limit(6).lean();
  res.json(
    new ApiResponse(200, {
      results: [
        ...pages,
        ...posts.map((p) => ({ label: p.title, url: `/blog/${p.slug}`, type: p.status === "published" ? "post" : "draft post" })),
        ...cats.map((c) => ({ label: `Category: ${c.name}`, url: `/blog/category/${c.slug}`, type: "category" })),
      ].slice(0, 30),
    })
  );
}
