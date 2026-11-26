import mongoose from "mongoose";
import JobSeeker from "../../models/JobSeeker.js";
import Company from "../../models/Company.js";
import Subscription from "../../models/Subscription.js";
import PlanPayment from "../../models/PlanPayment.js";
import SignupPayment from "../../models/SignupPayment.js";
import CreditTransaction from "../../models/CreditTransaction.js";
import Plan from "../../models/Plan.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { audit } from "../../services/audit.js";
import { getPlanById, getDefaultPlans, EXTRA_LEAD_PRICING, toPlanShape } from "../../data/plans.js";
import { loadPlanCatalog } from "../../services/planCatalog.js";
import { GRACE_DAYS, computePlanState } from "../../constants/plans.js";
import { getSetting, saveSetting } from "../../services/settings.js";
import { applyExtraLeadPricing } from "../../data/plans.js";

const DAY = 24 * 60 * 60 * 1000;
const modelOf = (type) => (type === "company" ? Company : type === "jobseeker" ? JobSeeker : null);
const nameOf = (type, d) => (type === "company" ? d.companyName : d.fullName);
const emailOf = (type, d) => (type === "company" ? d.companyEmail : d.email);

async function loadOwner(type, id) {
  const Model = modelOf(type);
  if (!Model) throw new ApiError(400, "Choose job seeker or company.");
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, "Invalid account.");
  const doc = await Model.findById(id);
  if (!doc) throw new ApiError(404, "Account not found.");
  return doc;
}

function presentAccount(type, d) {
  const state = computePlanState(d);
  return {
    id: String(d._id),
    userType: type,
    name: nameOf(type, d),
    email: emailOf(type, d),
    currentPlan: d.currentPlan || null,
    planExpiry: d.planExpiry || null,
    leadsRemaining: d.leadsRemaining || 0,
    paymentDone: Boolean(d.paymentDone),
    status: d.status,
    state: state.status,
    daysLeft: state.daysLeft,
  };
}

/** Moves an account's credits by `delta` and writes the ledger row. */
async function ledgerChange({ type, owner, delta, reason, note, adminId }) {
  const before = owner.leadsRemaining || 0;
  const after = Math.max(0, before + delta);
  owner.leadsRemaining = after;
  await CreditTransaction.create({ ownerType: type, owner: owner._id, delta: after - before, balanceBefore: before, balanceAfter: after, reason, note, admin: adminId });
}

/** GET /api/control/subscriptions/overview */
export async function overview(req, res) {
  const now = new Date();
  const graceStart = new Date(now.getTime() - GRACE_DAYS * DAY);
  const counts = {};
  for (const [type, Model] of [["jobseeker", JobSeeker], ["company", Company]]) {
    const base = { paymentDone: true };
    const [trial, active, grace, expired, unpaid] = await Promise.all([
      Model.countDocuments({ ...base, currentPlan: { $in: ["1m", "trial"] }, planExpiry: { $gt: now } }),
      Model.countDocuments({ ...base, currentPlan: { $nin: ["1m", "trial", null, ""] }, planExpiry: { $gt: now } }),
      Model.countDocuments({ ...base, planExpiry: { $lte: now, $gt: graceStart } }),
      Model.countDocuments({ ...base, $or: [{ planExpiry: null }, { planExpiry: { $lte: graceStart } }, { currentPlan: null }] }),
      Model.countDocuments({ paymentDone: { $ne: true } }),
    ]);
    counts[type] = { trial, active, grace, expired, unpaid };
  }
  res.json(new ApiResponse(200, { counts }));
}

