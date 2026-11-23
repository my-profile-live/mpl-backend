import BlogPost from "../models/BlogPost.js";
import BlogCategory from "../models/BlogCategory.js";
import BlogAuthor from "../models/BlogAuthor.js";
import BlogSettings from "../models/BlogSettings.js";
import { escapeHtml, plainText, toMarkdown } from "./blogContent.js";
import { slugForTag } from "./blogRender.js";

/* Kept here (not imported from blogController) so the SEO feeds never form an import loop. */
const visible = () => ({ status: "published", publishedAt: { $ne: null, $lte: new Date() } });
const day = (value) => (value ? new Date(value).toISOString().slice(0, 10) : undefined);
const abs = (origin, url) => (/^https?:\/\//i.test(url || "") ? url : `${origin}${url || ""}`);

function selfCanonical(origin, post) {
  const own = `${origin}/blog/${post.slug}`;
  const c = String(post.seo?.canonical || "").trim();
  return !c || abs(origin, c).replace(/\/$/, "") === own;
}

function entry(loc, lastmod, changefreq, priority, image) {
  const img = image?.url
    ? `<image:image><image:loc>${escapeHtml(image.url)}</image:loc>${image.alt ? `<image:caption>${escapeHtml(image.alt)}</image:caption>` : ""}</image:image>`
    : "";
  return `<url><loc>${escapeHtml(loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}<changefreq>${changefreq}</changefreq><priority>${priority}</priority>${img}</url>`;
}

/** Blog URLs for the XML sitemap. Only indexable, published pages are listed. */
export async function blogSitemapEntries(origin) {
  const settings = await BlogSettings.findOne({ key: "main" }).lean();
  const posts = await BlogPost.find(visible())
    .select("slug updatedAt contentUpdatedAt publishedAt featuredImage seo category tagSlugs author")
    .sort({ publishedAt: -1 })
    .lean();
  if (!posts.length) return [];

  const out = [];
  if (settings?.index !== false) {
    out.push(entry(`${origin}/blog`, day(posts[0].contentUpdatedAt || posts[0].publishedAt), "daily", "0.8"));
  }

  const indexable = posts.filter((p) => p.seo?.index !== false && selfCanonical(origin, p));
  for (const p of indexable) {
    const image = p.featuredImage?.url ? { url: abs(origin, p.featuredImage.url), alt: p.featuredImage.alt } : null;
    out.push(entry(`${origin}/blog/${p.slug}`, day(p.contentUpdatedAt || p.updatedAt || p.publishedAt), "monthly", "0.7", image));
  }

  const catIds = [...new Set(posts.filter((p) => p.category).map((p) => String(p.category)))];
  if (catIds.length) {
    const cats = await BlogCategory.find({ _id: { $in: catIds }, index: { $ne: false } }).select("slug updatedAt").lean();
    for (const c of cats) out.push(entry(`${origin}/blog/category/${c.slug}`, day(c.updatedAt), "weekly", "0.5"));
  }

  const tagCount = new Map();
  for (const p of posts) for (const slug of p.tagSlugs || []) tagCount.set(slug, (tagCount.get(slug) || 0) + 1);
  for (const [slug, n] of tagCount) if (n >= 2) out.push(entry(`${origin}/blog/tag/${slug}`, undefined, "weekly", "0.4"));

  const authorIds = [...new Set(posts.filter((p) => p.author).map((p) => String(p.author)))];
  if (authorIds.length) {
    const authors = await BlogAuthor.find({ _id: { $in: authorIds } }).select("slug updatedAt").lean();
    for (const a of authors) out.push(entry(`${origin}/blog/author/${a.slug}`, day(a.updatedAt), "monthly", "0.4"));
  }
  return out;
}

/** Lines for the "## Blog" section of llms.txt. */
export async function blogLlmsLines(origin) {
  const posts = await BlogPost.find(visible())
    .select("title slug excerpt seo.description seo.index")
    .sort({ publishedAt: -1 })
    .limit(60)
    .lean();
  const items = posts
    .filter((p) => p.seo?.index !== false)
    .map((p) => {
      const note = String(p.excerpt || p.seo?.description || "").replace(/\s+/g, " ").trim().slice(0, 200);
      const title = String(p.title).replace(/[\[\]\r\n]+/g, " ").trim();
      return note ? `- [${title}](${origin}/blog/${p.slug}): ${note}` : `- [${title}](${origin}/blog/${p.slug})`;
    });
  return [
    "## Blog",
    "",
    `- [Blog home](${origin}/blog): Hiring and career articles from My Profile Live`,
    `- [RSS feed](${origin}/blog/rss.xml): Latest articles`,
    ...items,
    "",
  ];
}

/** Full article text for llms-full.txt. */
export async function blogFullText(origin) {
  const posts = await BlogPost.find(visible())
    .populate("category", "name")
    .populate("author", "name jobTitle")
    .sort({ publishedAt: -1 })
    .limit(200)
    .lean();
  const blocks = posts
    .filter((p) => p.seo?.index !== false)
    .map((p) => {
      const head = [
        `### ${p.title}`,
        "",
        `URL: ${origin}/blog/${p.slug}`,
        `Published: ${day(p.publishedAt)}`,
        p.contentUpdatedAt ? `Updated: ${day(p.contentUpdatedAt)}` : "",
        p.author ? `Author: ${p.author.name}${p.author.jobTitle ? `, ${p.author.jobTitle}` : ""}` : "",
        p.category ? `Category: ${p.category.name}` : "",
        p.tags?.length ? `Tags: ${p.tags.join(", ")}` : "",
        "",
        p.excerpt ? `> ${plainText(p.excerpt)}` : "",
        "",
      ].filter((line, i, arr) => line !== "" || arr[i - 1] !== "");
      return `${head.join("\n")}\n${toMarkdown(p.contentHtml)}\n`;
    });
  return blocks.length ? ["## Blog articles (full text)", "", ...blocks].join("\n") : "";
}

export { slugForTag };
