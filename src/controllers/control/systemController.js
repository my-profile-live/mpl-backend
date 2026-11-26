import fs from "node:fs";
import mongoose from "mongoose";
import JobSeeker from "../../models/JobSeeker.js";
import Company from "../../models/Company.js";
import Affiliate from "../../models/Affiliate.js";
import AdminUser from "../../models/AdminUser.js";
import Subscription from "../../models/Subscription.js";
import CreditTransaction from "../../models/CreditTransaction.js";
import Interaction from "../../models/Interaction.js";
import AffiliateAttribution from "../../models/AffiliateAttribution.js";
import LoginHistory from "../../models/LoginHistory.js";
import HealthSnapshot from "../../models/HealthSnapshot.js";
import ErrorLog from "../../models/ErrorLog.js";
import AuditLog from "../../models/AuditLog.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { audit } from "../../services/audit.js";
import { GRACE_DAYS } from "../../constants/plans.js";
import { backupPath, createBackup, databaseStatus, deleteBackup, isBackupName, listBackups, restoreBackup, verifyBackup } from "../../services/dbAdmin.js";
import { diagnosticReport, recommendations, runChecks, scoreOf } from "../../services/health.js";
import { recentDbIssues, recentFailedRequests, series } from "../../services/metrics.js";

const DAY = 24 * 60 * 60 * 1000;
const dayFmt = { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "Asia/Kolkata" } };

function range(query, defaultDays = 30) {
  const to = query.to ? new Date(query.to) : new Date();
  const from = query.from ? new Date(query.from) : new Date(Date.now() - (defaultDays - 1) * DAY);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new ApiError(400, "Invalid dates.");
  if (to < from) throw new ApiError(400, "The end date is before the start date.");
  if (to - from > 366 * DAY) throw new ApiError(400, "Choose a range of one year or less.");
  from.setHours(0, 0, 0, 0);
  const end = new Date(to);
  end.setHours(23, 59, 59, 999);
  return { from, to: end };
}