/** GET /api/control/subscriptions/accounts?userType=&state=&search=&page= */
export async function accounts(req, res) {
  const type = req.query.userType === "company" ? "company" : "jobseeker";
  const Model = modelOf(type);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
  const now = new Date();
  const graceStart = new Date(now.getTime() - GRACE_DAYS * DAY);
  const filter = {};
  const and = [];
  const state = String(req.query.state || "");
  if (state === "trial") and.push({ paymentDone: true, currentPlan: { $in: ["1m", "trial"] }, planExpiry: { $gt: now } });
  else if (state === "active") and.push({ paymentDone: true, currentPlan: { $nin: ["1m", "trial", null, ""] }, planExpiry: { $gt: now } });
  else if (state === "grace") and.push({ paymentDone: true, planExpiry: { $lte: now, $gt: graceStart } });
  else if (state === "expired") and.push({ paymentDone: true, $or: [{ planExpiry: null }, { planExpiry: { $lte: graceStart } }, { currentPlan: null }] });
  else if (state === "unpaid") and.push({ paymentDone: { $ne: true } });
  const search = String(req.query.search || "").trim().slice(0, 80);
  if (search) {
    const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    and.push({ $or: type === "company" ? [{ companyName: rx }, { companyEmail: rx }, { mobileNumber: rx }] : [{ fullName: rx }, { email: rx }, { mobileNumber: rx }] });
  }
  if (and.length) filter.$and = and;
  const [total, rows] = await Promise.all([
    Model.countDocuments(filter),
    Model.find(filter).sort({ planExpiry: 1, createdAt: -1 }).skip((page - 1) * limit).limit(limit),
  ]);
  res.json(new ApiResponse(200, { results: rows.map((d) => presentAccount(type, d)), total, page, pages: Math.max(1, Math.ceil(total / limit)) }));
}

/** GET /api/control/subscriptions/history?userType=&id= */
export async function history(req, res) {
  const type = req.query.userType;
  const owner = await loadOwner(type, req.query.id);
  const [subs, payments, credits] = await Promise.all([
    Subscription.find({ owner: owner._id }).sort({ createdAt: -1 }).limit(50).lean(),
    PlanPayment.find({ user: owner._id }).sort({ createdAt: -1 }).limit(50).lean(),
    CreditTransaction.find({ owner: owner._id }).sort({ createdAt: -1 }).limit(50).lean(),
  ]);
  res.json(new ApiResponse(200, {
    account: presentAccount(type, owner),
    subscriptions: subs.map((s) => ({ id: String(s._id), planId: s.planId, label: s.label, price: s.price, leadsGranted: s.leadsGranted, startedAt: s.startedAt, expiresAt: s.expiresAt, status: s.status })),
    payments: payments.map((p) => ({ id: String(p._id), purpose: p.purpose, planId: p.planId, amountRupees: (p.amount || 0) / 100, walletRupees: (p.walletPaise || 0) / 100, status: p.status, test: Boolean(p.dummy), invoiceNumber: p.invoiceNumber || "", createdAt: p.createdAt })),
    credits: credits.map((c) => ({ id: String(c._id), delta: c.delta, balanceAfter: c.balanceAfter, reason: c.reason, note: c.note, createdAt: c.createdAt })),
  }));
}

/**
 * POST /api/control/subscriptions/assign
 * { userType, id, planId, mode: "replace" | "extend", days?, keepCredits?, countAsPaid?, note? }
 * Replace = start the plan now. Extend = add its days to the current end date.
 */
export async function assign(req, res) {
  const { userType, id, planId } = req.body || {};
  const mode = req.body?.mode === "extend" ? "extend" : "replace";
  const owner = await loadOwner(userType, id);
  const plan = getPlanById(userType, planId);
  if (!plan) throw new ApiError(400, "That plan does not exist for this type of account.");
  const days = req.body?.days !== undefined && req.body.days !== "" ? Number(req.body.days) : plan.days;
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new ApiError(400, "Days must be a whole number from 1 to 3650.");
  const now = new Date();
  const from = mode === "extend" && owner.planExpiry && owner.planExpiry > now ? owner.planExpiry : now;
  const expiresAt = new Date(from.getTime() + days * DAY);

  /* Earlier active subscription rows end here. */
  await Subscription.updateMany({ owner: owner._id, status: "active" }, { $set: { status: mode === "extend" ? "expired" : "cancelled" } });

  const creditsBefore = owner.leadsRemaining || 0;
  const target = req.body?.keepCredits ? creditsBefore + plan.leads : plan.leads;
  owner.currentPlan = plan.id;
  owner.planExpiry = expiresAt;
  owner.paymentDone = true;
  if (req.body?.countAsPaid !== false && plan.price > 0) {
    owner.paymentAmount = Math.max(owner.paymentAmount || 0, plan.price);
    owner.paymentAt = owner.paymentAt || now;
  }
  await ledgerChange({ type: userType, owner, delta: target - creditsBefore, reason: "plan_assigned", note: String(req.body?.note || `Plan ${plan.label} assigned`).slice(0, 200), adminId: req.admin._id });
  await owner.save();
  await Subscription.create({ ownerType: userType, owner: owner._id, ownerModel: userType === "company" ? "Company" : "JobSeeker", planId: plan.id, label: plan.label, price: plan.price, leadsGranted: plan.leads, startedAt: now, expiresAt, status: "active" });
  await audit(req, { action: "subscription.assign", entity: userType, entityId: owner._id, summary: `${mode === "extend" ? "Extended" : "Assigned"} ${plan.label} for ${nameOf(userType, owner)}`, meta: { planId: plan.id, days, mode, expiresAt, credits: owner.leadsRemaining } });
  res.json(new ApiResponse(200, presentAccount(userType, owner), `${plan.label} is now active until ${expiresAt.toDateString()}.`));
}

