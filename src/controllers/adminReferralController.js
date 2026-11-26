import mongoose from "mongoose";
import JobSeeker from "../models/JobSeeker.js";
import Referral from "../models/Referral.js";
import ReferralSettings from "../models/ReferralSettings.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { cancelReferral, getReferralSettings } from "../utils/referral.js";
import { creditWallet, debitWallet, walletSummary } from "../utils/wallet.js";
import { presentSettings, presentTxn } from "./referralController.js";
import { getPlanById } from "../data/plans.js";

const rupees = (paise) => Math.round(Number(paise) || 0) / 100;
const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function csvEscape(value) {
  let text = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function sendCsv(res, filename, rows) {
  const body = rows.map((row) => row.map(csvEscape).join(",")).join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(`\uFEFF${body}`);
}

function pageOf(query, fallback = 20) {
  const limit = Math.min(200, Math.max(1, Number(query.limit) || fallback));
  const page = Math.max(1, Number(query.page) || 1);
  return { page, limit, skip: (page - 1) * limit };
}

function dayRange(query) {
  const range = {};
  if (query.from) {
    const from = new Date(query.from);
    if (!Number.isNaN(from.getTime())) range.$gte = from;
  }
  if (query.to) {
    const to = new Date(query.to);
    if (!Number.isNaN(to.getTime())) {
      to.setHours(23, 59, 59, 999);
      range.$lte = to;
    }
  }
  return Object.keys(range).length ? range : null;
}

/** Builds the Mongo filter for the referral list from the admin's filters. */
async function referralFilter(query) {
  const filter = {};
  if (query.status && query.status !== "all" && !["pending", "successful", "cancelled"].includes(query.status)) {
    throw new ApiError(400, "Status must be pending, successful or cancelled.");
  }
  if (["pending", "successful", "cancelled"].includes(query.status)) filter.status = query.status;
  if (["jobseeker", "company"].includes(query.type)) filter.referredType = query.type;
  const range = dayRange(query);
  if (range) filter.createdAt = range;

  const employee = String(query.employee || "").trim().slice(0, 80);
  if (employee) {
    const rx = new RegExp(escapeRegex(employee), "i");
    const ids = await JobSeeker.find({ $or: [{ fullName: rx }, { email: rx }, { mobileNumber: rx }, { referralCode: employee.toUpperCase() }] })
      .select("_id")
      .limit(500)
      .lean();
    filter.referrer = { $in: ids.map((row) => row._id) };
  }
  const company = String(query.company || "").trim().slice(0, 80);
  if (company) {
    const rx = new RegExp(escapeRegex(company), "i");
    filter.$or = [{ referredName: rx }, { referredEmail: rx }];
  }
  return filter;
}

async function presentReferrals(rows) {
  const ids = [...new Set(rows.map((row) => String(row.referrer)))];
  const people = await JobSeeker.find({ _id: { $in: ids } }).select("fullName email mobileNumber referralCode").lean();
  const byId = new Map(people.map((p) => [String(p._id), p]));
  return rows.map((row) => {
    const referrer = byId.get(String(row.referrer)) || {};
    return {
      id: String(row._id),
      status: row.status,
      type: row.referredType,
      referrerId: String(row.referrer),
      referrerName: referrer.fullName || "Removed account",
      referrerEmail: referrer.email || "",
      referrerCode: row.code,
      referredName: row.referredName || "",
      referredEmail: row.referredEmail || "",
      planId: row.planId || "",
      amountPaid: rupees(row.amountPaidPaise),
      reward: rupees(row.rewardPaise),
      joinedAt: row.createdAt,
      rewardedAt: row.rewardedAt,
      cancelNote: row.cancelNote || "",
    };
  });
}

/** GET /api/admin/referrals */
export async function listReferrals(req, res) {
  const { page, limit, skip } = pageOf(req.query);
  const filter = await referralFilter(req.query);
  const [total, rows, totals] = await Promise.all([
    Referral.countDocuments(filter),
    Referral.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Referral.aggregate([
      { $match: filter },
      { $group: { _id: { status: "$status", type: "$referredType" }, count: { $sum: 1 }, reward: { $sum: "$rewardPaise" } } },
    ]),
  ]);

  const summary = { total: 0, pending: 0, successful: 0, cancelled: 0, jobseekers: 0, companies: 0, rewards: 0 };
  for (const row of totals) {
    summary.total += row.count;
    summary[row._id.status] += row.count;
    if (row._id.type === "company") summary.companies += row.count;
    else summary.jobseekers += row.count;
    summary.rewards += row.reward;
  }
  summary.rewards = rupees(summary.rewards);

  res.json(
    new ApiResponse(200, {
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      summary,
      results: await presentReferrals(rows),
    })
  );
}

/** GET /api/admin/referrals/export */
export async function exportReferrals(req, res) {
  const filter = await referralFilter(req.query);
  const rows = await Referral.find(filter).sort({ createdAt: -1 }).limit(10000).lean();
  const items = await presentReferrals(rows);
  sendCsv(res, "referrals.csv", [
    ["Date", "Status", "Type", "Employee", "Employee email", "Code", "Referred", "Referred email", "Plan", "Paid (₹)", "Reward (₹)", "Rewarded on"],
    ...items.map((r) => [
      new Date(r.joinedAt).toISOString().slice(0, 10), r.status, r.type === "company" ? "Company" : "Employee",
      r.referrerName, r.referrerEmail, r.referrerCode, r.referredName, r.referredEmail, r.planId, r.amountPaid, r.reward,
      r.rewardedAt ? new Date(r.rewardedAt).toISOString().slice(0, 10) : "",
    ]),
  ]);
}

/** POST /api/admin/referrals/:id/cancel { note, keepReward } */
export async function cancelReferralByAdmin(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(400, "Invalid referral.");
  const referral = await Referral.findById(req.params.id);
  if (!referral) throw new ApiError(404, "Referral not found.");
  const result = await cancelReferral({
    referral,
    note: String(req.body.note || "").slice(0, 200),
    adminId: req.user._id,
    force: Boolean(req.body.keepReward),
  });
  if (!result.ok) {
    throw new ApiError(409, "The reward was already spent from the wallet. Cancel again with “keep reward” to cancel without taking it back, or adjust the wallet by hand.");
  }
  res.json(new ApiResponse(200, { reversed: rupees(result.reversedPaise || 0) }, "Referral cancelled."));
}

/** GET /api/admin/wallets */
export async function listWallets(req, res) {
  const { page, limit, skip } = pageOf(req.query);
  const filter = { referralEligible: true };
  const q = String(req.query.q || "").trim().slice(0, 80);
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    filter.$or = [{ fullName: rx }, { email: rx }, { mobileNumber: rx }, { referralCode: q.toUpperCase() }];
  }
  const [total, people] = await Promise.all([
    JobSeeker.countDocuments(filter),
    JobSeeker.find(filter).select("fullName email mobileNumber referralCode referralEligibleAt").sort({ referralEligibleAt: -1 }).skip(skip).limit(limit).lean(),
  ]);
  const ids = people.map((p) => p._id);

  const [ledger, refs] = await Promise.all([
    WalletTransaction.aggregate([
      { $match: { user: { $in: ids }, status: "posted" } },
      { $group: { _id: { user: "$user", type: "$type", reason: "$reason" }, total: { $sum: "$amountPaise" } } },
    ]),
    Referral.aggregate([
      { $match: { referrer: { $in: ids } } },
      { $group: { _id: { referrer: "$referrer", status: "$status" }, count: { $sum: 1 } } },
    ]),
  ]);
  const money = new Map();
  for (const row of ledger) {
    const key = String(row._id.user);
    const item = money.get(key) || { credits: 0, debits: 0, earned: 0 };
    if (row._id.type === "credit") {
      item.credits += row.total;
      if (row._id.reason === "referral_reward") item.earned += row.total;
    } else item.debits += row.total;
    money.set(key, item);
  }
  const counts = new Map();
  for (const row of refs) {
    const key = String(row._id.referrer);
    const item = counts.get(key) || { pending: 0, successful: 0, cancelled: 0 };
    item[row._id.status] = row.count;
    counts.set(key, item);
  }

  res.json(
    new ApiResponse(200, {
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      results: people.map((p) => {
        const m = money.get(String(p._id)) || { credits: 0, debits: 0, earned: 0 };
        const c = counts.get(String(p._id)) || { pending: 0, successful: 0, cancelled: 0 };
        return {
          id: String(p._id),
          name: p.fullName,
          email: p.email,
          mobile: p.mobileNumber,
          code: p.referralCode,
          since: p.referralEligibleAt,
          earned: rupees(m.earned),
          balance: rupees(m.credits - m.debits),
          referrals: c.pending + c.successful + c.cancelled,
          successful: c.successful,
          pending: c.pending,
        };
      }),
    })
  );
}

