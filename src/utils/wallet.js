import mongoose from "mongoose";
import WalletTransaction from "../models/WalletTransaction.js";

const toId = (id) => new mongoose.Types.ObjectId(String(id));

/** Credits, debits and balance for one job seeker, in paise. Balance = credits - debits (posted only). */
export async function walletSummary(userId) {
  const rows = await WalletTransaction.aggregate([
    { $match: { user: toId(userId), status: "posted" } },
    { $group: { _id: { type: "$type", reason: "$reason" }, total: { $sum: "$amountPaise" } } },
  ]);
  let credits = 0;
  let debits = 0;
  let earned = 0;
  let spent = 0;
  for (const row of rows) {
    if (row._id.type === "credit") {
      credits += row.total;
      if (row._id.reason === "referral_reward") earned += row.total;
    } else {
      debits += row.total;
      if (row._id.reason === "plan_purchase" || row._id.reason === "extra_leads") spent += row.total;
    }
  }
  return { balancePaise: credits - debits, earnedPaise: earned, spentPaise: spent, creditsPaise: credits, debitsPaise: debits };
}

export async function walletBalance(userId) {
  return (await walletSummary(userId)).balancePaise;
}

/** Adds money. A repeated `key` is ignored and reported as `duplicate`. */
export async function creditWallet({ userId, amountPaise, reason, key, referral = null, paymentId = "", note = "", adminId = null }) {
  const amount = Math.round(Number(amountPaise) || 0);
  if (amount < 1) return { ok: false, reason: "amount" };
  try {
    const txn = await WalletTransaction.create({
      user: userId, type: "credit", amountPaise: amount, reason, key: key || undefined,
      referral, paymentId, note, createdByAdmin: adminId,
    });
    return { ok: true, txn };
  } catch (err) {
    if (err?.code === 11000) return { ok: false, duplicate: true };
    throw err;
  }
}

/**
 * Spends money. The row is written first, then the balance is checked.
 * If it went below zero the row is voided, so two spends at once can never overdraw.
 */
export async function debitWallet({ userId, amountPaise, reason, key, paymentId = "", note = "", adminId = null }) {
  const amount = Math.round(Number(amountPaise) || 0);
  if (amount < 1) return { ok: false, reason: "amount" };
  let txn;
  try {
    txn = await WalletTransaction.create({
      user: userId, type: "debit", amountPaise: amount, reason, key: key || undefined,
      paymentId, note, createdByAdmin: adminId,
    });
  } catch (err) {
    if (err?.code === 11000) return { ok: false, duplicate: true };
    throw err;
  }
  const { balancePaise } = await walletSummary(userId);
  if (balancePaise < 0) {
    txn.status = "void";
    txn.note = `${note} (voided: not enough balance)`.trim();
    await txn.save();
    return { ok: false, reason: "insufficient" };
  }
  return { ok: true, txn };
}

export function rupees(paise) {
  return Math.round(Number(paise) || 0) / 100;
}
