import { clamp, escapeHtml } from "./blogContent.js";
import { crawlerGraph, jsonLdTag } from "../controllers/seoController.js";

const SOCIAL = [
  ["X", "https://x.com/myprofilelive"],
  ["Instagram", "https://www.instagram.com/myprofilelive/"],
  ["Facebook", "https://www.facebook.com/myprofilelive"],
  ["YouTube", "https://www.youtube.com/@myprofilelive"],
  ["LinkedIn", "https://www.linkedin.com/company/my-profile-livee"],
];

const e = escapeHtml;

export function absUrl(origin, value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (/^https?:\/\//i.test(text)) return text;
  return `${origin}${text.startsWith("/") ? "" : "/"}${text}`;
}

export function formatDate(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

function isoDate(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function slugForTag(tag) {
  return String(tag || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/** Builds the robots meta value from the post's SEO switches. */
export function robotsValue(seo = {}) {
  const parts = [seo.index === false ? "noindex" : "index", seo.follow === false ? "nofollow" : "follow"];
  if (seo.noarchive) parts.push("noarchive");
  if (seo.nosnippet) parts.push("nosnippet");
  if (seo.index !== false) {
    parts.push(`max-image-preview:${seo.maxImagePreview || "large"}`, "max-snippet:-1", "max-video-preview:-1");
  }
  return parts.join(", ");
}

const CSS = `
:root{--navy:#142B55;--deep:#0B1735;--blue:#315DB5;--green:#13A678;--bg:#F7F9FC;--ink:#17243D;--muted:#68758A;--line:#E5EAF1}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:#fff;line-height:1.7;-webkit-font-smoothing:antialiased}
a{color:var(--blue)}img{max-width:100%;height:auto}
h1,h2,h3,h4{font-family:Manrope,Inter,system-ui,sans-serif;color:var(--deep);line-height:1.2;letter-spacing:-.01em}
.wrap{max-width:1152px;margin:0 auto;padding:0 20px}
.skip{position:absolute;left:-999px}.skip:focus{left:12px;top:12px;background:#fff;padding:8px 12px;z-index:99}
header.top{position:sticky;top:0;z-index:50;background:rgba(255,255,255,.96);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
.bar{display:flex;align-items:center;justify-content:space-between;height:72px;gap:16px}
.bar img.logo{height:40px;width:auto;display:block}
nav.main{display:flex;gap:28px;align-items:center}
nav.main a{color:var(--ink);text-decoration:none;font-weight:600;font-size:15px}
nav.main a:hover,nav.main a[aria-current]{color:var(--blue)}
.actions{display:flex;gap:10px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border-radius:12px;padding:11px 18px;font-weight:700;font-size:15px;text-decoration:none;color:#fff;border:0;cursor:pointer;font-family:inherit}
.btn.navy{background:var(--navy)}.btn.green{background:var(--green)}.btn.ghost{background:#fff;color:var(--navy);border:1px solid var(--line)}
.btn:hover{filter:brightness(1.08)}
#nav-toggle{display:none}.burger{display:none;cursor:pointer;width:42px;height:42px;border:1px solid var(--line);border-radius:12px;align-items:center;justify-content:center}
.burger span,.burger span:before,.burger span:after{display:block;width:18px;height:2px;background:var(--deep);position:relative;content:""}
.burger span:before{position:absolute;top:-6px}.burger span:after{position:absolute;top:6px}
@media(max-width:860px){nav.main,.actions{display:none}.burger{display:flex}
#nav-toggle:checked~.panel{display:flex}
.panel{display:none;flex-direction:column;gap:4px;padding:12px 20px 18px;border-top:1px solid var(--line);background:#fff}
.panel a{padding:12px 6px;color:var(--ink);font-weight:600;text-decoration:none;border-radius:10px}
.panel .btn{color:#fff;margin-top:6px}}
@media(min-width:861px){.panel{display:none!important}}
.crumbs{font-size:14px;color:var(--muted);padding-top:22px;padding-bottom:0}.crumbs a{color:var(--muted);text-decoration:none}.crumbs a:hover{color:var(--blue)}.crumbs span{margin:0 6px}
.hero{padding-top:44px;padding-bottom:8px}
.eyebrow{display:inline-block;font-size:13px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--green);text-decoration:none}
.hero h1{font-size:clamp(32px,5vw,48px);margin:10px 0 12px}.hero p.lead{font-size:18px;color:var(--muted);max-width:680px;margin:0}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;padding:28px 0 8px}
@media(max-width:980px){.grid{grid-template-columns:repeat(2,1fr)}}@media(max-width:620px){.grid{grid-template-columns:1fr}}
.card{display:flex;flex-direction:column;background:#fff;border:1px solid var(--line);border-radius:20px;overflow:hidden;transition:box-shadow .2s,transform .2s}
.card:hover{box-shadow:0 14px 36px -18px rgba(20,43,85,.35);transform:translateY(-2px)}
.card .thumb{aspect-ratio:16/9;background:linear-gradient(135deg,#E7EEF8,#DDF3EA);display:block;overflow:hidden}
.card .thumb img{width:100%;height:100%;object-fit:cover;display:block}
.card .body{padding:18px 20px 22px;display:flex;flex-direction:column;gap:8px;flex:1}
.chip{display:inline-block;align-self:flex-start;background:#E7EEF8;color:var(--navy);font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;text-decoration:none}
.card h2,.card h3{font-size:20px;margin:0}.card h2 a,.card h3 a{color:var(--deep);text-decoration:none}.card h2 a:hover,.card h3 a:hover{color:var(--blue)}
.card p{margin:0;color:var(--muted);font-size:15px;line-height:1.6}
.meta{font-size:13px;color:var(--muted);display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:auto;padding-top:6px}
.cats{display:flex;flex-wrap:wrap;gap:8px;padding-top:22px}.cats a{border:1px solid var(--line);color:var(--ink);text-decoration:none;font-weight:600;font-size:14px;padding:7px 14px;border-radius:999px}.cats a:hover,.cats a[aria-current]{background:var(--navy);color:#fff;border-color:var(--navy)}
.pager{display:flex;gap:8px;justify-content:center;padding-top:28px;padding-bottom:56px;flex-wrap:wrap}.pager a,.pager span{min-width:42px;height:42px;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--line);border-radius:12px;text-decoration:none;color:var(--ink);font-weight:600;padding:0 12px}.pager span[aria-current]{background:var(--navy);color:#fff;border-color:var(--navy)}
.empty{padding:60px 20px;color:var(--muted);text-align:center}
article.post{max-width:760px;margin:0 auto;padding:0 20px}
.post .hero{padding-top:30px}
.byline{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;color:var(--muted);font-size:14px;margin-top:18px}.byline a{color:var(--ink);font-weight:600;text-decoration:none}
.feature{margin:26px auto 0;max-width:1000px;padding:0 20px}.feature img{width:100%;border-radius:20px;display:block;aspect-ratio:16/9;object-fit:cover}.feature figcaption{font-size:13px;color:var(--muted);text-align:center;margin-top:8px}
.toc{border:1px solid var(--line);background:var(--bg);border-radius:16px;padding:14px 18px;margin:28px 0}.toc summary{cursor:pointer;font-weight:700;color:var(--deep);font-family:Manrope,sans-serif}
.toc ul{margin:10px 0 2px;padding-left:0;list-style:none}.toc li{margin:6px 0}.toc li.l3{margin-left:20px;font-size:.95em}.toc li.l3 a{color:var(--muted)}.toc a{color:var(--ink);text-decoration:none}.toc a:hover{color:var(--blue)}
.content{font-size:18px}.content h2{font-size:30px;margin:2.2em 0 .6em}.content h3{font-size:23px;margin:1.8em 0 .5em}.content h4{font-size:19px;margin:1.5em 0 .4em}
.content h2[id],.content h3[id]{scroll-margin-top:92px}
.content p{margin:0 0 1.15em}.content ul,.content ol{margin:0 0 1.2em;padding-left:1.4em}.content li{margin:.35em 0}
.content img{border-radius:14px;display:block;margin:1.4em auto}
.content blockquote{margin:1.5em 0;padding:.4em 1.2em;border-left:4px solid var(--green);background:var(--bg);border-radius:0 12px 12px 0;color:var(--ink)}
.content pre{background:var(--deep);color:#e8eefc;padding:16px;border-radius:12px;overflow:auto;font-size:15px}.content code{background:#EEF3F8;padding:2px 6px;border-radius:6px;font-size:.92em}.content pre code{background:none;padding:0}
.content hr{border:0;border-top:1px solid var(--line);margin:2.2em 0}
.content mark{background:#FFF1B8;padding:0 3px;border-radius:3px}
.table-scroll{overflow-x:auto;margin:1.4em 0}.content table{border-collapse:collapse;width:100%;font-size:16px}.content th,.content td{border:1px solid var(--line);padding:10px 12px;text-align:left}.content th{background:var(--bg)}
.ta-center{text-align:center}.ta-right{text-align:right}.ta-justify{text-align:justify}
.mpl-callout{border-left:4px solid var(--blue);background:#EEF3FB;padding:14px 18px;border-radius:0 12px 12px 0;margin:1.5em 0}
.faq{margin:2.4em 0;border:1px solid var(--line);border-radius:20px;padding:6px 22px 14px;background:#fff;box-shadow:0 10px 30px -22px rgba(20,43,85,.4)}
.faq h2{margin:.9em 0 .4em!important;font-size:26px!important}
.faq-item{border-top:1px solid var(--line)}.faq-item:first-of-type{border-top:0}
.faq-item summary{list-style:none;cursor:pointer;font-weight:700;color:var(--deep);padding:16px 40px 16px 0;position:relative;font-family:Manrope,sans-serif;font-size:18px}
.faq-item summary::-webkit-details-marker{display:none}
.faq-item summary:after{content:"+";position:absolute;right:2px;top:50%;transform:translateY(-50%);width:28px;height:28px;border-radius:50%;background:#E7EEF8;color:var(--navy);display:grid;place-items:center;font-size:20px;line-height:1;font-weight:600}
.faq-item[open] summary:after{content:"\\2013";background:var(--green);color:#fff}
.faq-item summary:hover{color:var(--blue)}
.faq-a{padding:0 4px 16px 0;color:var(--ink);font-size:17px}.faq-a p{margin:0 0 .8em}
.tags{display:flex;flex-wrap:wrap;gap:8px;margin:28px 0}.tags a{background:var(--bg);border:1px solid var(--line);color:var(--ink);text-decoration:none;font-size:14px;padding:5px 12px;border-radius:999px}.tags a:hover{border-color:var(--blue);color:var(--blue)}
.share{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0 28px;font-size:14px;color:var(--muted)}.share a,.share button{border:1px solid var(--line);background:#fff;color:var(--ink);padding:7px 14px;border-radius:999px;font:600 14px Inter,sans-serif;text-decoration:none;cursor:pointer}.share a:hover,.share button:hover{border-color:var(--blue);color:var(--blue)}
.author{display:flex;gap:16px;border:1px solid var(--line);border-radius:20px;padding:20px;margin:30px 0;background:var(--bg)}
.author .av{width:64px;height:64px;border-radius:50%;background:var(--navy);color:#fff;display:grid;place-items:center;font:700 24px Manrope,sans-serif;flex:none;overflow:hidden}.author .av img{width:100%;height:100%;object-fit:cover;margin:0;border-radius:0}
.author h3{margin:0 0 2px;font-size:19px}.author .role{color:var(--muted);font-size:14px;margin-bottom:6px}.author p{margin:0;font-size:15px}
.cta{background:linear-gradient(135deg,var(--navy),#1d3f7d);color:#fff;border-radius:24px;padding:32px;margin:36px 0;text-align:center}
.cta h2{color:#fff;margin:0 0 8px;font-size:27px}.cta p{margin:0 0 18px;color:#d8e2f5}.cta .row{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
.related{background:var(--bg);border-top:1px solid var(--line);padding:44px 0 36px;margin-top:40px}.related h2{margin:0 0 4px;font-size:28px}
.notfound{padding:90px 20px;text-align:center}.notfound h1{font-size:44px;margin:0 0 10px}
footer.site{background:#EEF3F8;border-top:1px solid var(--line)}
.fgrid{display:grid;grid-template-columns:1.3fr 1fr 1fr 1.2fr;gap:36px;padding:52px 0 40px}@media(max-width:820px){.fgrid{grid-template-columns:1fr 1fr}.fgrid>div:first-child{grid-column:1/-1}}
footer.site h4{font:700 12px Inter,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);margin:0 0 14px}
footer.site ul{list-style:none;margin:0;padding:0}footer.site li{margin:9px 0}footer.site a{color:var(--ink);text-decoration:none;font-size:15px}footer.site a:hover{color:var(--blue)}
footer.site p{color:var(--muted);font-size:15px;margin:12px 0 0;max-width:320px}
.soc{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.soc a{border:1px solid var(--line);background:#fff;border-radius:10px;padding:6px 11px;font-size:13px;font-weight:600}
.copy{border-top:1px solid var(--line);text-align:center;padding:18px 20px;color:var(--muted);font-size:13px}
.preview-bar{background:#FFF1B8;color:#5a4500;text-align:center;font:600 14px Inter,sans-serif;padding:8px}
@media(max-width:620px){.content{font-size:17px}.content h2{font-size:26px}.cta{padding:24px 18px}.author{flex-direction:column}}
@media print{header.top,footer.site,.share,.cta,.related{display:none}}
`;

function header(current) {
  const link = (href, label, key) => `<a href="${href}"${current === key ? ' aria-current="page"' : ""}>${label}</a>`;
  const nav = [
    link("/about", "About", "about"),
    link("/pricing", "Pricing", "pricing"),
    link("/faq", "FAQ", "faq"),
    link("/blog", "Blog", "blog"),
    link("/contact", "Contact", "contact"),
  ].join("");
  return `<header class="top"><div class="wrap"><div class="bar">
<a href="/" aria-label="My Profile Live home"><img class="logo" src="/mpl-logo.webp" alt="My Profile Live" width="150" height="40"></a>
<nav class="main" aria-label="Main">${nav}</nav>
<div class="actions"><a class="btn navy" href="/login">Log in</a><a class="btn green" href="/signup">Create an account</a></div>
<label class="burger" for="nav-toggle" aria-label="Open menu"><span></span></label>
</div></div>
<input type="checkbox" id="nav-toggle" hidden>
<div class="panel">${nav}<a class="btn navy" href="/login">Log in</a><a class="btn green" href="/signup">Create an account</a></div>
</header>`;
}

function footer() {
  return `<footer class="site"><div class="wrap"><div class="fgrid">
<div><a href="/"><img src="/mpl-logo.webp" alt="My Profile Live" width="140" height="37" style="height:37px;width:auto"></a>
<p>Right executive. Right company. Faster hiring. Contact stays private until a company unlocks it.</p>
<div class="soc">${SOCIAL.map(([n, u]) => `<a href="${u}" rel="noopener" target="_blank">${n}</a>`).join("")}</div></div>
<div><h4>Explore</h4><ul><li><a href="/about">About us</a></li><li><a href="/pricing">Pricing</a></li><li><a href="/faq">FAQ</a></li><li><a href="/blog">Blog</a></li><li><a href="/contact">Contact</a></li><li><a href="/privacy-policy">Privacy policy</a></li></ul></div>
<div><h4>Account</h4><ul><li><a href="/login">Log in</a></li><li><a href="/signup/jobseeker">Get hired</a></li><li><a href="/signup/company">Hire talent</a></li></ul></div>
<div><h4>Office</h4><p style="color:var(--deep);font-weight:700;margin-top:0">NILKANTH ENTERPRISE</p><p style="margin-top:8px"><a href="mailto:info@myprofilelive.com">info@myprofilelive.com</a></p></div>
</div></div><div class="copy">© ${new Date().getFullYear()} NILKANTH ENTERPRISE. Powered by NILKANTH ENTERPRISE.</div></footer>`;
}

export function pageShell({ origin, title, description, canonical, robots = "index, follow", ogType = "website", ogImage, jsonld = [], body, current = "blog", head = "", previewBanner = false }) {
  const image = absUrl(origin, ogImage) || `${origin}/og-image.png`;
  const t = e(title);
  const d = e(description);
  return `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t}</title>
<meta name="description" content="${d}">
${canonical ? `<link rel="canonical" href="${e(canonical)}">` : ""}
<meta name="robots" content="${e(robots)}">
<meta name="application-name" content="My Profile Live">
<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="My Profile Live">
<meta property="og:locale" content="en_IN">
<meta property="og:title" content="${t}">
<meta property="og:description" content="${d}">
${canonical ? `<meta property="og:url" content="${e(canonical)}">` : ""}
<meta property="og:image" content="${e(image)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${t}">
<meta name="twitter:description" content="${d}">
<meta name="twitter:image" content="${e(image)}">
<link rel="alternate" type="application/rss+xml" title="My Profile Live blog" href="${origin}/blog/rss.xml">
<link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Manrope:wght@700;800&display=swap">
${head}
${jsonld.map((item) => jsonLdTag(item)).join("\n")}
<style>${CSS}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${previewBanner ? '<div class="preview-bar">Preview only. This page is not published yet.</div>' : ""}
${header(current)}
<main id="main">
${body}
</main>
${footer()}
</body>
</html>`;
}

function crumbs(items) {
  return `<nav class="crumbs wrap" aria-label="Breadcrumb">${items
    .map((item, i) =>
      i === items.length - 1
        ? `<span aria-current="page" style="margin:0">${e(item.name)}</span>`
        : `<a href="${e(item.href)}">${e(item.name)}</a><span>/</span>`
    )
    .join("")}</nav>`;
}

function breadcrumbSchema(origin, items) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: absUrl(origin, item.href),
    })),
  };
}

