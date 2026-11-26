import crypto from "node:crypto";
import JobSeeker from "../models/JobSeeker.js";
import Affiliate from "../models/Affiliate.js";
import Referral from "../models/Referral.js";
import ReferralSettings from "../models/ReferralSettings.js";
import { creditWallet, debitWallet } from "./wallet.js";
import { moduleOn } from "../services/modules.js";

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_RE = /^[A-Z0-9]{6,12}$/;

export async function getReferralSettings() {
  let doc = await ReferralSettings.findOne({ key: "main" });
  if (!doc) {
    try {
      doc = await ReferralSettings.create({ key: "main" });
    } catch {
      doc = await ReferralSettings.findOne({ key: "main" });
    }
  }
  return doc;
}

export function cleanCode(value) {
  const code = String(value || "").trim().toUpperCase();
  return CODE_RE.test(code) ? code : "";
}

function randomCode() {
  const bytes = crypto.randomBytes(8);
  let out = "";
  for (let i = 0; i < 8; i += 1) out += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  return out;
}

/** Gives an eligible job seeker a unique referral code. Safe to call many times. */
export async function ensureReferralCode(user) {
  if (user.referralCode) return user.referralCode;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = randomCode();
    const clash = await Affiliate.exists({ shortCode: code.toLowerCase() });
    if (clash) continue;
    try {
      const updated = await JobSeeker.findOneAndUpdate(
        { _id: user._id, referralCode: { $exists: false } },
        { $set: { referralCode: code } },
        { new: true }
      );
      if (updated) {
        user.referralCode = updated.referralCode;
        return updated.referralCode;
      }
      const fresh = await JobSeeker.findById(user._id).select("referralCode").lean();
      if (fresh?.referralCode) {
        user.referralCode = fresh.referralCode;
        return fresh.referralCode;
      }
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
  throw new Error("Could not create a referral code.");
}

/** A job seeker who buys an eligible plan (default: 12 months) can start referring. */
export async function markReferralEligible(user, userType, planId) {
  if (userType !== "jobseeker") return false;
  const settings = await getReferralSettings();
  if (!settings.eligiblePlanIds.includes(String(planId))) return false;
  if (!user.referralEligible) {
    await JobSeeker.updateOne({ _id: user._id }, { $set: { referralEligible: true, referralEligibleAt: new Date() } });
    user.referralEligible = true;
    user.referralEligibleAt = new Date();
  }
  await ensureReferralCode(user);
  return true;
}

/** Called right after a new account is created with a referral code. Never throws. */
export async function attachReferral({ code, userType, user }) {
  try {
    if (!moduleOn("referrals")) return null; // switched off in the console: no new referrals
    const clean = cleanCode(code);
    if (!clean) return null;
    const referrer = await JobSeeker.findOne({ referralCode: clean, referralEligible: true });
    if (!referrer) return null;

    const email = String(user.email || user.companyEmail || "").toLowerCase();
    const mobile = String(user.mobileNumber || "");
    const sameUser = String(referrer._id) === String(user._id);
    const sameEmail = email && String(referrer.email || "").toLowerCase() === email;
    const sameMobile = mobile && String(referrer.mobileNumber || "") === mobile;
    if (sameUser || sameEmail || sameMobile) return null;

    return await Referral.create({
      referrer: referrer._id,
      referredType: userType,
      referred: user._id,
      referredName: userType === "company" ? user.companyName || "" : user.fullName || "",
      referredEmail: email,
      code: clean,
      status: "pending",
    });
  } catch (err) {
    if (err?.code !== 11000) console.error("[referral] attach failed:", err.message);
    return null;
  }
}

/**
 * Pays the referrer after the referred person pays for a plan with real money.
 * Used by the signup payment and by plan upgrades. Never throws, so a reward problem can't break a payment.
 * `cashPaise` is the card or UPI part. Wallet-only payments earn no reward, so wallet money can't be recycled.
 */
export async function rewardReferrer({ userType, user, planId, cashPaise, paymentRef }) {
  try {
    if (!(Number(cashPaise) > 0)) return null;
    if (!moduleOn("referrals")) return null; // switched off in the console: no rewards while off
    const settings = await getReferralSettings();
    if (!settings.enabled) return null;

    const referral = await Referral.findOne({ referredType: userType, referred: user._id });
    if (!referral || referral.status === "cancelled") return null;
    if (referral.status === "successful" && settings.rewardMode !== "every") return null;

    const referrer = await JobSeeker.findById(referral.referrer).select("referralEligible");
    if (!referrer?.referralEligible) return null;

    const rewardPaise = userType === "company" ? settings.companyRewardPaise : settings.jobseekerRewardPaise;
    if (!(rewardPaise > 0)) return null;
    if (settings.rewardNeedsMatchingPayment !== false && Number(cashPaise) < rewardPaise) return null;

    const ref = String(paymentRef || "");
    const key = settings.rewardMode === "every" ? `reward:${referral._id}:${ref}` : `reward:${referral._id}`;
    const credit = await creditWallet({
      userId: referral.referrer,
      amountPaise: rewardPaise,
      reason: "referral_reward",
      key,
      referral: referral._id,
      paymentId: ref,
      note: `${userType === "company" ? "Company" : "Job seeker"} referral: ${referral.referredName || referral.referredEmail}`,
    });
    if (!credit.ok) return null;

    await Referral.updateOne(
      { _id: referral._id },
      {
        $set: {
          status: "successful", planId: String(planId || ""), amountPaidPaise: Math.round(cashPaise),
          paymentRef: ref, rewardedAt: new Date(),
        },
        $inc: { rewardPaise, rewardCount: 1 },
      }
    );
    return { rewardPaise, referrer: referral.referrer };
  } catch (err) {
    console.error("[referral] reward failed:", err.message);
    return null;
  }
}

/** Admin: cancel a referral and take back the reward that was paid for it. */
export async function cancelReferral({ referral, note, adminId, force = false }) {
  if (referral.status === "cancelled") return { ok: true, already: true };
  let reversed = 0;
  if (referral.rewardPaise > 0) {
    const debit = await debitWallet({
      userId: referral.referrer,
      amountPaise: referral.rewardPaise,
      reason: "reward_reversal",
      key: `reversal:${referral._id}`,
      note: note || "Referral cancelled by admin",
      adminId,
    });
    if (debit.ok) reversed = referral.rewardPaise;
    else if (debit.reason === "insufficient" && !force) return { ok: false, reason: "insufficient" };
  }
  referral.status = "cancelled";
  referral.cancelledAt = new Date();
  referral.cancelNote = String(note || "").slice(0, 200);
  await referral.save();
  return { ok: true, reversedPaise: reversed };
}
