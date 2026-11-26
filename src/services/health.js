import fsp from "node:fs/promises";
import os from "node:os";
import mongoose from "mongoose";
import * as cheerio from "cheerio";
import jwt from "jsonwebtoken";
import AdminUser from "../models/AdminUser.js";
import AuditLog from "../models/AuditLog.js";
import BlogPost from "../models/BlogPost.js";
import EmailLog from "../models/EmailLog.js";
import ErrorLog from "../models/ErrorLog.js";
import HealthSnapshot from "../models/HealthSnapshot.js";
import JobSeeker from "../models/JobSeeker.js";
import Company from "../models/Company.js";
import PlanPayment from "../models/PlanPayment.js";
import PendingSignup from "../models/PendingSignup.js";
import StoredImage from "../models/StoredImage.js";
import { cashfreeConfig, paymentMode } from "../config/cashfree.js";
import { getSetting } from "./settings.js";
import { verifySmtp } from "./mailer.js";
import { BACKUP_DIR, listBackups } from "./dbAdmin.js";
import { getPlansForUser } from "../data/plans.js";
import { recentDbIssues, recentFailedRequests, uptimeSeconds, windowStats } from "./metrics.js";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const mb = (bytes) => Math.round(bytes / 1048576);

let lastJobRunAt = null;
let linkCache = { at: 0, result: null };
let smtpCache = { at: 0, result: null };

/** Forgets the saved link-check and SMTP-check results so the next check runs fresh. */
export function resetHealthCaches() {
  linkCache = { at: 0, result: null };
  smtpCache = { at: 0, result: null };
}

export const markJobRun = () => {
  lastJobRunAt = new Date();
};

const check = (key, name, status, detail, extra = {}) => ({ key, name, status, detail, ...extra });
const safe = async (key, name, fn) => {
  try {
    return await fn();
  } catch (err) {
    return check(key, name, "fail", `The check itself failed: ${String(err.message || err).slice(0, 160)}`, { hint: "Look at the server log for details." });
  }
};

/* Internal links inside published blog posts: relative links must point at a known page or a published post. */
const KNOWN_ROUTES = new Set(["/", "/about", "/pricing", "/faq", "/contact", "/blog", "/login", "/signup", "/signup/jobseeker", "/signup/company", "/privacy-policy", "/forgot-password"]);
async function brokenLinks(fresh = false) {
  if (!fresh && linkCache.result && Date.now() - linkCache.at < 10 * MIN) return linkCache.result;
  const posts = await BlogPost.find({ status: "published" }).select("title slug contentHtml").lean();
  const slugs = new Set(posts.map((p) => p.slug));
  const broken = [];
  for (const post of posts) {
    const $ = cheerio.load(post.contentHtml || "");
    $("a[href]").each((_, el) => {
      const href = String($(el).attr("href") || "").trim();
      if (!href || href.startsWith("#") || /^(https?:|mailto:|tel:)/i.test(href)) return;
      const clean = href.split("#")[0].split("?")[0].replace(/\/+$/, "") || "/";
      const blogMatch = clean.match(/^\/blog\/([a-z0-9-]+)$/i);
      if (KNOWN_ROUTES.has(clean) || clean.startsWith("/blog/category/") || clean.startsWith("/blog/tag/") || clean.startsWith("/blog/author/")) return;
      if (blogMatch && slugs.has(blogMatch[1].toLowerCase())) return;
      broken.push({ post: post.title, slug: post.slug, href });
    });
  }
  linkCache = { at: Date.now(), result: { checked: posts.length, broken } };
  return linkCache.result;
}

/**
 * Runs the checks. `deep` also does the slower ones (SMTP connection, loopback requests to the API's own endpoints),
 * which the background job skips so it never adds load or trips rate limits.
 */
