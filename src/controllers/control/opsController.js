import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import AuditLog from "../../models/AuditLog.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { audit } from "../../services/audit.js";
import { getSetting, refreshSettings, saveSetting } from "../../services/settings.js";
import { loadPlanCatalog } from "../../services/planCatalog.js";
import { resetHealthCaches } from "../../services/health.js";
import { DEFAULT_ROBOTS } from "../../services/siteCatalog.js";
import { siteOrigin } from "../seoController.js";
import { lastRecordSync, pendingRecordSync, syncRecords } from "../../services/recordSync.js";

const run = promisify(execFile);
const startedAt = new Date();

const pkg = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf8"));
  } catch {
    return {};
  }
})();

async function gitInfo() {
  const git = async (...args) => (await run("git", args, { cwd: process.cwd(), timeout: 2500, windowsHide: true })).stdout.trim();
  try {
    const [commit, branch, subject, dirty, when] = await Promise.all([
      git("rev-parse", "--short", "HEAD"), git("rev-parse", "--abbrev-ref", "HEAD"), git("log", "-1", "--pretty=%s"), git("status", "--porcelain"), git("log", "-1", "--pretty=%cI"),
    ]);
    return { commit, branch, subject, committedAt: when, uncommittedFiles: dirty ? dirty.split("\n").length : 0 };
  } catch {
    return null;
  }
}

/** Written once each time the server starts, so restarts and deploys leave a trail. */
export async function recordBoot() {
  const git = await gitInfo();
  await audit(null, { action: "system.boot", entity: "system", summary: `Server started (${process.env.NODE_ENV || "development"}${git ? `, ${git.branch}@${git.commit}` : ""})`, meta: { version: pkg.version, node: process.version, git } });
}

/** GET /api/control/system: build, runtime and restart history. */
export async function systemInfo(req, res) {
  const [git, boots, deploys] = await Promise.all([
    gitInfo(),
    AuditLog.find({ action: "system.boot" }).sort({ createdAt: -1 }).limit(12).lean(),
    AuditLog.find({ action: "system.deploy" }).sort({ createdAt: -1 }).limit(20).lean(),
  ]);
  const mem = process.memoryUsage();
  res.json(new ApiResponse(200, {
    app: { name: pkg.name || "mpl-backend", version: pkg.version || "unknown" },
    runtime: { node: process.version, platform: `${os.platform()} ${os.release()}`, env: process.env.NODE_ENV || "development", pid: process.pid, startedAt, uptimeSeconds: Math.round(process.uptime()), memoryMb: Math.round(mem.rss / 1048576), cpus: os.cpus().length, loadAvg: os.loadavg()[0] },
    git,
    cache: { version: Number(getSetting("system").cacheVersion) || 1, settingsKeys: undefined },
    boots: boots.map((b) => ({ at: b.createdAt, summary: b.summary, git: b.meta?.git || null, version: b.meta?.version })),
    deploys: deploys.map((d) => ({ id: String(d._id), at: d.createdAt, label: d.summary, notes: d.meta?.notes || "", by: d.actorEmail })),
  }));
}

/** POST /api/control/system/deploys { label, notes? } a manual note that a release went out. */
export async function recordDeploy(req, res) {
  const label = String(req.body?.label || "").trim().slice(0, 120);
  if (label.length < 3) throw new ApiError(400, "Describe what was released.");
  await audit(req, { action: "system.deploy", entity: "system", summary: label, meta: { notes: String(req.body?.notes || "").trim().slice(0, 500) } });
  res.status(201).json(new ApiResponse(201, null, "Release noted."));
}

/** POST /api/control/system/clear-cache { browsers?: true } */
export async function clearCaches(req, res) {
  const cleared = [];
  await refreshSettings();
  cleared.push("Saved settings reloaded from the database");
  await loadPlanCatalog();
  cleared.push("Plan list and extra-credit prices reloaded");
  resetHealthCaches();
  cleared.push("Health-check results forgotten");
  if (req.body?.browsers !== false) {
    const version = (Number(getSetting("system").cacheVersion) || 1) + 1;
    await saveSetting("system", { cacheVersion: version }, { adminId: req.admin._id });
    cleared.push("Every open browser will drop its stored site data and reload it");
  }
  await audit(req, { action: "system.clear_cache", entity: "system", summary: "Cleared caches", meta: { cleared } });
  res.json(new ApiResponse(200, { cleared, cacheVersion: Number(getSetting("system").cacheVersion) || 1 }, "Caches cleared."));
}

/** GET /api/public/robots.txt: the saved file, or the built-in one. */
export function robotsTxt(req, res) {
  const origin = siteOrigin();
  const custom = getSetting("robots").custom;
  let text = (custom || DEFAULT_ROBOTS).replaceAll("{ORIGIN}", origin);
  if (!/^sitemap\s*:/im.test(text)) text += `\nSitemap: ${origin}/sitemap.xml\n`;
  res.set({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=900" });
  res.send(text.endsWith("\n") ? text : `${text}\n`);
}

/** GET /api/control/system/record-sync: the last run and what is still missing (nothing is changed). */
export async function recordSyncStatus(req, res) {
  const pending = await pendingRecordSync();
  const saved = getSetting("recordSync");
  res.json(new ApiResponse(200, { last: lastRecordSync() || (saved?.ranAt ? saved : null), pending }));
}

/** POST /api/control/system/record-sync: fill missing fields with their defaults in every record. */
export async function recordSyncRun(req, res) {
  const report = await syncRecords({ reason: "console", adminId: req.admin._id });
  await audit(req, { action: "system.record_sync", entity: "system", entityId: "records", summary: `Synced records: ${report.filled} missing value(s) filled`, meta: { collections: report.collections, errors: report.errors } });
  res.json(new ApiResponse(200, report, report.filled ? `Filled ${report.filled} missing value(s).` : "Every record is already in sync."));
}
