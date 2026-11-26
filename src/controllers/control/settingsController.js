import sanitizeHtml from "sanitize-html";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import EmailLog from "../../models/EmailLog.js";
import { audit } from "../../services/audit.js";
import { getSetting, saveSetting, hasSecret } from "../../services/settings.js";
import { sendTestViaSmtp, verifySmtp } from "../../services/mailer.js";
import { sendEmail, sendEmailOtp, sendPasswordResetEmail, sendWelcomeEmail, sendPasswordResetLink, TEMPLATE_KEYS } from "../../config/brevo.js";
import { cashfreeConfig, paymentMode } from "../../config/cashfree.js";
import LoginHistory from "../../models/LoginHistory.js";
import AdminUser from "../../models/AdminUser.js";
import { COMING_SOON_PAGES, DEFAULT_ROBOTS, FEATURES, MODULES, SEO_PAGES, featureKeys, moduleKeys } from "../../services/siteCatalog.js";
import { siteOrigin } from "../seoController.js";

const str = (v, max) => String(v ?? "").trim().slice(0, max);
const bool = (v) => v === true || v === "true";

const isUrl = (v) => /^https:\/\/[^\s]+$/i.test(v);
const isAssetPath = (v) => /^\/uploads\/[A-Za-z0-9_-]{8,40}\.(webp|png|jpe?g|svg|ico)$/i.test(v);
function cleanUrl(value, label, { allowPath = false } = {}) {
  const v = str(value, 300);
  if (!v) return "";
  if (isUrl(v) || (allowPath && (isAssetPath(v) || /^\/[A-Za-z0-9\-_./?=&#]*$/.test(v)))) return v;
  throw new ApiError(400, `${label} must start with https:// ${allowPath ? "or be a path on this site" : ""}`.trim());
}
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

/** Everything the settings screens need. Secrets are never included, only whether they are set. */
function snapshot() {
  const email = getSetting("email");
  return {
    site: getSetting("site"),
    registration: getSetting("registration"),
    maintenance: getSetting("maintenance"),
    announcement: getSetting("announcement"),
    seo: getSetting("seo"),
    comingSoon: getSetting("comingSoon"),
    modules: getSetting("modules"),
    redirects: getSetting("redirects"),
    sitemap: getSetting("sitemap"),
    robots: { custom: getSetting("robots").custom || "", defaultText: DEFAULT_ROBOTS.replaceAll("{ORIGIN}", siteOrigin()) },
    catalog: { seoPages: SEO_PAGES, comingSoonPages: SEO_PAGES.filter((p) => COMING_SOON_PAGES.includes(p.path)), features: FEATURES, modules: MODULES },
    email: {
      provider: email.provider,
      smtp: { ...email.smtp, passwordSet: hasSecret("email", "smtpPass") },
      brevo: { ...email.brevo, apiKeySet: hasSecret("email", "brevoApiKey"), envKeySet: Boolean(process.env.BREVO_API_KEY), envSenderSet: Boolean(process.env.BREVO_SENDER_EMAIL) },
      templates: email.templates || {},
    },
  };
}

/** GET /api/control/settings */
export async function getAll(req, res) {
  res.json(new ApiResponse(200, snapshot()));
}

/** PUT /api/control/settings/:section for site, registration, maintenance and announcement. */
export async function saveSection(req, res) {
  const section = req.params.section;
  const body = req.body || {};
  let value;
  if (section === "site") {
    const social = body.social || {};
    value = {
      siteName: str(body.siteName, 60) || "My Profile Live",
      tagline: str(body.tagline, 140),
      logoUrl: cleanUrl(body.logoUrl, "Logo", { allowPath: true }),
      faviconUrl: cleanUrl(body.faviconUrl, "Favicon", { allowPath: true }),
      contactEmail: str(body.contactEmail, 120),
      contactPhone: str(body.contactPhone, 30),
      social: Object.fromEntries(["x", "instagram", "facebook", "youtube", "linkedin"].map((k) => [k, cleanUrl(social[k], `The ${k} link`)])),
    };
    if (value.contactEmail && !isEmail(value.contactEmail)) throw new ApiError(400, "Enter a valid contact email.");
  } else if (section === "registration") {
    value = { jobseekersOpen: bool(body.jobseekersOpen), companiesOpen: bool(body.companiesOpen), message: str(body.message, 200) || "Sign-ups are paused for now. Please try again soon." };
  } else if (section === "maintenance") {
    const eta = str(body.eta, 40);
    if (eta && Number.isNaN(new Date(eta).getTime())) throw new ApiError(400, "The expected return time is not a valid date.");
    value = { enabled: bool(body.enabled), message: str(body.message, 300) || "We are making improvements and will be back shortly.", eta: eta ? new Date(eta).toISOString() : "" };
  } else if (section === "seo") {
    const known = new Set(SEO_PAGES.map((p) => p.path));
    const pages = {};
    for (const [path, raw] of Object.entries(body.pages || {})) {
      if (!known.has(path)) throw new ApiError(400, `${path} is not a page that can be managed.`);
      const row = raw || {};
      const robots = row.robots === "noindex" ? "noindex" : "";
      const entry = {
        title: str(row.title, 90),
        description: str(row.description, 320),
        robots,
        canonical: cleanUrl(row.canonical, "The canonical address"),
        ogImage: cleanUrl(row.ogImage, "The share image", { allowPath: true }),
        sitemap: row.sitemap === false || row.sitemap === "false" ? false : true,
      };
      /* Keep the saved settings small: a page with nothing set is simply not stored. */
      if (entry.title || entry.description || entry.robots || entry.canonical || entry.ogImage || entry.sitemap === false) pages[path] = entry;
    }
    const verify = (v, label) => {
      const t = str(v, 120);
      if (t && !/^[A-Za-z0-9_\-]{10,120}$/.test(t)) throw new ApiError(400, `${label} should be just the code from the search engine, not a tag.`);
      return t;
    };
    value = { titleSuffix: str(body.titleSuffix, 60), defaultOgImage: cleanUrl(body.defaultOgImage, "The default share image", { allowPath: true }), googleVerification: verify(body.googleVerification, "The Google code"), bingVerification: verify(body.bingVerification, "The Bing code"), pages };
  } else if (section === "redirects") {
    const seen = new Set();
    const rules = [];
    for (const raw of Array.isArray(body.rules) ? body.rules.slice(0, 300) : []) {
      const from = str(raw?.from, 200).replace(/\/+$/, "") || "/";
      const to = str(raw?.to, 300);
      if (!/^\/[A-Za-z0-9\-_./~%]*$/.test(from)) throw new ApiError(400, `"${from}" must be a path on this site that starts with /.`);
      if (!(/^\/[A-Za-z0-9\-_./~%?=&#]*$/.test(to) || /^https:\/\/[^\s]+$/i.test(to))) throw new ApiError(400, `The destination for ${from} must be a path starting with / or an https:// address.`);
      if (from === to || (to.startsWith("/") && to.replace(/\/+$/, "") === from)) throw new ApiError(400, `${from} would redirect to itself.`);
      if (from.startsWith("/opbro-me") || from.startsWith("/api")) throw new ApiError(400, `${from} cannot be redirected.`);
      if (seen.has(from)) throw new ApiError(400, `${from} appears twice.`);
      seen.add(from);
      rules.push({ from, to, code: raw?.code === 302 || raw?.code === "302" ? 302 : 301, active: raw?.active !== false, note: str(raw?.note, 120) });
    }
    /* A chain such as /a to /b to /a never ends in the browser. */
    const map = new Map(rules.filter((r) => r.active).map((r) => [r.from, r.to]));
    for (const r of rules) {
      let hops = 0;
      let cur = r.to;
      while (map.has(cur) && hops < 10) { cur = map.get(cur); hops += 1; }
      if (hops >= 10 || (cur === r.from && hops > 0)) throw new ApiError(400, `${r.from} is part of a redirect loop.`);
    }
    value = { rules };
  } else if (section === "sitemap") {
    const extra = [];
    const seen = new Set();
    for (const raw of Array.isArray(body.extra) ? body.extra.slice(0, 200) : []) {
      const path = str(raw?.path, 200);
      if (!/^\/[A-Za-z0-9\-_./~%]*$/.test(path)) throw new ApiError(400, `"${path}" must be a path on this site that starts with /.`);
      if (seen.has(path)) throw new ApiError(400, `${path} is listed twice.`);
      seen.add(path);
      const priority = Number(raw?.priority);
      extra.push({ path, priority: Number.isFinite(priority) ? Math.min(1, Math.max(0, Math.round(priority * 10) / 10)) : 0.5 });
    }
    value = { extra, includeProfiles: body.includeProfiles !== false && body.includeProfiles !== "false", includeBlog: body.includeBlog !== false && body.includeBlog !== "false" };
  } else if (section === "robots") {
    const text = String(body.custom || "").replace(/\r\n/g, "\n").trim();
    if (text.length > 8000) throw new ApiError(400, "robots.txt is too long (8000 characters at most).");
    if (/[<>]/.test(text)) throw new ApiError(400, "robots.txt is plain text and cannot contain < or >.");
    if (text) {
      for (const line of text.split("\n")) {
        const t = line.trim();
        if (!t || t.startsWith("#")) continue;
        if (!/^(user-agent|allow|disallow|sitemap|crawl-delay|host)\s*:/i.test(t)) throw new ApiError(400, `This line is not valid in robots.txt: "${t.slice(0, 60)}".`);
        if (/^sitemap\s*:/i.test(t) && !/^sitemap\s*:\s*https?:\/\//i.test(t)) throw new ApiError(400, "A Sitemap line needs a full https:// address.");
      }
      if (/^disallow\s*:\s*\/\s*$/im.test(text) && body.confirmBlockAll !== true) {
        throw new ApiError(400, "This file contains Disallow: / which blocks the whole site from search engines. Confirm that you really want that.", { code: "BLOCK_ALL" });
      }
    }
    value = { custom: text };
  } else if (section === "comingSoon") {
    const pageSet = new Set(COMING_SOON_PAGES);
    const pages = {};
    for (const [path, raw] of Object.entries(body.pages || {})) {
      if (!pageSet.has(path)) throw new ApiError(400, `${path} cannot be set to coming soon.`);
      if (raw?.enabled) pages[path] = { enabled: true, message: str(raw.message, 200) };
    }
    const features = {};
    for (const [key, raw] of Object.entries(body.features || {})) {
      if (!featureKeys.includes(key)) throw new ApiError(400, `${key} is not a switchable feature.`);
      if (raw?.enabled) features[key] = { enabled: true, message: str(raw.message, 200) };
    }
    value = { pages, features };
  } else if (section === "modules") {
    value = {};
    for (const key of moduleKeys) value[key] = body[key] !== false && body[key] !== "false";
    for (const key of Object.keys(body)) if (!moduleKeys.includes(key)) throw new ApiError(400, `${key} is not a module that can be switched.`);
  } else if (section === "announcement") {
    if (!["info", "warning", "success"].includes(body.tone || "info")) throw new ApiError(400, "Choose info, warning or success.");
    value = { enabled: bool(body.enabled), tone: body.tone || "info", text: str(body.text, 240), link: cleanUrl(body.link, "The link", { allowPath: true }) };
    if (value.enabled && !value.text) throw new ApiError(400, "Write the message to show.");
  } else {
    throw new ApiError(404, "Unknown settings section.");
  }
  const before = getSetting(section);
  await saveSetting(section, value, { adminId: req.admin._id });
  await audit(req, { action: `settings.${section}`, entity: "settings", entityId: section, summary: `Changed ${section} settings`, meta: { before, after: value } });
  res.json(new ApiResponse(200, snapshot()[section], "Saved."));
}

/** PUT /api/control/settings/email  { provider, smtp: {...}, smtpPass?, brevo: {...}, brevoApiKey? } */
export async function saveEmail(req, res) {
  const body = req.body || {};
  const provider = body.provider === "smtp" ? "smtp" : "brevo";
  const smtp = body.smtp || {};
  const port = Number(smtp.port);
  const next = {
    ...getSetting("email"),
    provider,
    smtp: {
      host: str(smtp.host, 200).toLowerCase(),
      port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 587,
      secure: bool(smtp.secure),
      user: str(smtp.user, 200),
      fromEmail: str(smtp.fromEmail, 200),
      fromName: str(smtp.fromName, 100),
    },
    brevo: { senderEmail: str(body.brevo?.senderEmail, 200), senderName: str(body.brevo?.senderName, 100) },
  };
  if (/[\s/]/.test(next.smtp.host)) throw new ApiError(400, "The SMTP host should be a name such as smtp.example.com.");
  if (next.smtp.fromEmail && !isEmail(next.smtp.fromEmail)) throw new ApiError(400, "Enter a valid sender email.");
  if (next.brevo.senderEmail && !isEmail(next.brevo.senderEmail)) throw new ApiError(400, "Enter a valid Brevo sender email.");
  if (provider === "smtp" && (!next.smtp.host || !(next.smtp.fromEmail || next.smtp.user))) throw new ApiError(400, "Fill in the SMTP host and a sender email before switching to SMTP.");
  const secrets = {};
  if (body.smtpPass !== undefined && body.smtpPass !== "") secrets.smtpPass = String(body.smtpPass).slice(0, 300);
  if (body.clearSmtpPass) secrets.smtpPass = null;
  if (body.brevoApiKey !== undefined && body.brevoApiKey !== "") secrets.brevoApiKey = String(body.brevoApiKey).slice(0, 300);
  if (body.clearBrevoApiKey) secrets.brevoApiKey = null;
  await saveSetting("email", { provider: next.provider, smtp: next.smtp, brevo: next.brevo, templates: getSetting("email").templates || {} }, { secrets, adminId: req.admin._id });
  await audit(req, { action: "settings.email", entity: "settings", entityId: "email", summary: `Saved email settings (${provider})`, meta: { provider, smtp: next.smtp, passwordChanged: "smtpPass" in secrets, apiKeyChanged: "brevoApiKey" in secrets } });
  res.json(new ApiResponse(200, snapshot().email, "Email settings saved."));
}

/** POST /api/control/email/verify { smtp?: {...}, smtpPass? } checks the connection without sending anything. */
export async function verifyConnection(req, res) {
  const draft = req.body?.smtp ? { host: str(req.body.smtp.host, 200), port: Number(req.body.smtp.port) || 587, secure: bool(req.body.smtp.secure), user: str(req.body.smtp.user, 200), pass: req.body.smtpPass } : null;
  try {
    const result = await verifySmtp(draft);
    await audit(req, { action: "email.verify", entity: "email", summary: "SMTP connection check passed" });
    res.json(new ApiResponse(200, result, `Connected in ${result.ms} ms.`));
  } catch (err) {
    await audit(req, { action: "email.verify", entity: "email", summary: `SMTP connection check failed: ${err.message}`, status: "failure" });
    throw new ApiError(400, `Could not connect: ${String(err.message || err).slice(0, 200)}`);
  }
}

/** POST /api/control/email/test { to } sends one message through whichever provider is switched on. */
export async function sendTest(req, res) {
  const to = str(req.body?.to, 200);
  if (!isEmail(to)) throw new ApiError(400, "Enter the email address to send the test to.");
  try {
    await sendEmail({ to, kind: "test", subject: "Test email from the My Profile Live control center", html: "<p>This is a test message. If you can read it, email sending works.</p>", text: "This is a test message. If you can read it, email sending works." });
  } catch (err) {
    await audit(req, { action: "email.test", entity: "email", summary: `Test email to ${to} failed`, status: "failure", meta: { error: err.message } });
    throw new ApiError(502, `The email could not be sent: ${String(err.message || err).slice(0, 200)}`);
  }
  await audit(req, { action: "email.test", entity: "email", summary: `Sent a test email to ${to}` });
  res.json(new ApiResponse(200, null, `Test email sent to ${to}.`));
}

/** GET /api/control/email/logs?status=&page= */
export async function emailLogs(req, res) {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = 25;
  const filter = ["sent", "failed"].includes(req.query.status) ? { status: req.query.status } : {};
  const [total, rows, sent, failed] = await Promise.all([
    EmailLog.countDocuments(filter),
    EmailLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    EmailLog.countDocuments({ status: "sent", createdAt: { $gte: new Date(Date.now() - 7 * 86400000) } }),
    EmailLog.countDocuments({ status: "failed", createdAt: { $gte: new Date(Date.now() - 7 * 86400000) } }),
  ]);
  res.json(new ApiResponse(200, { results: rows.map((r) => ({ id: String(r._id), to: r.to, subject: r.subject, provider: r.provider, status: r.status, error: r.error, durationMs: r.durationMs, kind: r.kind, createdAt: r.createdAt })), total, page, pages: Math.max(1, Math.ceil(total / limit)), week: { sent, failed } }));
}

/** GET /api/control/email/templates */
export async function listTemplates(req, res) {
  const saved = getSetting("email").templates || {};
  res.json(new ApiResponse(200, { results: Object.entries(TEMPLATE_KEYS).map(([key, meta]) => ({ key, label: meta.label, vars: meta.vars, enabled: saved[key]?.enabled !== false && Boolean(saved[key]?.subject || saved[key]?.body), subject: saved[key]?.subject || "", body: saved[key]?.body || "", custom: Boolean(saved[key]?.subject || saved[key]?.body) })) }));
}

const CLEAN_HTML = {
  allowedTags: ["p", "br", "strong", "b", "em", "i", "u", "a", "ul", "ol", "li", "h2", "h3", "span", "div", "hr"],
  allowedAttributes: { a: ["href", "style"], p: ["style"], span: ["style"], div: ["style"], h2: ["style"], h3: ["style"] },
  allowedSchemes: ["https", "mailto"],
  allowedSchemesByTag: { a: ["https", "mailto", "http"] },
};

/** PUT /api/control/email/templates/:key { enabled, subject, body } an empty subject and body goes back to the built-in text. */
export async function saveTemplate(req, res) {
  const key = req.params.key;
  if (!TEMPLATE_KEYS[key]) throw new ApiError(404, "Unknown template.");
  const subject = str(req.body?.subject, 150).replace(/[\r\n]+/g, " ");
  const body = sanitizeHtml(String(req.body?.body || "").slice(0, 8000), CLEAN_HTML);
  const email = getSetting("email");
  const templates = { ...(email.templates || {}) };
  if (!subject && !body) delete templates[key];
  else templates[key] = { enabled: req.body?.enabled !== false, subject, body };
  await saveSetting("email", { provider: email.provider, smtp: email.smtp, brevo: email.brevo, templates }, { adminId: req.admin._id });
  await audit(req, { action: "email.template", entity: "email", entityId: key, summary: `${templates[key] ? "Saved" : "Reset"} the ${TEMPLATE_KEYS[key].label} template` });
  res.json(new ApiResponse(200, null, templates[key] ? "Template saved." : "Back to the built-in text."));
}

/** POST /api/control/email/templates/:key/test { to } sends the template with sample values. */
export async function testTemplate(req, res) {
  const to = str(req.body?.to, 200);
  if (!isEmail(to)) throw new ApiError(400, "Enter the email address to send the test to.");
  const senders = {
    emailOtp: () => sendEmailOtp(to, "123456"),
    passwordResetOtp: () => sendPasswordResetEmail(to, "123456"),
    welcome: () => sendWelcomeEmail(to, "Alex"),
    passwordResetLink: () => sendPasswordResetLink(to, "Alex", "https://example.com/reset-password?token=sample"),
  };
  if (!senders[req.params.key]) throw new ApiError(404, "Unknown template.");
  try {
    await senders[req.params.key]();
  } catch (err) {
    throw new ApiError(502, `The email could not be sent: ${String(err.message || err).slice(0, 200)}`);
  }
  await audit(req, { action: "email.template_test", entity: "email", entityId: req.params.key, summary: `Sent a sample ${req.params.key} email to ${to}` });
  res.json(new ApiResponse(200, null, `Sample email sent to ${to}.`));
}

/** GET /api/control/integrations: status only. Keys live in the server environment and are never shown. */
export async function integrations(req, res) {
  const cf = cashfreeConfig();
  const email = getSetting("email");
  res.json(new ApiResponse(200, {
    payments: { name: "Cashfree", mode: paymentMode(), environment: cf.environment, configured: cf.enabled, note: "Payment keys are set in the server environment file for safety, not in this screen." },
    email: { name: email.provider === "smtp" ? "SMTP" : "Brevo", provider: email.provider, configured: email.provider === "smtp" ? Boolean(email.smtp?.host) : Boolean(hasSecret("email", "brevoApiKey") || process.env.BREVO_API_KEY) },
    sms: { name: "MSG91", configured: Boolean(process.env.MSG91_AUTH_KEY), note: "SMS keys are set in the server environment file." },
    environment: { nodeEnv: process.env.NODE_ENV || "development", clientUrlSet: Boolean(process.env.CLIENT_URL), encryptionKeySeparate: Boolean(process.env.SETTINGS_ENCRYPTION_KEY) },
  }));
}

/** Public, no secrets: what the website needs to show a banner, a maintenance page and the site details. */
export function publicConfig(req, res) {
  const site = getSetting("site");
  const maintenance = getSetting("maintenance");
  const announcement = getSetting("announcement");
  const registration = getSetting("registration");
  res.json(new ApiResponse(200, {
    site: { siteName: site.siteName, tagline: site.tagline, logoUrl: site.logoUrl, faviconUrl: site.faviconUrl, contactEmail: site.contactEmail, contactPhone: site.contactPhone, social: site.social },
    maintenance: { enabled: Boolean(maintenance.enabled), message: maintenance.message, eta: maintenance.eta || "" },
    seo: { titleSuffix: getSetting("seo").titleSuffix, defaultOgImage: getSetting("seo").defaultOgImage, googleVerification: getSetting("seo").googleVerification, bingVerification: getSetting("seo").bingVerification, pages: getSetting("seo").pages || {} },
    comingSoon: { pages: getSetting("comingSoon").pages || {}, features: getSetting("comingSoon").features || {} },
    /* Modules switched off in the console: the app hides their menus, pages and admin tabs. */
    modules: Object.fromEntries(moduleKeys.map((key) => [key, getSetting("modules")?.[key] !== false])),
    redirects: (getSetting("redirects").rules || []).filter((r) => r.active !== false).map((r) => ({ from: r.from, to: r.to, code: r.code })),
    cacheVersion: Number(getSetting("system").cacheVersion) || 1,
    announcement: announcement.enabled && announcement.text ? { tone: announcement.tone, text: announcement.text, link: announcement.link } : null,
    registration: { jobseekersOpen: registration.jobseekersOpen !== false, companiesOpen: registration.companiesOpen !== false, message: registration.message },
  }));
}

/** Blocks the public API while maintenance mode is on. The control center, health check and site-config stay available. */
export function maintenanceGate(req, res, next) {
  if (!getSetting("maintenance").enabled) return next();
  const path = req.path;
  const allowed = path.startsWith("/api/control") || path === "/api/health" || path === "/api/public/site-config" || path.startsWith("/uploads");
  if (allowed) return next();
  res.status(503).json({ success: false, statusCode: 503, maintenance: true, message: getSetting("maintenance").message });
}

/** GET /api/control/admins/activity: last sign-in and 30-day sign-in count for each administrator. */
export async function adminActivity(req, res) {
  const since = new Date(Date.now() - 30 * 86400000);
  const ids = (await AdminUser.find({ role: { $in: ["admin", "blog"] } }).select("_id").lean()).map((a) => a._id);
  const rows = await LoginHistory.aggregate([
    { $match: { user: { $in: ids }, userType: { $in: ["admin", "blog"] } } },
    { $group: { _id: "$user", last: { $max: "$createdAt" }, recent: { $sum: { $cond: [{ $gte: ["$createdAt", since] }, 1, 0] } } } },
  ]);
  res.json(new ApiResponse(200, { activity: Object.fromEntries(rows.map((r) => [String(r._id), { lastLoginAt: r.last, logins30d: r.recent }])) }));
}
