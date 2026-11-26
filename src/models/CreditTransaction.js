import mongoose from "mongoose";

/** Ledger of every credit/lead change made by the control center. Corrections are new rows, never edits. */
const creditTransactionSchema = new mongoose.Schema(
  {
    ownerType: { type: String, enum: ["jobseeker", "company"], required: true },
    owner: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    delta: { type: Number, required: true },
    balanceBefore: { type: Number, default: 0 },
    balanceAfter: { type: Number, default: 0 },
    reason: { type: String, enum: ["admin_add", "admin_deduct", "plan_assigned", "plan_expired", "reversal"], required: true },
    note: { type: String, default: "" },
    admin: { type: mongoose.Schema.Types.ObjectId, ref: "AdminUser", default: null },
    reversalOf: { type: mongoose.Schema.Types.ObjectId, default: null },
    reversedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
creditTransactionSchema.index({ createdAt: -1 });

export default mongoose.model("CreditTransaction", creditTransactionSchema);
