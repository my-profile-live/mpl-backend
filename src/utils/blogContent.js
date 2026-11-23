import sanitizeHtml from "sanitize-html";
import * as cheerio from "cheerio";

export const RESERVED_SLUGS = new Set(["page", "category", "tag", "author", "rss.xml", "feed", "latest", "search"]);

export function slugify(value, max = 80) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const REL_TOKENS = new Set(["nofollow", "sponsored", "ugc", "noopener", "noreferrer"]);

function cleanRel(value) {
  return String(value || "")
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => REL_TOKENS.has(token))
    .join(" ");
}

const ALLOWED_TAGS = [
  "h2", "h3", "h4", "p", "br", "strong", "b", "em", "i", "u", "s", "mark", "sub", "sup", "blockquote",
  "ul", "ol", "li", "a", "img", "figure", "figcaption", "table", "thead", "tbody", "tfoot", "tr", "th", "td",
  "hr", "pre", "code", "div", "section", "span",
];

/** Cleans editor HTML: only safe tags and attributes, safe link schemes, safe image sources. */
export function sanitizeContent(html) {
  return sanitizeHtml(String(html || ""), {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ["href", "target", "rel", "title"],
      img: ["src", "alt", "title", "width", "height"],
      th: ["colspan", "rowspan"],
      td: ["colspan", "rowspan"],
      "*": ["class", "data-title"],
      p: ["style", "class"],
      h2: ["style", "class"],
      h3: ["style", "class"],
      h4: ["style", "class"],
    },
    allowedStyles: {
      "*": { "text-align": [/^(left|center|right|justify)$/] },
    },
    allowedClasses: {
      "*": [/^ta-(left|center|right|justify)$/, "mpl-faq", "mpl-faq-item", "mpl-callout", "mpl-callout-tip", "mpl-callout-warn", "mpl-cta", /^language-[a-z0-9+#-]+$/],
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["http", "https"] },
    allowProtocolRelative: false,
    transformTags: {
      a(tagName, attribs) {
        const next = { ...attribs };
        const rel = cleanRel(next.rel);
        if (rel) next.rel = rel;
        else delete next.rel;
        if (next.target && next.target !== "_blank") delete next.target;
        return { tagName, attribs: next };
      },
    },
    exclusiveFilter(frame) {
      /* Drop images without a source and empty paragraphs the editor leaves behind. */
      return frame.tag === "img" && !frame.attribs.src;
    },
  });
}

export function plainText(html) {
  const $ = cheerio.load(`<div id="r">${String(html || "")}</div>`);
  $("script,style").remove();
  $("br").replaceWith(" ");
  $("p,li,h2,h3,h4,tr,div,section,blockquote").each((_, el) => {
    $(el).append(" ");
  });
  return $("#r").text().replace(/\s+/g, " ").trim();
}

export function wordCount(html) {
  const text = plainText(html);
  return text ? text.split(/\s+/).length : 0;
}

export function readingMinutes(words) {
  return Math.max(1, Math.ceil(words / 200));
}

export function clamp(text, max) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 40 ? cut.slice(0, space) : cut).trim()}…`;
}

/** Reads FAQ blocks from the editor HTML: [{ question, answer }] in page order. */
export function extractFaqs(html) {
  const $ = cheerio.load(`<div id="r">${String(html || "")}</div>`);
  const out = [];
  $("#r .mpl-faq .mpl-faq-item").each((_, item) => {
    const question = $(item).children("h3").first().text().replace(/\s+/g, " ").trim();
    const answerNode = $(item).children("div").first();
    const answer = (answerNode.length ? answerNode.text() : $(item).children("p").text()).replace(/\s+/g, " ").trim();
    if (question && answer) out.push({ question, answer });
  });
  return out;
}

function isExternal(href, siteHost) {
  try {
    if (!/^https?:\/\//i.test(href)) return false;
    const host = new URL(href).hostname.replace(/^www\./, "");
    return host !== siteHost;
  } catch {
    return false;
  }
}

/**
 * Turns stored HTML into page-ready HTML.
 * - h2/h3 get ids and feed the table of contents
 * - FAQ blocks become an accordion
 * - external links get safe rel values, images load lazily
 * Returns { html, toc, faqs, internalLinks, externalLinks }.
 */
export function renderContent(html, { siteHost = "myprofilelive.com" } = {}) {
  const $ = cheerio.load(`<div id="r">${String(html || "")}</div>`);
  const root = $("#r");
  const toc = [];
  const used = new Set();
  const faqs = [];
  let internalLinks = 0;
  let externalLinks = 0;

  /* FAQ widgets first, so their questions don't end up in the table of contents. */
  root.find(".mpl-faq").each((_, block) => {
    const heading = String($(block).attr("data-title") || "Frequently asked questions").trim();
    const items = [];
    $(block).find(".mpl-faq-item").each((__, item) => {
      const question = $(item).children("h3").first().text().replace(/\s+/g, " ").trim();
      const answerNode = $(item).children("div").first();
      const answerHtml = (answerNode.length ? answerNode.html() : $(item).children("p").toString()) || "";
      if (question && plainText(answerHtml)) items.push({ question, answerHtml });
    });
    if (!items.length) {
      $(block).remove();
      return;
    }
    items.forEach((it) => faqs.push({ question: it.question, answer: plainText(it.answerHtml) }));
    const headingId = uniqueId(slugify(heading) || "faq", used);
    const rows = items
      .map((it) => `<details class="faq-item"><summary>${escapeHtml(it.question)}</summary><div class="faq-a">${it.answerHtml}</div></details>`)
      .join("");
    $(block).replaceWith(`<section class="faq" aria-label="${escapeHtml(heading)}"><h2 id="${headingId}">${escapeHtml(heading)}</h2>${rows}</section>`);
  });

  root.find("h2, h3").each((_, el) => {
    if ($(el).closest(".faq").length) return;
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (!text) return;
    const id = uniqueId(slugify(text) || "section", used);
    $(el).attr("id", id);
  });

  /* Table of contents in page order, including the FAQ heading. */
  root.find("h2[id], h3[id]").each((_, el) => {
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (text) toc.push({ id: $(el).attr("id"), text, level: el.tagName === "h2" ? 2 : 3 });
  });

  root.find("a[href]").each((_, a) => {
    const href = String($(a).attr("href") || "");
    const external = isExternal(href, siteHost);
    if (external) externalLinks += 1;
    else if (href && !/^(mailto|tel):/i.test(href) && !href.startsWith("#")) internalLinks += 1;
    const tokens = new Set(String($(a).attr("rel") || "").split(/\s+/).filter(Boolean));
    if ($(a).attr("target") === "_blank") {
      tokens.add("noopener");
      tokens.add("noreferrer");
    }
    if (tokens.size) $(a).attr("rel", [...tokens].join(" "));
  });

  root.find("img").each((_, img) => {
    $(img).attr("loading", "lazy").attr("decoding", "async");
    if (!$(img).attr("alt")) $(img).attr("alt", "");
  });

  root.find("table").each((_, table) => {
    $(table).wrap('<div class="table-scroll"></div>');
  });

  return { html: root.html() || "", toc, faqs, internalLinks, externalLinks };
}

function uniqueId(base, used) {
  let id = base;
  let n = 2;
  while (used.has(id)) {
    id = `${base}-${n}`;
    n += 1;
  }
  used.add(id);
  return id;
}

/** HTML to Markdown-ish text for llms-full.txt. */
export function toMarkdown(html) {
  const $ = cheerio.load(`<div id="r">${String(html || "")}</div>`);
  const root = $("#r");
  root.find(".mpl-faq .mpl-faq-item").each((_, item) => {
    const q = $(item).children("h3").first().text().trim();
    const a = $(item).children("div").first().text().replace(/\s+/g, " ").trim();
    $(item).replaceWith(`<p>**Q: ${q}**<br>A: ${a}</p>`);
  });
  root.find("h2").each((_, el) => { $(el).replaceWith(`\n\n## ${$(el).text().trim()}\n\n`); });
  root.find("h3").each((_, el) => { $(el).replaceWith(`\n\n### ${$(el).text().trim()}\n\n`); });
  root.find("h4").each((_, el) => { $(el).replaceWith(`\n\n#### ${$(el).text().trim()}\n\n`); });
  root.find("li").each((_, el) => { $(el).replaceWith(`\n- ${$(el).text().trim()}`); });
  root.find("a[href]").each((_, el) => { $(el).replaceWith(`[${$(el).text().trim()}](${$(el).attr("href")})`); });
  root.find("img").each((_, el) => { $(el).replaceWith(`![${$(el).attr("alt") || ""}](${$(el).attr("src") || ""})`); });
  root.find("br").replaceWith("\n");
  root.find("p,blockquote,tr,div").each((_, el) => { $(el).append("\n\n"); });
  return root.text().replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