/** POST /api/control/subscriptions/extend { userType, id, days } adds days to whatever plan the account has. */
export async function extend(req, res) {
  const owner = await loadOwner(req.body?.userType, req.body?.id);
  const days = Number(req.body?.days);
  if (!owner.currentPlan) throw new ApiError(400, "This account has no plan to extend. Assign one instead.");
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new ApiError(400, "Days must be a whole number from 1 to 3650.");
  const now = new Date();
  const from = owner.planExpiry && owner.planExpiry > now ? owner.planExpiry : now;
  owner.planExpiry = new Date(from.getTime() + days * DAY);
  await owner.save();
  await Subscription.updateOne({ owner: owner._id, status: "active" }, { $set: { expiresAt: owner.planExpiry } });
  await audit(req, { action: "subscription.extend", entity: req.body.userType, entityId: owner._id, summary: `Extended the plan by ${days} days for ${nameOf(req.body.userType, owner)}`, meta: { days, expiresAt: owner.planExpiry } });
  res.json(new ApiResponse(200, presentAccount(req.body.userType, owner), `Plan extended by ${days} days.`));
}

/** POST /api/control/subscriptions/expire { userType, id, skipGrace?, clearCredits? } ends the plan now. */
export async function expire(req, res) {
  const owner = await loadOwner(req.body?.userType, req.body?.id);
  const now = Date.now();
  owner.planExpiry = new Date(req.body?.skipGrace ? now - (GRACE_DAYS + 1) * DAY : now - 1000);
  if (req.body?.clearCredits !== false && (owner.leadsRemaining || 0) > 0) {
    await ledgerChange({ type: req.body.userType, owner, delta: -(owner.leadsRemaining || 0), reason: "plan_expired", note: "Plan ended by the control center", adminId: req.admin._id });
  }
  await owner.save();
  await Subscription.updateMany({ owner: owner._id, status: "active" }, { $set: { status: req.body?.cancel ? "cancelled" : "expired", expiresAt: owner.planExpiry } });
  await audit(req, { action: req.body?.cancel ? "subscription.cancel" : "subscription.expire", entity: req.body.userType, entityId: owner._id, summary: `${req.body?.cancel ? "Cancelled" : "Expired"} the plan for ${nameOf(req.body.userType, owner)}` });
  res.json(new ApiResponse(200, presentAccount(req.body.userType, owner), "The plan has ended. The dashboard is locked until a new plan starts."));
}