export function postCard(post) {
  const img = post.featuredImage?.url;
  const cat = post.category;
  return `<article class="card">
<a class="thumb" href="/blog/${e(post.slug)}" tabindex="-1" aria-hidden="true">${img ? `<img src="${e(img)}" alt="${e(post.featuredImage.alt || "")}" loading="lazy" decoding="async" width="640" height="360">` : ""}</a>
<div class="body">
${cat ? `<a class="chip" href="/blog/category/${e(cat.slug)}">${e(cat.name)}</a>` : ""}
<h2><a href="/blog/${e(post.slug)}">${e(post.title)}</a></h2>
<p>${e(clamp(post.excerpt || post.seo?.description || "", 150))}</p>
<div class="meta"><span>${e(formatDate(post.publishedAt))}</span><span>${post.readingMinutes || 1} min read</span></div>
</div></article>`;
}

export function pagination(basePath, page, pages) {
  if (pages <= 1) return "";
  const href = (n) => (n === 1 ? basePath : `${basePath}/page/${n}`);
  const nums = [];
  for (let n = 1; n <= pages; n += 1) {
    if (n === 1 || n === pages || Math.abs(n - page) <= 1) nums.push(n);
    else if (nums[nums.length - 1] !== "…") nums.push("…");
  }
  const parts = nums.map((n) => {
    if (n === "…") return `<span>…</span>`;
    if (n === page) return `<span aria-current="page">${n}</span>`;
    return `<a href="${href(n)}">${n}</a>`;
  });
  return `<nav class="pager wrap" aria-label="Pagination">${page > 1 ? `<a href="${href(page - 1)}" rel="prev">‹ Prev</a>` : ""}${parts.join("")}${page < pages ? `<a href="${href(page + 1)}" rel="next">Next ›</a>` : ""}</nav>`;
}

