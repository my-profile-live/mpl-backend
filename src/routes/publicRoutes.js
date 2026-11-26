import express, { Router } from "express";
import rateLimit from "express-rate-limit";
import * as candidates from "../controllers/candidateController.js";
import * as seo from "../controllers/seoController.js";
import { submitEnquiry } from "../controllers/contactController.js";
import * as blog from "../controllers/blogController.js";
import { publicPlans } from "../controllers/planController.js";
import { publicConfig } from "../controllers/control/settingsController.js";
import { getSetting } from "../services/settings.js";
import { robotsTxt } from "../controllers/control/opsController.js";
import { cspReport } from "../controllers/cspReportController.js";
import { moduleOn } from "../services/modules.js";

const router = Router();

const CRAWLER_AGENTS = /googlebot|google-inspectiontool|adsbot-google|storebot-google|bingbot|duckduckbot|gptbot|chatgpt-user|oai-searchbot|claudebot|anthropic-ai|perplexitybot|perplexity-user|google-extended|applebot|amazonbot|bytespider|ccbot|meta-externalagent|facebookexternalhit|facebot|twitterbot|linkedinbot|slackbot|whatsapp|telegrambot|discordbot/i;

const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many messages. Please wait a few minutes, or call the office." },
});

const publicProfileLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => CRAWLER_AGENTS.test(req.get("user-agent") || ""),
  message: { success: false, message: "Too many profile requests. Please wait a moment." },
});

const cspReportLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: false,
  legacyHeaders: false,
  handler: (req, res) => res.status(204).end(),
});

/* Browsers report blocked content here (Content-Security-Policy report-uri / report-to). */
const cspJson = express.json({ type: ["application/csp-report", "application/reports+json", "application/json"], limit: "32kb" });
router.post(
  "/csp-report",
  cspReportLimiter,
  /* A malformed report is dropped quietly instead of being logged as a server error. */
  (req, res, next) => cspJson(req, res, (err) => (err ? res.status(204).end() : next())),
  cspReport
);

/* Live plans and site settings for the website. No auth, no secrets. */
router.get("/plans", publicPlans);
router.get("/site-config", publicConfig);
router.get("/robots.txt", robotsTxt);

/* No auth. Contact details are stripped in the controller. */
router.get("/llms.txt", seo.llmsTxt);
router.get("/llms-full.txt", seo.llmsFullTxt);

/* While the blog is set to "coming soon" in the control center, visitors get a short notice and search engines are told to come back. */
function blogGate(req, res, next) {
  /* Blog switched off in the console (Modules): it is not there at all, and search engines drop it. */
  if (!moduleOn("blog")) {
    if (req.baseUrl.endsWith("/blog-latest")) return res.json({ success: true, statusCode: 200, data: { posts: [] } });
    return res.status(404).set({ "X-Robots-Tag": "noindex", "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
      .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Page not found</title><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f8fafc;color:#0f172a;text-align:center}main{max-width:460px;padding:24px}a{color:#1e3b8c;font-weight:700}</style></head><body><main><h1>Page not found</h1><p>The blog is not available.</p><p><a href="/">Back to the home page</a></p></main></body></html>`);
  }
  const soon = getSetting("comingSoon").pages?.["/blog"];
  if (soon?.enabled !== true) return next();
  if (req.baseUrl.endsWith("/blog-latest")) return res.json({ success: true, statusCode: 200, data: { posts: [] } });
  const message = String(soon.message || "Our blog is coming soon.").replace(/[<>&"]/g, "");
  res.status(503).set({ "Retry-After": "86400", "X-Robots-Tag": "noindex", "Content-Type": "text/html; charset=utf-8" })
    .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Blog coming soon</title><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f8fafc;color:#0f172a;text-align:center}main{max-width:460px;padding:24px}a{color:#1e3b8c;font-weight:700}</style></head><body><main><h1>Coming soon</h1><p>${message}</p><p><a href="/">Back to the home page</a></p></main></body></html>`);
}
router.use(["/blog", "/blog-latest"], blogGate);

/* Blog. nginx maps /blog/... on the site to /api/public/blog/... here. */
router.get("/blog-latest", blog.latestJson);
router.get("/blog", blog.blogHome);
router.get("/blog/rss.xml", blog.rssFeed);
router.get("/blog/page/:page", blog.blogHome);
router.get("/blog/category/:slug", blog.categoryPage);
router.get("/blog/category/:slug/page/:page", blog.categoryPage);
router.get("/blog/tag/:slug", blog.tagPage);
router.get("/blog/tag/:slug/page/:page", blog.tagPage);
router.get("/blog/author/:slug", blog.authorPage);
router.get("/blog/author/:slug/page/:page", blog.authorPage);
router.get("/blog/:slug", blog.postPage);
router.get("/home", seo.homePage);
router.get("/about", seo.aboutPage);
router.get("/contact", seo.contactPage);
router.post("/contact", contactLimiter, submitEnquiry);
router.get("/faq", seo.faqPage);
router.get("/pricing", seo.pricingPage);
router.get("/sitemap.xml", seo.sitemapIndex);
router.get("/sitemap/:page", seo.sitemapPage);
router.get("/profile/:slug/share.jpg", seo.profileCardImage);
router.get("/profile/:slug", publicProfileLimiter, candidates.getPublicProfile);
router.get(["/social", "/social/"], seo.socialCard);
router.get("/social/:slug", seo.socialCard);

export default router;