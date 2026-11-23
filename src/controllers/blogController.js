import BlogPost from "../models/BlogPost.js";
import BlogCategory from "../models/BlogCategory.js";
import BlogAuthor from "../models/BlogAuthor.js";
import BlogRedirect from "../models/BlogRedirect.js";
import BlogSettings from "../models/BlogSettings.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { renderContent, RESERVED_SLUGS } from "../utils/blogContent.js";
import {
  renderListing,
  renderNotFound,
  renderPost,
  renderRss,
  robotsValue,
  slugForTag,
} from "../utils/blogRender.js";
import { siteOrigin } from "./seoController.js";

export function visibleFilter() {
  return { status: "published", publishedAt: { $ne: null, $lte: new Date() } };
}

export async function getBlogSettings() {
  let doc = await BlogSettings.findOne({ key: "main" });
  if (!doc) {
    try {
      doc = await BlogSettings.create({ key: "main" });
    } catch {
      doc = await BlogSettings.findOne({ key: "main" });
    }
  }
  return doc;
}

/** Categories that have at least one visible post, in the order the admin set. */
export async function categoriesInUse() {
  const used = await BlogPost.distinct("category", { ...visibleFilter(), category: { $ne: null } });
  if (!used.length) return [];
  return BlogCategory.find({ _id: { $in: used } }).sort({ order: 1, name: 1 }).lean();
}

function sendHtml(res, html, { status = 200, robots = "" } = {}) {
  res.status(status);
  res.set("Content-Type", "text/html; charset=utf-8");
  res.set("Cache-Control", status === 200 ? "public, max-age=300" : "no-store");
  if (robots && /noindex/.test(robots)) res.set("X-Robots-Tag", robots);
  res.send(html);
}

function pageNumber(req) {
  const n = Number(req.params.page || 1);
  return Number.isInteger(n) && n >= 1 ? n : 0;
}

const CARD_SELECT = "title slug excerpt featuredImage category publishedAt readingMinutes seo.description";

async function listingFor(req, res, { filter, kind, heading, intro, eyebrow, basePath, seoTitle, seoDescription, activeCategory, robots, redirectFirstPage = true }) {
  const origin = siteOrigin();
  const settings = await getBlogSettings();
  const page = pageNumber(req);
  if (!page) return sendHtml(res, renderNotFound(origin), { status: 404 });
  if (req.params.page && page === 1 && redirectFirstPage) return res.redirect(301, basePath);

  const perPage = settings.postsPerPage || 9;
  const where = { ...visibleFilter(), ...filter };
  const total = await BlogPost.countDocuments(where);
  const pages = Math.max(1, Math.ceil(total / perPage));
  if (page > pages) return sendHtml(res, renderNotFound(origin), { status: 404 });

  const posts = await BlogPost.find(where)
    .select(CARD_SELECT)
    .populate("category", "name slug")
    .sort({ featured: -1, publishedAt: -1 })
    .skip((page - 1) * perPage)
    .limit(perPage)
    .lean();

  const categories = kind === "home" || kind === "category" ? await categoriesInUse() : [];
  const html = renderListing({
    origin, kind, heading, intro, eyebrow, posts, page, pages, basePath, categories, activeCategory,
    seoTitle, seoDescription, robots,
  });
  return sendHtml(res, html, { robots });
}

/** GET /blog and /blog/page/:page */
export async function blogHome(req, res) {
  const settings = await getBlogSettings();
  return listingFor(req, res, {
    filter: {},
    kind: "home",
    heading: settings.heading || "Blog",
    intro: settings.intro,
    eyebrow: settings.title || "Blog",
    basePath: "/blog",
    seoTitle: settings.seoTitle,
    seoDescription: settings.seoDescription,
    robots: settings.index === false ? "noindex, follow" : "index, follow, max-image-preview:large",
  });
}

export async function categoryPage(req, res) {
  const category = await BlogCategory.findOne({ slug: String(req.params.slug || "").toLowerCase() }).lean();
  if (!category) return sendHtml(res, renderNotFound(siteOrigin()), { status: 404 });
  return listingFor(req, res, {
    filter: { category: category._id },
    kind: "category",
    heading: category.name,
    intro: category.description,
    eyebrow: "Category",
    basePath: `/blog/category/${category.slug}`,
    seoTitle: category.seoTitle || `${category.name} articles | My Profile Live`,
    seoDescription: category.seoDescription || category.description || `Articles about ${category.name} from My Profile Live.`,
    activeCategory: category.slug,
    robots: category.index === false ? "noindex, follow" : "index, follow, max-image-preview:large",
  });
}

export async function tagPage(req, res) {
  const slug = String(req.params.slug || "").toLowerCase();
  const first = await BlogPost.findOne({ ...visibleFilter(), tagSlugs: slug }).select("tags tagSlugs").lean();
  if (!first) return sendHtml(res, renderNotFound(siteOrigin()), { status: 404 });
  const name = first.tags.find((t) => slugForTag(t) === slug) || slug;
  const count = await BlogPost.countDocuments({ ...visibleFilter(), tagSlugs: slug });
  return listingFor(req, res, {
    filter: { tagSlugs: slug },
    kind: "tag",
    heading: `#${name}`,
    intro: `Articles tagged ${name}.`,
    eyebrow: "Tag",
    basePath: `/blog/tag/${slug}`,
    seoTitle: `${name} articles | My Profile Live`,
    seoDescription: `Articles tagged ${name} on the My Profile Live blog.`,
    /* A tag with one article is thin content, so keep it out of search results. */
    robots: count < 2 ? "noindex, follow" : "index, follow, max-image-preview:large",
  });
}