function categoryChips(categories, activeSlug) {
  if (!categories?.length) return "";
  return `<div class="cats wrap" role="navigation" aria-label="Categories"><a href="/blog"${!activeSlug ? ' aria-current="page"' : ""}>All</a>${categories
    .map((c) => `<a href="/blog/category/${e(c.slug)}"${activeSlug === c.slug ? ' aria-current="page"' : ""}>${e(c.name)}</a>`)
    .join("")}</div>`;
}

/** The /blog home page and the category, tag and author lists. */
export function renderListing({ origin, kind, heading, intro, eyebrow, posts, page, pages, basePath, categories, activeCategory, seoTitle, seoDescription, robots }) {
  const canonical = `${origin}${page > 1 ? `${basePath}/page/${page}` : basePath}`;
  const crumbItems = [{ name: "Home", href: "/" }, { name: "Blog", href: "/blog" }];
  if (kind !== "home") crumbItems.push({ name: heading, href: basePath });
  const head = [
    page > 1 ? `<link rel="prev" href="${origin}${page - 1 === 1 ? basePath : `${basePath}/page/${page - 1}`}">` : "",
    page < pages ? `<link rel="next" href="${origin}${basePath}/page/${page + 1}">` : "",
  ].join("");
  const title = page > 1 ? `${seoTitle} (Page ${page})` : seoTitle;
  const graph = crawlerGraph(
    origin,
    {
      "@type": kind === "home" ? "Blog" : "CollectionPage",
      "@id": kind === "home" ? `${origin}/blog#blog` : `${canonical}#webpage`,
      url: canonical,
      name: heading,
      description: seoDescription,
      inLanguage: "en-IN",
      isPartOf: { "@id": `${origin}/#website` },
      publisher: { "@id": `${origin}/#organization` },
      ...(kind === "home"
        ? { blogPost: posts.slice(0, 20).map((p) => ({ "@type": "BlogPosting", headline: p.title, url: `${origin}/blog/${p.slug}`, datePublished: isoDate(p.publishedAt) })) }
        : { mainEntity: { "@type": "ItemList", itemListElement: posts.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: `${origin}/blog/${p.slug}`, name: p.title })) } }),
    },
    breadcrumbSchema(origin, crumbItems)
  );
  const body = `${crumbs(crumbItems)}
<section class="hero wrap">${eyebrow ? `<span class="eyebrow">${e(eyebrow)}</span>` : ""}<h1>${e(heading)}</h1>${intro ? `<p class="lead">${e(intro)}</p>` : ""}</section>
${categoryChips(categories, activeCategory)}
${posts.length ? `<div class="wrap"><div class="grid">${posts.map((p) => postCard(p)).join("")}</div></div>` : `<div class="empty wrap"><p>No articles here yet. Please check back soon.</p></div>`}
${pagination(basePath, page, pages)}`;
  return pageShell({ origin, title, description: seoDescription, canonical, robots, jsonld: [graph], body, head });
}