/** GET /api/control/subscriptions/revenue?from=&to=&includeTest= */
export async function revenue(req, res) {
  const to = req.query.to ? new Date(req.query.to) : new Date();
  const from = req.query.from ? new Date(req.query.from) : new Date(Date.now() - 30 * DAY);
  if (Number.isNaN(to.getTime()) || Number.isNaN(from.getTime())) throw new ApiError(400, "Invalid dates.");
  const end = new Date(to.getTime() + DAY - 1);
  const test = req.query.includeTest === "true";
  const match = { status: "paid", createdAt: { $gte: from, $lte: end }, ...(test ? {} : { dummy: { $ne: true } }) };
  const day = { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "Asia/Kolkata" } };
  const [byDay, byPlan, signupByDay, signupTotals] = await Promise.all([
    PlanPayment.aggregate([{ $match: match }, { $group: { _id: day, paise: { $sum: "$amount" }, wallet: { $sum: "$walletPaise" }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    PlanPayment.aggregate([{ $match: match }, { $group: { _id: { plan: "$planId", type: "$userType", purpose: "$purpose" }, paise: { $sum: "$amount" }, count: { $sum: 1 } } }, { $sort: { paise: -1 } }]),
    SignupPayment.aggregate([{ $match: match }, { $group: { _id: day, paise: { $sum: "$amount" }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    SignupPayment.aggregate([{ $match: match }, { $group: { _id: { plan: "$planId", type: "$userType" }, paise: { $sum: "$amount" }, count: { $sum: 1 } } }]),
  ]);
  const days = new Map();
  for (const r of byDay) days.set(r._id, { date: r._id, rupees: r.paise / 100, payments: r.count });
  for (const r of signupByDay) {
    const row = days.get(r._id) || { date: r._id, rupees: 0, payments: 0 };
    row.rupees += r.paise / 100;
    row.payments += r.count;
    days.set(r._id, row);
  }
  const series = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  const total = series.reduce((n, r) => n + r.rupees, 0);
  res.json(new ApiResponse(200, {
    from, to, includeTest: test,
    totalRupees: Math.round(total * 100) / 100,
    payments: series.reduce((n, r) => n + r.payments, 0),
    series,
    byPlan: [
      ...byPlan.map((r) => ({ plan: r._id.plan || "-", userType: r._id.type, purpose: r._id.purpose, rupees: r.paise / 100, count: r.count })),
      ...signupTotals.map((r) => ({ plan: r._id.plan || "1m", userType: r._id.type, purpose: "signup", rupees: r.paise / 100, count: r.count })),
    ].sort((a, b) => b.rupees - a.rupees),
  }));
}

/* ───────────── Plan catalog ───────────── */

async function planUsage() {
  const out = {};
  for (const [type, Model] of [["jobseeker", JobSeeker], ["company", Company]]) {
    const rows = await Model.aggregate([{ $match: { currentPlan: { $ne: null }, planExpiry: { $gt: new Date() } } }, { $group: { _id: "$currentPlan", n: { $sum: 1 } } }]);
    out[type] = Object.fromEntries(rows.map((r) => [r._id, r.n]));
  }
  return out;
}

function presentPlan(row, usage) {
  return { id: String(row._id), userType: row.userType, planId: row.planId, label: row.label, duration: row.duration, days: row.days, price: row.price, leads: row.leads, badge: row.badge || null, features: row.features || [], active: row.active !== false, sortOrder: row.sortOrder || 0, subscribers: usage?.[row.userType]?.[row.planId] || 0, system: row.planId === "1m" };
}

/** GET /api/control/plans */
export async function listPlans(req, res) {
  await loadPlanCatalog();
  const [rows, usage] = await Promise.all([Plan.find({}).sort({ userType: 1, sortOrder: 1, createdAt: 1 }).lean(), planUsage()]);
  res.json(new ApiResponse(200, { results: rows.map((r) => presentPlan(r, usage)), extraLeads: EXTRA_LEAD_PRICING }));
}

function planValues(body) {
  const out = {};
  if (body.label !== undefined) out.label = String(body.label).trim();
  if (body.duration !== undefined) out.duration = String(body.duration).trim();
  for (const key of ["days", "price", "leads", "sortOrder"]) if (body[key] !== undefined && body[key] !== "") out[key] = Number(body[key]);
  if (body.badge !== undefined) out.badge = body.badge ? String(body.badge) : null;
  if (body.features !== undefined) out.features = (Array.isArray(body.features) ? body.features : String(body.features).split("\n")).map((s) => String(s).trim()).filter(Boolean).slice(0, 20);
  if (body.active !== undefined) out.active = Boolean(body.active);
  for (const key of ["days", "price", "leads"]) if (key in out && !Number.isFinite(out[key])) throw new ApiError(400, `${key} must be a number.`);
  if ("days" in out && (!Number.isInteger(out.days) || out.days < 1)) throw new ApiError(400, "Days must be a whole number of at least 1.");
  return out;
}

/** POST /api/control/plans */
export async function createPlan(req, res) {
  const userType = req.body?.userType === "company" ? "company" : "jobseeker";
  const planId = String(req.body?.planId || "").trim().toLowerCase();
  if (!/^[a-z0-9_-]{1,20}$/.test(planId)) throw new ApiError(400, "Plan id can use letters, numbers, - and _ (up to 20 characters).");
  if (await Plan.exists({ userType, planId })) throw new ApiError(409, "A plan with this id already exists.");
  const values = planValues(req.body);
  if (values.sortOrder === undefined) values.sortOrder = (await Plan.countDocuments({ userType })) + 1;
  const plan = await Plan.create({ userType, planId, ...values });
  await loadPlanCatalog();
  await audit(req, { action: "plan.create", entity: "plan", entityId: plan._id, summary: `Created plan ${plan.label} (${userType})`, meta: values });
  res.status(201).json(new ApiResponse(201, presentPlan(plan.toObject(), null), "Plan created."));
}

/** PATCH /api/control/plans/:id */
export async function updatePlan(req, res) {
  const plan = await Plan.findById(req.params.id);
  if (!plan) throw new ApiError(404, "Plan not found.");
  const values = planValues(req.body);
  if (plan.planId === "1m" && values.active === false) throw new ApiError(400, "The welcome plan (1m) is given to every new account and cannot be switched off.");
  plan.set(values);
  await plan.save();
  await loadPlanCatalog();
  await audit(req, { action: "plan.update", entity: "plan", entityId: plan._id, summary: `Edited plan ${plan.label}`, meta: values });
  res.json(new ApiResponse(200, presentPlan(plan.toObject(), null), "Plan saved."));
}

/** DELETE /api/control/plans/:id { confirm: "DELETE" } */
export async function deletePlan(req, res) {
  if (req.body?.confirm !== "DELETE") throw new ApiError(400, 'Send confirm: "DELETE" to delete.');
  const plan = await Plan.findById(req.params.id);
  if (!plan) throw new ApiError(404, "Plan not found.");
  if (plan.planId === "1m") throw new ApiError(400, "The welcome plan cannot be deleted.");
  const Model = modelOf(plan.userType);
  const using = await Model.countDocuments({ currentPlan: plan.planId, planExpiry: { $gt: new Date() } });
  if (using) throw new ApiError(409, `${using} account${using === 1 ? " is" : "s are"} on this plan right now. Switch it off instead of deleting it.`);
  await plan.deleteOne();
  await loadPlanCatalog();
  await audit(req, { action: "plan.delete", entity: "plan", entityId: plan._id, summary: `Deleted plan ${plan.label}` });
  res.json(new ApiResponse(200, null, "Plan deleted."));
}

/** POST /api/control/plans/reset-defaults { confirm } puts the built-in plans back for a missing id. */
export async function restoreDefaults(req, res) {
  if (req.body?.confirm !== "RESTORE") throw new ApiError(400, 'Send confirm: "RESTORE".');
  let added = 0;
  for (const userType of ["jobseeker", "company"]) {
    for (const [i, p] of getDefaultPlans(userType).entries()) {
      if (await Plan.exists({ userType, planId: p.id })) continue;
      await Plan.create({ userType, planId: p.id, label: p.label, duration: p.duration, days: p.days, price: p.price, leads: p.leads, badge: p.badge, sortOrder: i });
      added += 1;
    }
  }
  await loadPlanCatalog();
  await audit(req, { action: "plan.restore_defaults", entity: "plan", summary: `Restored ${added} built-in plans` });
  res.json(new ApiResponse(200, { added }, added ? `${added} built-in plan${added === 1 ? "" : "s"} restored.` : "All built-in plans already exist."));
}

/** GET/PUT /api/control/credits/pricing: the price and minimum for buying extra credits and leads. */
export async function getPricing(req, res) {
  res.json(new ApiResponse(200, { extraLeads: EXTRA_LEAD_PRICING }));
}

export async function updatePricing(req, res) {
  const next = {};
  for (const role of ["company", "jobseeker"]) {
    const row = req.body?.[role];
    if (!row) continue;
    const perLead = Number(row.perLead);
    const minimum = Number(row.minimum);
    if (!Number.isFinite(perLead) || perLead < 1 || perLead > 100000) throw new ApiError(400, "The price per credit must be between 1 and 100000.");
    if (!Number.isInteger(minimum) || minimum < 1 || minimum > 100000) throw new ApiError(400, "The minimum purchase must be a whole number from 1 to 100000.");
    next[role] = { perLead, minimum };
  }
  if (!Object.keys(next).length) throw new ApiError(400, "Nothing to save.");
  const current = getSetting("pricing")?.extraLeads || {};
  const merged = { ...current, ...next };
  await saveSetting("pricing", { extraLeads: merged }, { adminId: req.admin._id });
  applyExtraLeadPricing(merged);
  await audit(req, { action: "pricing.update", entity: "pricing", summary: "Changed extra credit pricing", meta: next });
  res.json(new ApiResponse(200, { extraLeads: EXTRA_LEAD_PRICING }, "Pricing saved."));
}

export { toPlanShape };