export async function authorPage(req, res) {
  const author = await BlogAuthor.findOne({ slug: String(req.params.slug || "").toLowerCase() }).lean();
  if (!author) return sendHtml(res, renderNotFound(siteOrigin()), { status: 404 });
  return listingFor(req, res, {
    filter: { author: author._id },
    kind: "author",
    heading: author.name,
    intro: [author.jobTitle, author.bio].filter(Boolean).join(". "),
    eyebrow: "Author",
    basePath: `/blog/author/${author.slug}`,
    seoTitle: `${author.name} | My Profile Live blog`,
    seoDescription: author.bio || `Articles by ${author.name} on the My Profile Live blog.`,
    robots: "index, follow",
  });
}

export async function relatedFor(post, limit = 3) {
  const picked = [];
  const seen = new Set([String(post._id)]);
  const take = (rows) => {
    for (const row of rows) {
      if (picked.length >= limit) break;
      if (seen.has(String(row._id))) continue;
      seen.add(String(row._id));
      picked.push(row);
    }
  };
  if (post.relatedPosts?.length) {
    take(await BlogPost.find({ _id: { $in: post.relatedPosts }, ...visibleFilter() }).select(CARD_SELECT).populate("category", "name slug").lean());
  }
  if (picked.length < limit && post.tagSlugs?.length) {
    take(
      await BlogPost.find({ ...visibleFilter(), _id: { $nin: [...seen] }, tagSlugs: { $in: post.tagSlugs } })
        .select(CARD_SELECT).populate("category", "name slug").sort({ publishedAt: -1 }).limit(limit).lean()
    );
  }
  if (picked.length < limit && post.category) {
    take(
      await BlogPost.find({ ...visibleFilter(), _id: { $nin: [...seen] }, category: post.category._id || post.category })
        .select(CARD_SELECT).populate("category", "name slug").sort({ publishedAt: -1 }).limit(limit).lean()
    );
  }
  if (picked.length < limit) {
    take(
      await BlogPost.find({ ...visibleFilter(), _id: { $nin: [...seen] } })
        .select(CARD_SELECT).populate("category", "name slug").sort({ publishedAt: -1 }).limit(limit).lean()
    );
  }
  return picked;
}

/** GET /blog/:slug */
export async function postPage(req, res) {
  const origin = siteOrigin();
  const slug = String(req.params.slug || "").toLowerCase();
  if (RESERVED_SLUGS.has(slug)) return sendHtml(res, renderNotFound(origin), { status: 404 });

  const post = await BlogPost.findOne({ slug, ...visibleFilter() })
    .populate("category", "name slug")
    .populate("author")
    .lean();

  if (!post) {
    const moved = await BlogRedirect.findOne({ from: slug }).populate("post", "slug status publishedAt").lean();
    if (moved?.post && moved.post.status === "published" && moved.post.publishedAt && new Date(moved.post.publishedAt) <= new Date()) {
      return res.redirect(301, `/blog/${moved.post.slug}`);
    }
    return sendHtml(res, renderNotFound(origin), { status: 404 });
  }

  const rendered = renderContent(post.contentHtml);
  const related = await relatedFor(post);
  const html = renderPost({ origin, post, rendered, related });
  return sendHtml(res, html, { robots: robotsValue(post.seo) });
}

/** GET /blog/rss.xml */
export async function rssFeed(req, res) {
  const origin = siteOrigin();
  const settings = await getBlogSettings();
  const posts = await BlogPost.find(visibleFilter())
    .select("title slug excerpt category publishedAt seo.description")
    .populate("category", "name")
    .sort({ publishedAt: -1 })
    .limit(30)
    .lean();
  res.set("Content-Type", "application/rss+xml; charset=utf-8");
  res.set("Cache-Control", "public, max-age=600");
  res.send(renderRss({ origin, posts, settings }));
}

/** GET /api/public/blog-latest: used by the home page "Latest articles" strip. */
export async function latestJson(req, res) {
  const limit = Math.min(6, Math.max(1, Number(req.query.limit) || 3));
  const posts = await BlogPost.find(visibleFilter())
    .select(CARD_SELECT)
    .populate("category", "name slug")
    .sort({ publishedAt: -1 })
    .limit(limit)
    .lean();
  res.set("Cache-Control", "public, max-age=300");
  res.json(
    new ApiResponse(200, {
      posts: posts.map((p) => ({
        title: p.title,
        slug: p.slug,
        url: `/blog/${p.slug}`,
        excerpt: p.excerpt || p.seo?.description || "",
        image: p.featuredImage?.url || "",
        imageAlt: p.featuredImage?.alt || "",
        category: p.category ? { name: p.category.name, slug: p.category.slug } : null,
        publishedAt: p.publishedAt,
        readingMinutes: p.readingMinutes,
      })),
    })
  );
}