function shareLinks(url, title, preview = false) {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(title);
  return `<div class="share"><span>Share:</span>
<a href="https://wa.me/?text=${t}%20${u}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
<a href="https://www.linkedin.com/sharing/share-offsite/?url=${u}" target="_blank" rel="noopener noreferrer">LinkedIn</a>
<a href="https://x.com/intent/post?url=${u}&amp;text=${t}" target="_blank" rel="noopener noreferrer">X</a>
<a href="https://www.facebook.com/sharer/sharer.php?u=${u}" target="_blank" rel="noopener noreferrer">Facebook</a>
${preview ? "" : `<button type="button" onclick="navigator.clipboard&amp;&amp;navigator.clipboard.writeText(location.href.split('#')[0]).then(function(){this.textContent='Copied'}.bind(this))">Copy link</button>`}</div>`;
}

function authorBox(author) {
  if (!author) return "";
  const initials = author.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const img = author.image ? `<img src="${e(author.image)}" alt="${e(author.name)}" width="64" height="64" loading="lazy">` : e(initials);
  return `<aside class="author" aria-label="About the author"><div class="av">${img}</div><div><h3><a href="/blog/author/${e(author.slug)}" style="color:inherit;text-decoration:none">${e(author.name)}</a></h3>${author.jobTitle ? `<div class="role">${e(author.jobTitle)}</div>` : ""}${author.bio ? `<p>${e(author.bio)}</p>` : ""}</div></aside>`;
}

