import JobSeeker from "../models/JobSeeker.js";
import Referral from "../models/Referral.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { cleanCode, getReferralSettings } from "../utils/referral.js";
import { walletSummary } from "../utils/wallet.js";

const rupees = (paise) => Math.round(Number(paise) || 0) / 100;

function pageOf(query, fallback = 20) {
  const limit = Math.min(100, Math.max(1, Number(query.limit) || fallback));
  const page = Math.max(1, Number(query.page) || 1);
  return { page, limit, skip: (page - 1) * limit };
}

export function presentSettings(settings) {
  return {
    enabled: settings.enabled,
    jobseekerReward: rupees(settings.jobseekerRewardPaise),
    companyReward: rupees(settings.companyRewardPaise),
    rewardMode: settings.rewardMode,
    eligiblePlanIds: settings.eligiblePlanIds,
    rewardNeedsMatchingPayment: settings.rewardNeedsMatchingPayment !== false,
  };
}

export function presentTxn(txn) {
  return {
    id: String(txn._id),
    type: txn.type,
    amount: rupees(txn.amountPaise),
    reason: txn.reason,
    status: txn.status,
    note: txn.note || "",
    paymentId: txn.paymentId || "",
    createdAt: txn.createdAt,
  };
}

function requireJobSeeker(req) {
  if (req.user?.role !== "jobseeker") throw new ApiError(403, "Referrals are for job seeker accounts.");
}

/** GET /api/referral/me */
export async function myReferral(req, res) {
  requireJobSeeker(req);
  const user = req.userDoc;
  const settings = await getReferralSettings();
  const eligible = Boolean(user.referralEligible && user.referralCode);

  const [rows, wallet] = await Promise.all([
    Referral.aggregate([
      { $match: { referrer: user._id } },
      { $group: { _id: { status: "$status", type: "$referredType" }, count: { $sum: 1 }, reward: { $sum: "$rewardPaise" } } },
    ]),
    walletSummary(user._id),
  ]);

  const stats = { total: 0, successful: 0, pending: 0, cancelled: 0, jobseekers: 0, companies: 0, rewardTotal: 0 };
  for (const row of rows) {
    stats.total += row.count;
    stats[row._id.status] += row.count;
    if (row._id.status !== "cancelled") {
      if (row._id.type === "company") stats.companies += row.count;
      else stats.jobseekers += row.count;
    }
    stats.rewardTotal += row.reward;
  }
  stats.rewardTotal = rupees(stats.rewardTotal);

  res.json(
    new ApiResponse(200, {
      eligible,
      code: eligible ? user.referralCode : null,
      settings: presentSettings(settings),
      stats,
      wallet: {
        balance: rupees(wallet.balancePaise),
        earned: rupees(wallet.earnedPaise),
        spent: rupees(wallet.spentPaise),
      },
    })
  );
}

/** GET /api/referral/list */
export async function myReferrals(req, res) {
  requireJobSeeker(req);
  const { page, limit, skip } = pageOf(req.query);
  const filter = { referrer: req.userDoc._id };
  if (["pending", "successful", "cancelled"].includes(req.query.status)) filter.status = req.query.status;
  if (["jobseeker", "company"].includes(req.query.type)) filter.referredType = req.query.type;

  const [total, rows] = await Promise.all([
    Referral.countDocuments(filter),
    Referral.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
  ]);
  res.json(
    new ApiResponse(200, {
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      results: rows.map((row) => ({
        id: String(row._id),
        type: row.referredType,
        name: row.referredName || "New member",
        status: row.status,
        reward: rupees(row.rewardPaise),
        planId: row.planId || "",
        joinedAt: row.createdAt,
        rewardedAt: row.rewardedAt,
      })),
    })
  );
}

/** GET /api/referral/wallet */
export async function myWallet(req, res) {
  requireJobSeeker(req);
  const { page, limit, skip } = pageOf(req.query);
  const filter = { user: req.userDoc._id, status: "posted" };
  const [total, rows, summary] = await Promise.all([
    WalletTransaction.countDocuments(filter),
    WalletTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    walletSummary(req.userDoc._id),
  ]);
  res.json(
    new ApiResponse(200, {
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      balance: rupees(summary.balancePaise),
      earned: rupees(summary.earnedPaise),
      spent: rupees(summary.spentPaise),
      results: rows.map(presentTxn),
    })
  );
}

/** GET /api/referral/code/:code (public) shows who invited the visitor. */
export async function checkCode(req, res) {
  const code = cleanCode(req.params.code);
  if (!code) return res.json(new ApiResponse(200, { valid: false }));
  const settings = await getReferralSettings();
  if (!settings.enabled) return res.json(new ApiResponse(200, { valid: false }));
  const referrer = await JobSeeker.findOne({ referralCode: code, referralEligible: true }).select("fullName").lean();
  if (!referrer) return res.json(new ApiResponse(200, { valid: false }));
  const first = String(referrer.fullName || "").trim().split(/\s+/)[0] || "A member";
  res.json(new ApiResponse(200, { valid: true, code, referrerName: first }));
}