/** GET /api/admin/wallets/:userId */
export async function walletDetail(req, res) {
  if (!mongoose.isValidObjectId(req.params.userId)) throw new ApiError(400, "Invalid account.");
  const user = await JobSeeker.findById(req.params.userId).select("fullName email mobileNumber referralCode referralEligible").lean();
  if (!user) throw new ApiError(404, "Account not found.");
  const { page, limit, skip } = pageOf(req.query, 50);
  const filter = { user: user._id };
  const [summary, total, rows] = await Promise.all([
    walletSummary(user._id),
    WalletTransaction.countDocuments(filter),
    WalletTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
  ]);
  res.json(
    new ApiResponse(200, {
      user: { id: String(user._id), name: user.fullName, email: user.email, mobile: user.mobileNumber, code: user.referralCode || "" },
      balance: rupees(summary.balancePaise),
      earned: rupees(summary.earnedPaise),
      spent: rupees(summary.spentPaise),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      results: rows.map(presentTxn),
    })
  );
}

/** POST /api/admin/wallets/:userId/adjust { type, amount, note } */
export async function adjustWallet(req, res) {
  if (!mongoose.isValidObjectId(req.params.userId)) throw new ApiError(400, "Invalid account.");
  const user = await JobSeeker.findById(req.params.userId).select("_id referralEligible").lean();
  if (!user) throw new ApiError(404, "Account not found.");
  const type = req.body.type === "debit" ? "debit" : req.body.type === "credit" ? "credit" : "";
  if (!/^\d+(\.\d{1,2})?$/.test(String(req.body.amount ?? "").trim())) throw new ApiError(400, "Enter the amount in rupees with at most 2 decimals, for example 125 or 125.50.");
  const amountPaise = Math.round(Number(req.body.amount) * 100);
  const note = String(req.body.note || "").trim().slice(0, 200);
  if (!type) throw new ApiError(400, "Choose credit or debit.");
  if (!Number.isFinite(amountPaise) || amountPaise < 100 || amountPaise > 10000000) {
    throw new ApiError(400, "Enter an amount between ₹1 and ₹1,00,000.");
  }
  if (note.length < 3) throw new ApiError(400, "Write a short reason. It is kept in the wallet history.");

  const args = { userId: user._id, amountPaise, note, adminId: req.user._id };
  const result = type === "credit"
    ? await creditWallet({ ...args, reason: "admin_credit" })
    : await debitWallet({ ...args, reason: "admin_debit" });
  if (!result.ok) {
    throw new ApiError(result.reason === "insufficient" ? 409 : 400, result.reason === "insufficient" ? "The wallet does not have that much balance." : "Could not adjust the wallet.");
  }
  const summary = await walletSummary(user._id);
  res.json(new ApiResponse(200, { balance: rupees(summary.balancePaise) }, "Wallet updated."));
}