export async function runChecks({ deep = false, port = process.env.PORT || 5000 } = {}) {
  const now = Date.now();
  const stats5 = windowStats(5);
  const stats15 = windowStats(15);
  const out = [];

  out.push(await safe("api", "Backend API", async () => {
    const mem = process.memoryUsage();
    const heapUse = mem.heapUsed / mem.heapTotal;
    const status = stats5.requests > 10 && stats5.errors / stats5.requests > 0.2 ? "fail" : stats5.errors > 3 ? "warn" : "ok";
    return check("api", "Backend API", status, `Up ${Math.floor(uptimeSeconds() / 3600)}h ${Math.floor((uptimeSeconds() % 3600) / 60)}m. ${stats5.requests} requests in the last 5 minutes, ${stats5.errors} server errors, ${stats5.avgMs} ms average.`, {
      hint: status === "ok" ? "" : "Open the error list below to see what is failing.",
      metrics: { uptimeSeconds: uptimeSeconds(), memoryMb: mb(mem.rss), heapPercent: Math.round(heapUse * 100), node: process.version, load: os.loadavg()[0] },
    });
  }));

  let pingMs = 0;
  out.push(await safe("database", "Database connection", async () => {
    const t0 = Date.now();
    if (mongoose.connection.readyState !== 1) return check("database", "Database connection", "fail", "The database is not connected.", { hint: "Check that MongoDB is running and MONGO_URI is right." });
    await mongoose.connection.db.command({ ping: 1 });
    pingMs = Date.now() - t0;
    const status = pingMs > 500 ? "fail" : pingMs > 150 ? "warn" : "ok";
    return check("database", "Database connection", status, `Connected to ${mongoose.connection.name}. Ping ${pingMs} ms.`, { hint: status === "ok" ? "" : "The database is answering slowly. Check the server load and disk." , metrics: { pingMs } });
  }));

  out.push(await safe("dbperf", "Database performance", async () => {
    const recent = recentDbIssues().filter((i) => now - new Date(i.at).getTime() < 15 * MIN);
    const failed = recent.filter((i) => i.kind === "failed").length;
    const slow = recent.filter((i) => i.kind === "slow").length;
    const status = failed > 5 ? "fail" : failed || slow > 5 ? "warn" : "ok";
    return check("dbperf", "Database performance", status, `${failed} failed and ${slow} slow (over 500 ms) commands in the last 15 minutes.`, { hint: status === "ok" ? "" : "See Database > Failed and slow queries." });
  }));

  out.push(await safe("auth", "Authentication system", async () => {
    const token = jwt.sign({ probe: 1 }, process.env.JWT_SECRET, { expiresIn: "1m" });
    jwt.verify(token, process.env.JWT_SECRET);
    const supers = await AdminUser.find({ role: "superadmin", active: true }).select("totpEnabled").lean();
    const failures = await AuditLog.countDocuments({ action: { $in: ["auth.failed", "auth.2fa_failed", "auth.locked"] }, createdAt: { $gte: new Date(now - DAY) } });
    if (!supers.length) return check("auth", "Authentication system", "fail", "There is no active developer account.", { hint: "Run npm run superadmin:reset on the server." });
    const status = failures > 20 ? "warn" : supers.some((s) => !s.totpEnabled) ? "warn" : "ok";
    return check("auth", "Authentication system", status, `Token signing works. ${failures} failed control-center logins in 24 hours. Two-factor login is ${supers.some((s) => s.totpEnabled) ? "on" : "off"}.`, { hint: supers.some((s) => !s.totpEnabled) ? "Turn on two-factor login in Security." : failures > 20 ? "Many failed logins. Check Security events." : "" });
  }));

  out.push(await safe("flows", "Registration and login flows", async () => {
    const reg = getSetting("registration");
    const [seekers, companies, pending, recentSignups] = await Promise.all([
      JobSeeker.countDocuments({}), Company.countDocuments({}), PendingSignup.countDocuments({}),
      Promise.all([JobSeeker.countDocuments({ createdAt: { $gte: new Date(now - DAY) } }), Company.countDocuments({ createdAt: { $gte: new Date(now - DAY) } })]),
    ]);
    const closed = reg.jobseekersOpen === false || reg.companiesOpen === false;
    let probes = "";
    let status = closed ? "warn" : "ok";
    if (deep) {
      const results = [];
      for (const [path, method, body, expect] of [["/api/public/plans", "GET", null, 200], ["/api/auth/login/email", "POST", {}, 400]]) {
        try {
          const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : method === "POST" ? "{}" : undefined, signal: AbortSignal.timeout(5000) });
          results.push(r.status === expect ? "ok" : `${path} answered ${r.status}`);
        } catch (err) {
          results.push(`${path} did not answer`);
        }
      }
      const bad = results.filter((r) => r !== "ok");
      if (bad.length) status = "fail";
      probes = bad.length ? ` Live probe: ${bad.join("; ")}.` : " Live probes of the plans and login endpoints passed.";
    }
    return check("flows", "Registration and login flows", status, `${seekers} job seekers, ${companies} companies. ${recentSignups[0] + recentSignups[1]} new sign-ups in 24 hours, ${pending} unfinished.${closed ? " Sign-ups are paused for one side." : ""}${probes}`, { hint: closed ? "Sign-ups are switched off in Website settings." : "" });
  }));

  out.push(await safe("subscriptions", "Subscription processing", async () => {
    const stuck = await PlanPayment.countDocuments({ status: "created", dummy: { $ne: true }, createdAt: { $lt: new Date(now - 2 * HOUR), $gt: new Date(now - DAY) }, amount: { $gt: 0 } });
    const noPlan = (await Promise.all([JobSeeker.countDocuments({ paymentDone: true, currentPlan: null }), Company.countDocuments({ paymentDone: true, currentPlan: null })])).reduce((a, b) => a + b, 0);
    const plans = getPlansForUser("jobseeker").length + getPlansForUser("company").length;
    const status = plans === 0 ? "fail" : noPlan > 0 ? "warn" : "ok";
    return check("subscriptions", "Subscription processing", status, `${plans} plans on sale. ${stuck} payment${stuck === 1 ? "" : "s"} waiting over 2 hours. ${noPlan} paid account${noPlan === 1 ? "" : "s"} without a plan.`, { hint: noPlan ? "Assign a plan to these accounts in Subscriptions." : stuck ? "Customers may have closed the payment page. This is usually harmless." : "" });
  }));

  out.push(await safe("payments", "Payment integration", async () => {
    const mode = paymentMode();
    const cf = cashfreeConfig();
    const prod = process.env.NODE_ENV === "production";
    const failed = await PlanPayment.countDocuments({ status: "failed", createdAt: { $gte: new Date(now - DAY) } });
    let status = "ok";
    let detail = `Cashfree is in ${mode} mode (${cf.environment}).`;
    if (mode === "unavailable") {
      status = prod ? "fail" : "warn";
      detail = "Payments are unavailable: Cashfree keys are missing.";
    } else if (mode === "dummy") {
      status = prod ? "fail" : "warn";
      detail = "Test payments are on. Nobody is charged.";
    } else if (prod && cf.environment !== "production") {
      status = "warn";
      detail = "Live site is using the Cashfree sandbox.";
    }
    return check("payments", "Payment integration", status, `${detail} ${failed} failed payment${failed === 1 ? "" : "s"} in 24 hours.`, { hint: status === "ok" ? "" : "Payment keys are set in the server environment file." });
  }));

  out.push(await safe("email", "Email and SMTP", async () => {
    const email = getSetting("email");
    const [sent, failed] = await Promise.all([
      EmailLog.countDocuments({ status: "sent", createdAt: { $gte: new Date(now - DAY) } }),
      EmailLog.countDocuments({ status: "failed", createdAt: { $gte: new Date(now - DAY) } }),
    ]);
    let status = failed > 0 && failed >= sent ? "fail" : failed > 0 ? "warn" : "ok";
    let detail = `${email.provider === "smtp" ? "SMTP" : "Brevo"} is the active provider. ${sent} sent and ${failed} failed in 24 hours.`;
    if (deep && email.provider === "smtp") {
      if (!smtpCache.result || now - smtpCache.at > 5 * MIN) {
        smtpCache = { at: now, result: await verifySmtp().then((r) => `connected in ${r.ms} ms`).catch((e) => `connection failed (${String(e.message).slice(0, 80)})`) };
      }
      detail += ` SMTP ${smtpCache.result}.`;
      if (smtpCache.result.startsWith("connection failed")) status = "fail";
    }
    return check("email", "Email and SMTP", status, detail, { hint: status === "ok" ? "" : "Open Email > Delivery log for the error messages." });
  }));

  out.push(await safe("jobs", "Background jobs", async () => {
    const age = lastJobRunAt ? now - lastJobRunAt.getTime() : null;
    const status = age === null ? "warn" : age > 15 * MIN ? "fail" : "ok";
    return check("jobs", "Background jobs", status, age === null ? "The health job has not run yet." : `The health job last ran ${Math.round(age / 1000)} seconds ago (every 5 minutes).`, { hint: status === "ok" ? "" : "Restart the server if this stays red." });
  }));

  out.push(await safe("errors", "Server errors and exceptions", async () => {
    const [last24, unhandled] = await Promise.all([ErrorLog.countDocuments({ kind: { $in: ["server", "unhandled"] }, createdAt: { $gte: new Date(now - DAY) } }), ErrorLog.countDocuments({ kind: "unhandled", createdAt: { $gte: new Date(now - DAY) } })]);
    const status = unhandled > 0 || stats15.errors > 10 ? "fail" : last24 > 5 || stats15.errors > 0 ? "warn" : "ok";
    return check("errors", "Server errors and exceptions", status, `${last24} server errors in 24 hours (${unhandled} unhandled), ${stats15.errors} in the last 15 minutes. ${stats15.clientErrors} rejected requests (4xx).`, { hint: status === "ok" ? "" : "See the recent errors below." });
  }));

  out.push(await safe("requests", "Failed requests", async () => {
    const failed = recentFailedRequests().filter((r) => now - new Date(r.at).getTime() < 15 * MIN);
    const limited = stats15.rateLimited;
    const status = failed.filter((r) => r.status >= 500).length > 10 ? "fail" : limited > 30 ? "warn" : "ok";
    return check("requests", "Failed requests", status, `${failed.filter((r) => r.status >= 500).length} failed and ${limited} rate-limited requests in the last 15 minutes.`, { hint: limited > 30 ? "Many requests were rate limited. This can mean a bot or a script is hammering the site." : "" });
  }));

  out.push(await safe("storage", "Storage", async () => {
    let freePct = null;
    let detail = "";
    try {
      await fsp.mkdir(BACKUP_DIR, { recursive: true });
      const s = await fsp.statfs(BACKUP_DIR);
      freePct = Math.round((s.bavail / s.blocks) * 100);
      detail = `${freePct}% of the disk is free (${mb(s.bavail * s.bsize)} MB).`;
    } catch {
      detail = "Disk space could not be read on this system.";
    }
    const images = await StoredImage.estimatedDocumentCount();
    const status = freePct !== null && freePct < 5 ? "fail" : freePct !== null && freePct < 15 ? "warn" : "ok";
    return check("storage", "Storage", status, `${detail} ${images} stored images.`, { hint: status === "ok" ? "" : "Free up disk space before the next backup or upload fails.", metrics: { freePct } });
  }));

  out.push(await safe("backups", "Backups", async () => {
    const backups = await listBackups();
    const newest = backups[0]?.createdAt ? new Date(backups[0].createdAt).getTime() : 0;
    const age = newest ? now - newest : null;
    const status = age === null ? "warn" : age > 7 * DAY ? "warn" : "ok";
    return check("backups", "Backups", status, age === null ? "No backup has been made yet." : `${backups.length} backup${backups.length === 1 ? "" : "s"}. The newest is ${Math.round(age / HOUR)} hours old.`, { hint: status === "ok" ? "" : "Make a backup from Database > Backups." });
  }));

  out.push(await safe("security", "Security events", async () => {
    const [failedLogins, blocked] = await Promise.all([
      AuditLog.countDocuments({ status: "failure", createdAt: { $gte: new Date(now - DAY) } }),
      ErrorLog.countDocuments({ kind: "security", createdAt: { $gte: new Date(now - DAY) } }),
    ]);
    const prod = process.env.NODE_ENV === "production";
    const status = failedLogins > 50 ? "fail" : failedLogins > 10 || (process.env.NODE_ENV !== "production" && false) ? "warn" : "ok";
    return check("security", "Security events", status, `${failedLogins} failed or refused control-center actions and ${blocked} security events in 24 hours. Environment: ${prod ? "production" : "development"}.`, { hint: status === "ok" ? "" : "Review the Audit log for the failed attempts." });
  }));

  out.push(await safe("links", "Internal links", async () => {
    const r = await brokenLinks(deep);
    const status = r.broken.length > 5 ? "fail" : r.broken.length ? "warn" : "ok";
    return check("links", "Internal links", status, `${r.checked} published blog posts checked. ${r.broken.length} broken internal link${r.broken.length === 1 ? "" : "s"}.`, { hint: r.broken.length ? "Fix them in the blog editor." : "", items: r.broken.slice(0, 20) });
  }));

  out.push(await safe("maintenance", "Maintenance mode", async () => {
    const on = getSetting("maintenance").enabled;
    return check("maintenance", "Maintenance mode", on ? "warn" : "ok", on ? "Maintenance mode is ON. Visitors see the maintenance page." : "The site is open to visitors.", { hint: on ? "Switch it off in Website settings when you are done." : "" });
  }));

  return out;
}

