import mongoose from "mongoose";
import JobSeeker from "../../models/JobSeeker.js";
import Company from "../../models/Company.js";
import CreditTransaction from "../../models/CreditTransaction.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { audit } from "../../services/audit.js";

const modelOf = (type) => (type === "company" ? Company : type === "jobseeker" ? JobSeeker : null);

const present = (row, names) => ({
  id: String(row._id),
  ownerType: row.ownerType,
  owner: String(row.owner),
  ownerName: names?.get(String(row.owner)) || "",
  delta: row.delta,
  balanceBefore: row.balanceBefore,
  balanceAfter: row.balanceAfter,
  reason: row.reason,
  note: row.note,
  reversed: Boolean(row.reversedBy),
  isReversal: Boolean(row.reversalOf),
  createdAt: row.createdAt,
});

async function namesFor(rows) {
  const names = new Map();
  for (const [type, Model] of [["jobseeker", JobSeeker], ["company", Company]]) {
    const ids = [...new Set(rows.filter((r) => r.ownerType === type).map((r) => String(r.owner)))];
    if (!ids.length) continue;
    const docs = await Model.find({ _id: { $in: ids } }).select("fullName companyName email companyEmail").lean();
    for (const d of docs) names.set(String(d._id), type === "company" ? d.companyName : d.fullName);
  }
  return names;
}

/** POST /api/control/credits/adjust { userType, id, delta, note } adds (positive) or removes (negative) credits or leads. */
export async function adjust(req, res) {
  const { userType, id } = req.body || {};
  const Model = modelOf(userType);
  if (!Model) throw new ApiError(400, "Choose job seeker or company.");
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, "Invalid account.");
  const delta = Number(req.body?.delta);
  const note = String(req.body?.note || "").trim().slice(0, 200);
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) throw new ApiError(400, "Enter a whole number other than 0 (up to 100000).");
  if (note.length < 3) throw new ApiError(400, "Write a short reason. It is kept in the ledger.");

  /* One atomic update: a deduction only goes through if the balance covers it. */
  const updated = await Model.findOneAndUpdate(
    { _id: id, ...(delta < 0 ? { leadsRemaining: { $gte: -delta } } : {}) },
    { $inc: { leadsRemaining: delta } },
    { new: true }
  );
  if (!updated) {
    if (!(await Model.exists({ _id: id }))) throw new ApiError(404, "Account not found.");
    throw new ApiError(409, "The balance is lower than the amount you are taking off.");
  }
  const row = await CreditTransaction.create({
    ownerType: userType, owner: updated._id, delta, balanceBefore: updated.leadsRemaining - delta, balanceAfter: updated.leadsRemaining,
    reason: delta > 0 ? "admin_add" : "admin_deduct", note, admin: req.admin._id,
  });
  await audit(req, { action: "credits.adjust", entity: userType, entityId: updated._id, summary: `${delta > 0 ? "Added" : "Removed"} ${Math.abs(delta)} credits (${note})`, meta: { delta, balanceAfter: updated.leadsRemaining } });
  res.json(new ApiResponse(200, { balance: updated.leadsRemaining, transaction: present(row.toObject(), null) }, "Credits updated."));
}

/** GET /api/control/credits/ledger?userType=&id=&page=&from=&to= */
export async function ledger(req, res) {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
  const filter = {};
  if (req.query.id && mongoose.isValidObjectId(req.query.id)) filter.owner = new mongoose.Types.ObjectId(String(req.query.id));
  if (req.query.userType === "company" || req.query.userType === "jobseeker") filter.ownerType = req.query.userType;
  const from = req.query.from ? new Date(req.query.from) : null;
  const to = req.query.to ? new Date(req.query.to) : null;
  if (from && !Number.isNaN(from.getTime())) filter.createdAt = { ...(filter.createdAt || {}), $gte: from };
  if (to && !Number.isNaN(to.getTime())) filter.createdAt = { ...(filter.createdAt || {}), $lte: new Date(to.getTime() + 24 * 60 * 60 * 1000 - 1) };
  const [total, rows, totals] = await Promise.all([
    CreditTransaction.countDocuments(filter),
    CreditTransaction.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    CreditTransaction.aggregate([{ $match: filter }, { $group: { _id: null, added: { $sum: { $cond: [{ $gt: ["$delta", 0] }, "$delta", 0] } }, removed: { $sum: { $cond: [{ $lt: ["$delta", 0] }, "$delta", 0] } } } }]),
  ]);
  const names = await namesFor(rows);
  res.json(new ApiResponse(200, { results: rows.map((r) => present(r, names)), total, page, pages: Math.max(1, Math.ceil(total / limit)), totals: { added: totals[0]?.added || 0, removed: Math.abs(totals[0]?.removed || 0) } }));
}

/** POST /api/control/credits/:id/reverse { note? } undoes one ledger row with a new, opposite row. */
export async function reverse(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(400, "Invalid id.");
  const original = await CreditTransaction.findById(req.params.id);
  if (!original) throw new ApiError(404, "Transaction not found.");
  if (original.reversedBy || original.reversalOf) throw new ApiError(409, "This transaction was already reversed (or is itself a reversal).");
  const Model = modelOf(original.ownerType);
  const undo = -original.delta;
  const updated = await Model.findOneAndUpdate(
    { _id: original.owner, ...(undo < 0 ? { leadsRemaining: { $gte: -undo } } : {}) },
    { $inc: { leadsRemaining: undo } },
    { new: true }
  );
  if (!updated) throw new ApiError(409, "The balance is too low to take these credits back, or the account no longer exists.");
  const row = await CreditTransaction.create({
    ownerType: original.ownerType, owner: original.owner, delta: undo, balanceBefore: updated.leadsRemaining - undo, balanceAfter: updated.leadsRemaining,
    reason: "reversal", note: String(req.body?.note || `Reversal of a ${original.reason} entry`).slice(0, 200), admin: req.admin._id, reversalOf: original._id,
  });
  original.reversedBy = row._id;
  await original.save();
  await audit(req, { action: "credits.reverse", entity: original.ownerType, entityId: original.owner, summary: `Reversed a credit entry of ${original.delta}`, meta: { original: String(original._id), balanceAfter: updated.leadsRemaining } });
  res.json(new ApiResponse(200, { balance: updated.leadsRemaining }, "Reversed."));
}