/** GET /api/admin/referral-settings */
export async function getSettings(req, res) {
  res.json(new ApiResponse(200, presentSettings(await getReferralSettings())));
}

/** PUT /api/admin/referral-settings */
export async function updateSettings(req, res) {
  const settings = await getReferralSettings();
  const body = req.body || {};
  const asPaise = (value, label) => {
    if (value === "" || value === null || (typeof value === "string" && !value.trim())) throw new ApiError(400, `${label} is required.`);
    const paise = Math.round(Number(value) * 100);
    if (!Number.isFinite(paise) || paise < 0 || paise > 1000000) throw new ApiError(400, `${label} must be between ₹0 and ₹10,000.`);
    return paise;
  };
  if (body.enabled !== undefined) settings.enabled = Boolean(body.enabled);
  if (body.rewardNeedsMatchingPayment !== undefined) settings.rewardNeedsMatchingPayment = Boolean(body.rewardNeedsMatchingPayment);
  if (body.jobseekerReward !== undefined) settings.jobseekerRewardPaise = asPaise(body.jobseekerReward, "Employee reward");
  if (body.companyReward !== undefined) settings.companyRewardPaise = asPaise(body.companyReward, "Company reward");
  if (body.rewardMode !== undefined) {
    if (!["first", "every"].includes(body.rewardMode)) throw new ApiError(400, "Reward mode must be first or every.");
    settings.rewardMode = body.rewardMode;
  }
  if (body.eligiblePlanIds !== undefined) {
    const ids = [...new Set((Array.isArray(body.eligiblePlanIds) ? body.eligiblePlanIds : []).map(String))].filter((id) => id !== "1m" && getPlanById("jobseeker", id));
    if (!ids.length) throw new ApiError(400, "Choose at least one plan that unlocks referring.");
    settings.eligiblePlanIds = ids;
  }
  await settings.save();
  res.json(new ApiResponse(200, presentSettings(settings), "Referral settings saved."));
}

export { ReferralSettings };