/** One article page. `rendered` comes from renderContent(). */
export function renderPost({ origin, post, rendered, related = [], preview = false }) {
  const url = `${origin}/blog/${post.slug}`;
  const seo = post.seo || {};
  const title = seo.title || `${post.title} | My Profile Live`;
  const description = seo.description || clamp(post.excerpt || "", 160) || clamp(rendered.html.replace(/<[^>]+>/g, " "), 160);
  const canonical = seo.canonical ? absUrl(origin, seo.canonical) : url;
  const image = post.featuredImage?.url ? absUrl(origin, post.featuredImage.url) : "";
  const ogImage = seo.ogImage ? absUrl(origin, seo.ogImage) : image;
  const cat = post.category;
  const author = post.author;
  const crumbItems = [{ name: "Home", href: "/" }, { name: "Blog", href: "/blog" }];
  if (cat) crumbItems.push({ name: cat.name, href: `/blog/category/${cat.slug}` });
  crumbItems.push({ name: post.title, href: `/blog/${post.slug}` });

  const graphPosts = [
    {
      "@type": post.schemaType || "BlogPosting",
      "@id": `${url}#article`,
      headline: clamp(post.title, 110),
      description,
      url,
      mainEntityOfPage: { "@type": "WebPage", "@id": canonical },
      image: image ? [image] : undefined,
      datePublished: isoDate(post.publishedAt),
      dateModified: isoDate(post.contentUpdatedAt || post.updatedAt || post.publishedAt),
      inLanguage: "en-IN",
      wordCount: post.wordCount || undefined,
      articleSection: cat?.name,
      keywords: post.tags?.length ? post.tags.join(", ") : undefined,
      author: author
        ? {
            "@type": "Person",
            name: author.name,
            url: `${origin}/blog/author/${author.slug}`,
            jobTitle: author.jobTitle || undefined,
            image: author.image ? absUrl(origin, author.image) : undefined,
            sameAs: author.sameAs?.length ? author.sameAs : undefined,
          }
        : { "@id": `${origin}/#organization` },
      publisher: { "@id": `${origin}/#organization` },
      isPartOf: { "@id": `${origin}/blog#blog` },
    },
    breadcrumbSchema(origin, crumbItems),
  ];
  if (rendered.faqs.length) {
    graphPosts.push({
      "@type": "FAQPage",
      "@id": `${url}#faq`,
      mainEntity: rendered.faqs.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
    });
  }
  const graph = crawlerGraph(origin, ...graphPosts);

  const toc =
    post.showToc !== false && rendered.toc.length >= 3
      ? `<details class="toc" open><summary>In this article</summary><ul>${rendered.toc
          .map((t) => `<li class="${t.level === 3 ? "l3" : ""}"><a href="#${e(t.id)}">${e(t.text)}</a></li>`)
          .join("")}</ul></details>`
      : "";

  const updated = post.contentUpdatedAt && post.publishedAt && new Date(post.contentUpdatedAt) - new Date(post.publishedAt) > 86400000;
  const body = `${crumbs(crumbItems)}
<article class="post">
<header class="hero">
${cat ? `<a class="eyebrow" href="/blog/category/${e(cat.slug)}">${e(cat.name)}</a>` : ""}
<h1>${e(post.title)}</h1>
${post.excerpt ? `<p class="lead">${e(post.excerpt)}</p>` : ""}
<div class="byline">${author ? `<span>By <a href="/blog/author/${e(author.slug)}" rel="author">${e(author.name)}</a></span>` : ""}<time datetime="${e(isoDate(post.publishedAt) || "")}">${e(formatDate(post.publishedAt))}</time>${updated ? `<span>Updated ${e(formatDate(post.contentUpdatedAt))}</span>` : ""}<span>${post.readingMinutes || 1} min read</span></div>
</header>
</article>
${image ? `<figure class="feature"><img src="${e(image)}" alt="${e(post.featuredImage.alt || post.title)}" fetchpriority="high" decoding="async" width="${post.featuredImage.width || 1200}" height="${post.featuredImage.height || 675}">${post.featuredImage.caption ? `<figcaption>${e(post.featuredImage.caption)}</figcaption>` : ""}</figure>` : ""}
<article class="post">
${toc}
<div class="content">${rendered.html}</div>
${post.tags?.length ? `<div class="tags" aria-label="Tags">${post.tags.map((t) => `<a href="/blog/tag/${e(slugForTag(t))}" rel="tag">#${e(t)}</a>`).join("")}</div>` : ""}
${shareLinks(url, post.title, preview)}
${post.showAuthor !== false ? authorBox(author) : ""}
<section class="cta"><h2>Ready to be found by the right company?</h2><p>Publish one verified profile, or unlock contact when you are ready to hire. No job posts, no cold calls.</p><div class="row"><a class="btn green" href="/signup/jobseeker">Get hired</a><a class="btn ghost" href="/signup/company">Hire talent</a></div></section>
</article>
${related.length ? `<section class="related"><div class="wrap"><h2>Keep reading</h2><div class="grid">${related.map((p) => postCard(p).replace(/<(\/?)h2>/g, "<$1h3>")).join("")}</div></div></section>` : ""}`;

  return pageShell({
    origin,
    title,
    description,
    canonical,
    robots: preview ? "noindex, nofollow" : robotsValue(seo),
    ogType: "article",
    ogImage,
    jsonld: [graph],
    body,
    head: [
      post.publishedAt ? `<meta property="article:published_time" content="${e(isoDate(post.publishedAt))}">` : "",
      post.contentUpdatedAt ? `<meta property="article:modified_time" content="${e(isoDate(post.contentUpdatedAt))}">` : "",
      cat ? `<meta property="article:section" content="${e(cat.name)}">` : "",
      ...(post.tags || []).map((t) => `<meta property="article:tag" content="${e(t)}">`),
      author ? `<meta name="author" content="${e(author.name)}">` : "",
    ].join("\n"),
    previewBanner: preview,
  });
}

export function renderNotFound(origin) {
  return pageShell({
    origin,
    title: "Article not found | My Profile Live",
    description: "This article does not exist or is no longer published.",
    robots: "noindex, nofollow",
    body: `<div class="notfound wrap"><h1>Article not found</h1><p>This article does not exist or is no longer published.</p><p><a class="btn navy" href="/blog">Back to the blog</a></p></div>`,
  });
}

export function renderRss({ origin, posts, settings }) {
  const items = posts
    .map((p) => {
      const url = `${origin}/blog/${p.slug}`;
      return `<item><title>${e(p.title)}</title><link>${url}</link><guid isPermaLink="true">${url}</guid><pubDate>${new Date(p.publishedAt).toUTCString()}</pubDate>${p.category ? `<category>${e(p.category.name)}</category>` : ""}<description>${e(p.excerpt || p.seo?.description || "")}</description></item>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${e(settings?.seoTitle || "My Profile Live Blog")}</title><link>${origin}/blog</link><atom:link href="${origin}/blog/rss.xml" rel="self" type="application/rss+xml"/><description>${e(settings?.seoDescription || "")}</description><language>en-in</language>${items}</channel></rss>`;
}