/** Every day in the range, so a chart has no gaps. Dates are India time. */
function dayList(from, to) {
  const ist = (d) => new Date(d.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
  const out = [];
  for (let t = from.getTime(); t <= to.getTime(); t += DAY) out.push(ist(new Date(t)));
  return [...new Set(out)];
}

async function perDay(Model, { from, to, field = "createdAt", match = {}, group = null }) {
  const day = { $dateToString: { format: "%Y-%m-%d", date: `$${field}`, timezone: "Asia/Kolkata" } };
  const rows = await Model.aggregate([
    { $match: { ...match, [field]: { $gte: from, $lte: to } } },
    { $group: { _id: group ? { d: day, g: `$${group}` } : { d: day }, n: { $sum: 1 } } },
  ]);
  return rows.map((r) => ({ date: r._id.d, key: r._id.g || "total", n: r.n }));
}

function toSeries(days, ...named) {
  return days.map((date) => {
    const row = { date };
    for (const { name, rows } of named) row[name] = rows.filter((r) => r.date === date).reduce((a, r) => a + r.n, 0);
    return row;
  });
}

/** GET /api/control/overview */
export async function overview(req, res) {
  const now = new Date();
  const graceStart = new Date(now.getTime() - GRACE_DAYS * DAY);
  const [seekers, companies, agents, admins, activeSubs, graceSubs, expiredSubs, creditsAgg, recentSeekers, recentCompanies, recentAudit, checks] = await Promise.all([
    JobSeeker.countDocuments({}),
    Company.countDocuments({}),
    Affiliate.countDocuments({}),
    AdminUser.countDocuments({ role: { $in: ["admin", "blog"] } }),
    Promise.all([JobSeeker, Company].map((M) => M.countDocuments({ paymentDone: true, planExpiry: { $gt: now } }))),
    Promise.all([JobSeeker, Company].map((M) => M.countDocuments({ paymentDone: true, planExpiry: { $lte: now, $gt: graceStart } }))),
    Promise.all([JobSeeker, Company].map((M) => M.countDocuments({ paymentDone: true, $or: [{ planExpiry: null }, { planExpiry: { $lte: graceStart } }] }))),
    Subscription.aggregate([{ $group: { _id: null, issued: { $sum: "$leadsGranted" } } }]),
    JobSeeker.find({}).sort({ createdAt: -1 }).limit(6).select("fullName email createdAt currentPlan").lean(),
    Company.find({}).sort({ createdAt: -1 }).limit(6).select("companyName companyEmail createdAt currentPlan").lean(),
    AuditLog.find({}).sort({ createdAt: -1 }).limit(8).lean(),
    runChecks({ deep: false }),
  ]);
  const manualAdded = await CreditTransaction.aggregate([{ $match: { delta: { $gt: 0 }, reason: "admin_add" } }, { $group: { _id: null, n: { $sum: "$delta" } } }]);
  const recent = [
    ...recentSeekers.map((r) => ({ type: "Job seeker", name: r.fullName, email: r.email, at: r.createdAt })),
    ...recentCompanies.map((r) => ({ type: "Company", name: r.companyName, email: r.companyEmail, at: r.createdAt })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 8);
  const alerts = [
    ...checks.filter((c) => c.status !== "ok").map((c) => ({ severity: c.status === "fail" ? "critical" : "warning", title: c.name, text: c.detail })),
  ];
  res.json(new ApiResponse(200, {
    totals: { users: seekers + companies + agents + admins, jobSeekers: seekers, companies, agents, admins },
    subscriptions: { active: activeSubs[0] + activeSubs[1], activeJobSeekers: activeSubs[0], activeCompanies: activeSubs[1], grace: graceSubs[0] + graceSubs[1], expired: expiredSubs[0] + expiredSubs[1] },
    credits: { issued: (creditsAgg[0]?.issued || 0) + (manualAdded[0]?.n || 0) },
    recentRegistrations: recent,
    recentActivity: recentAudit.map((a) => ({ id: String(a._id), action: a.action, summary: a.summary, actor: a.actorEmail, status: a.status, at: a.createdAt })),
    health: { score: scoreOf(checks), checks: checks.map((c) => ({ key: c.key, name: c.name, status: c.status })) },
    alerts,
  }));
}

/* ───────── Health ───────── */

/** GET /api/control/health?deep=true */
export async function health(req, res) {
  const deep = req.query.deep === "true";
  const checks = await runChecks({ deep, port: req.socket.localPort });
  res.json(new ApiResponse(200, {
    takenAt: new Date(), deep, score: scoreOf(checks), checks,
    summary: { ok: checks.filter((c) => c.status === "ok").length, warn: checks.filter((c) => c.status === "warn").length, fail: checks.filter((c) => c.status === "fail").length },
    recommendations: recommendations(checks),
  }));
}

/** GET /api/control/health/trends?hours=24 */
export async function healthTrends(req, res) {
  const hours = Math.min(Math.max(parseInt(req.query.hours, 10) || 24, 1), 24 * 30);
  const rows = await HealthSnapshot.find({ createdAt: { $gte: new Date(Date.now() - hours * 3600000) } }).sort({ createdAt: 1 }).select("-checks").lean();
  /* Thin a long range to about 240 points so the chart stays light. */
  const step = Math.max(1, Math.ceil(rows.length / 240));
  const points = rows.filter((_, i) => i % step === 0).map((r) => ({ t: r.createdAt, score: r.score, dbLatencyMs: r.dbLatencyMs, requests: r.requests, errors: r.errorCount, avgLatencyMs: r.avgLatencyMs, memoryMb: r.memoryMb }));
  res.json(new ApiResponse(200, { points, live: series(60) }));
}

/** GET /api/control/health/report?format=json|csv */
export async function healthReport(req, res) {
  const checks = await runChecks({ deep: true, port: req.socket.localPort });
  const entries = await diagnosticReport(checks);
  if (req.query.format === "csv") {
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const body = ["time,severity,source,message", ...entries.map((e) => [new Date(e.at).toISOString(), e.severity, e.source, e.message].map(esc).join(","))].join("\n");
    await audit(req, { action: "health.export", entity: "health", summary: "Exported the diagnostic report" });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="health-report-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(`﻿${body}`);
  }
  res.json(new ApiResponse(200, { generatedAt: new Date(), score: scoreOf(checks), checks, entries, recommendations: recommendations(checks) }));
}

/** GET /api/control/errors?kind=&page= */
export async function errors(req, res) {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = 25;
  const filter = ["server", "database", "unhandled", "security"].includes(req.query.kind) ? { kind: req.query.kind } : {};
  const [total, rows] = await Promise.all([ErrorLog.countDocuments(filter), ErrorLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean()]);
  res.json(new ApiResponse(200, {
    results: rows.map((e) => ({ id: String(e._id), kind: e.kind, message: e.message, stack: e.stack, method: e.method, path: e.path, statusCode: e.statusCode, at: e.createdAt })),
    total, page, pages: Math.max(1, Math.ceil(total / limit)),
    failedRequests: page === 1 ? recentFailedRequests() : [],
  }));
}

/* ───────── Audit ───────── */

/** GET /api/control/audit?search=&action=&status=&page= */
export async function auditList(req, res) {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = 30;
  const filter = {};
  if (["success", "failure"].includes(req.query.status)) filter.status = req.query.status;
  if (req.query.action) filter.action = new RegExp(`^${String(req.query.action).replace(/[^a-z0-9_.]/gi, "")}`);
  const q = String(req.query.search || "").trim().slice(0, 80);
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ summary: rx }, { actorEmail: rx }, { action: rx }, { entityId: rx }];
  }
  const [total, rows] = await Promise.all([AuditLog.countDocuments(filter), AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean()]);
  res.json(new ApiResponse(200, { results: rows.map((a) => ({ id: String(a._id), action: a.action, entity: a.entity, entityId: a.entityId, summary: a.summary, actor: a.actorEmail, role: a.actorRole, status: a.status, ip: a.ip, meta: a.meta, at: a.createdAt })), total, page, pages: Math.max(1, Math.ceil(total / limit)) }));
}