const WEIGHT = { database: 3, api: 3, auth: 2, payments: 2, errors: 2, email: 1.5, flows: 1.5 };
export function scoreOf(checks) {
  let total = 0;
  let got = 0;
  for (const c of checks) {
    const w = WEIGHT[c.key] || 1;
    total += w * 100;
    got += w * (c.status === "ok" ? 100 : c.status === "warn" ? 65 : 0);
  }
  return total ? Math.round(got / total * 100) : 0;
}

export function recommendations(checks) {
  return checks.filter((c) => c.status !== "ok" && c.hint).map((c) => ({ severity: c.status === "fail" ? "critical" : "warning", source: c.name, text: c.hint }));
}

/** One list of everything notable, newest first, for the diagnostic report. */
export async function diagnosticReport(checks) {
  const now = Date.now();
  const entries = [];
  for (const c of checks) if (c.status !== "ok") entries.push({ at: new Date(now), severity: c.status === "fail" ? "critical" : "warning", source: c.name, message: c.detail });
  const [errors, security] = await Promise.all([
    ErrorLog.find({ createdAt: { $gte: new Date(now - DAY) } }).sort({ createdAt: -1 }).limit(60).lean(),
    AuditLog.find({ status: "failure", createdAt: { $gte: new Date(now - DAY) } }).sort({ createdAt: -1 }).limit(30).lean(),
  ]);
  for (const e of errors) entries.push({ at: e.createdAt, severity: e.kind === "unhandled" ? "critical" : e.kind === "security" ? "warning" : e.statusCode >= 500 ? "critical" : "warning", source: e.kind, message: `${e.method ? `${e.method} ${e.path} ` : ""}${e.message}`.trim() });
  for (const a of security) entries.push({ at: a.createdAt, severity: "warning", source: "audit", message: `${a.action}: ${a.summary}` });
  for (const i of recentDbIssues()) entries.push({ at: i.at, severity: i.kind === "failed" ? "warning" : "info", source: "database", message: `${i.command} ${i.kind} (${i.ms} ms) ${i.message}` });
  entries.sort((a, b) => new Date(b.at) - new Date(a.at));
  return entries.slice(0, 150);
}

/** Saves one reading for the trend charts. Called by the background job. */
export async function takeSnapshot() {
  const checks = await runChecks({ deep: false });
  const stats = windowStats(5);
  const dbCheck = checks.find((c) => c.key === "database");
  await HealthSnapshot.create({
    score: scoreOf(checks),
    dbLatencyMs: dbCheck?.metrics?.pingMs || 0,
    requests: stats.requests,
    errorCount: stats.errors,
    avgLatencyMs: stats.avgMs,
    memoryMb: mb(process.memoryUsage().rss),
    checks: Object.fromEntries(checks.map((c) => [c.key, c.status])),
  });
  markJobRun();
}

let timer = null;
export function startHealthJob() {
  if (timer) return;
  const run = () => takeSnapshot().catch((err) => console.error("[health] snapshot failed:", err.message));
  setTimeout(run, 15_000).unref();
  timer = setInterval(run, 5 * MIN);
  timer.unref();
}