/* ───────── Reports ───────── */

const REPORTS = {
  async growth({ from, to }) {
    const days = dayList(from, to);
    const [seekers, companies, agents] = await Promise.all([perDay(JobSeeker, { from, to }), perDay(Company, { from, to }), perDay(Affiliate, { from, to })]);
    const series = toSeries(days, { name: "jobSeekers", rows: seekers }, { name: "companies", rows: companies }, { name: "agents", rows: agents });
    return { title: "User growth", series, totals: { jobSeekers: seekers.reduce((a, r) => a + r.n, 0), companies: companies.reduce((a, r) => a + r.n, 0), agents: agents.reduce((a, r) => a + r.n, 0) } };
  },
  async subscriptions({ from, to }) {
    const days = dayList(from, to);
    const [started, byPlan] = await Promise.all([
      perDay(Subscription, { from, to, field: "startedAt", group: "ownerType" }),
      Subscription.aggregate([{ $match: { startedAt: { $gte: from, $lte: to } } }, { $group: { _id: { plan: "$planId", type: "$ownerType" }, n: { $sum: 1 }, revenue: { $sum: "$price" } } }, { $sort: { n: -1 } }]),
    ]);
    return {
      title: "Subscriptions",
      series: toSeries(days, { name: "jobseeker", rows: started.filter((r) => r.key === "jobseeker") }, { name: "company", rows: started.filter((r) => r.key === "company") }),
      breakdown: byPlan.map((r) => ({ plan: r._id.plan, userType: r._id.type, count: r.n, listValue: r.revenue || 0 })),
    };
  },
  async credits({ from, to }) {
    const days = dayList(from, to);
    const [adjustments, used, byReason] = await Promise.all([
      perDay(CreditTransaction, { from, to, group: "reason" }),
      perDay(Interaction, { from, to, match: { type: "contact" } }),
      CreditTransaction.aggregate([{ $match: { createdAt: { $gte: from, $lte: to } } }, { $group: { _id: "$reason", n: { $sum: 1 }, delta: { $sum: "$delta" } } }]),
    ]);
    return {
      title: "Credit usage",
      series: toSeries(days, { name: "unlocks", rows: used }, { name: "adjustments", rows: adjustments }),
      breakdown: byReason.map((r) => ({ reason: r._id, entries: r.n, net: r.delta })),
    };
  },
  async agents({ from, to }) {
    const days = dayList(from, to);
    const [conv, top] = await Promise.all([
      perDay(AffiliateAttribution, { from, to }),
      AffiliateAttribution.aggregate([{ $match: { createdAt: { $gte: from, $lte: to } } }, { $group: { _id: "$affiliate", n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 10 }]),
    ]);
    const names = new Map((await Affiliate.find({ _id: { $in: top.map((t) => t._id) } }).select("username loginId").lean()).map((a) => [String(a._id), a.username || a.loginId]));
    return { title: "Agent activity", series: toSeries(days, { name: "conversions", rows: conv }), breakdown: top.map((t) => ({ agent: names.get(String(t._id)) || "Removed agent", conversions: t.n })) };
  },
  async logins({ from, to }) {
    const days = dayList(from, to);
    const rows = await perDay(LoginHistory, { from, to, group: "userType" });
    return { title: "Sign-ins", series: toSeries(days, { name: "jobseeker", rows: rows.filter((r) => r.key === "jobseeker") }, { name: "company", rows: rows.filter((r) => r.key === "company") }, { name: "staff", rows: rows.filter((r) => !["jobseeker", "company"].includes(r.key)) }) };
  },
  async performance({ from, to }) {
    const rows = await HealthSnapshot.aggregate([
      { $match: { createdAt: { $gte: from, $lte: to } } },
      { $group: { _id: dayFmt, score: { $avg: "$score" }, latency: { $avg: "$avgLatencyMs" }, dbLatency: { $avg: "$dbLatencyMs" }, requests: { $sum: "$requests" }, errors: { $sum: "$errorCount" }, memory: { $avg: "$memoryMb" } } },
      { $sort: { _id: 1 } },
    ]);
    return { title: "Website performance", series: rows.map((r) => ({ date: r._id, score: Math.round(r.score), latencyMs: Math.round(r.latency), dbLatencyMs: Math.round(r.dbLatency), requests: r.requests, errors: r.errors, memoryMb: Math.round(r.memory) })) };
  },
  async errors({ from, to }) {
    const days = dayList(from, to);
    const rows = await perDay(ErrorLog, { from, to, group: "kind" });
    return { title: "System errors", series: toSeries(days, ...["server", "database", "unhandled", "security"].map((k) => ({ name: k, rows: rows.filter((r) => r.key === k) }))) };
  },
};

/** GET /api/control/reports/:name?from=&to= */
export async function report(req, res) {
  const fn = REPORTS[req.params.name];
  if (!fn) throw new ApiError(404, "Unknown report.");
  const data = await fn(range(req.query));
  if (req.query.format === "csv") {
    const rows = data.series || [];
    const cols = rows[0] ? Object.keys(rows[0]) : ["date"];
    const body = [cols.join(","), ...rows.map((r) => cols.map((c) => r[c]).join(","))].join("\n");
    await audit(req, { action: "report.export", entity: "report", entityId: req.params.name, summary: `Exported the ${req.params.name} report` });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${req.params.name}-report.csv"`);
    return res.send(`﻿${body}`);
  }
  res.json(new ApiResponse(200, data));
}

/* ───────── Database ───────── */

/** GET /api/control/database */
export async function database(req, res) {
  const status = await databaseStatus();
  res.json(new ApiResponse(200, { ...status, issues: recentDbIssues(), backups: await listBackups() }));
}

/** POST /api/control/database/backups */
export async function backupNow(req, res) {
  const backup = await createBackup({ reason: "manual" });
  await audit(req, { action: "database.backup", entity: "database", entityId: backup.name, summary: `Made a backup (${backup.documents} records)` });
  res.status(201).json(new ApiResponse(201, backup, "Backup created."));
}

/** GET /api/control/database/backups/:name/download */
export async function downloadBackup(req, res) {
  const file = backupPath(req.params.name);
  if (!file || !fs.existsSync(file)) throw new ApiError(404, "Backup not found.");
  await audit(req, { action: "database.backup_download", entity: "database", entityId: req.params.name, summary: "Downloaded a backup" });
  res.download(file, req.params.name);
}

/** POST /api/control/database/backups/:name/verify */
export async function verifyBackupFile(req, res) {
  try {
    const result = await verifyBackup(req.params.name);
    res.json(new ApiResponse(200, { createdAt: result.head.createdAt, database: result.head.database, counts: result.counts }, "The backup is complete and readable."));
  } catch (err) {
    throw new ApiError(400, err.message);
  }
}

/** DELETE /api/control/database/backups/:name  { confirm: "DELETE" } */
export async function removeBackup(req, res) {
  if (!isBackupName(req.params.name)) throw new ApiError(400, "Invalid backup name.");
  if (req.body?.confirm !== "DELETE") throw new ApiError(400, 'Send confirm: "DELETE" to delete.');
  await deleteBackup(req.params.name).catch(() => { throw new ApiError(404, "Backup not found."); });
  await audit(req, { action: "database.backup_delete", entity: "database", entityId: req.params.name, summary: "Deleted a backup" });
  res.json(new ApiResponse(200, null, "Backup deleted."));
}

/** POST /api/control/database/backups/:name/restore  { confirm: "RESTORE <name>" } */
export async function restoreFromBackup(req, res) {
  const name = req.params.name;
  if (!isBackupName(name)) throw new ApiError(400, "Invalid backup name.");
  if (req.body?.confirm !== `RESTORE ${name}`) throw new ApiError(400, `Type "RESTORE ${name}" to confirm.`);
  try {
    await verifyBackup(name);
  } catch (err) {
    throw new ApiError(400, `Not restored. ${err.message}`);
  }
  const safety = await createBackup({ reason: `before-restore-of-${name}` });
  await audit(req, { action: "database.restore_start", entity: "database", entityId: name, summary: `Started restoring ${name}`, meta: { safetyBackup: safety.name } });
  const restored = await restoreBackup(name);
  await audit(req, { action: "database.restore_done", entity: "database", entityId: name, summary: `Restored ${name}`, meta: { collections: Object.keys(restored).length } });
  res.json(new ApiResponse(200, { restored, safetyBackup: safety.name }, `Restored. A safety backup of the previous data was saved as ${safety.name}.`));
}

export const _mongoose = mongoose;
