import mongoose from "mongoose";

/**
 * The wallet ledger. The balance is always the sum of posted rows, so it cannot drift.
 * `key` makes a credit or debit safe to repeat: the same key can only be written once.
 */
const walletTransactionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "JobSeeker", required: true, index: true },
    type: { type: String, enum: ["credit", "debit"], required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    reason: {
      type: String,
      enum: ["referral_reward", "plan_purchase", "extra_leads", "admin_credit", "admin_debit", "reward_reversal"],
      required: true,
    },
    status: { type: String, enum: ["posted", "void"], default: "posted", index: true },
    key: { type: String, default: undefined },
    referral: { type: mongoose.Schema.Types.ObjectId, ref: "Referral", default: null },
    paymentId: { type: String, default: "" },
    note: { type: String, default: "" },
    createdByAdmin: { type: mongoose.Schema.Types.ObjectId, ref: "AdminUser", default: null },
  },
  { timestamps: true }
);

walletTransactionSchema.index({ key: 1 }, { unique: true, partialFilterExpression: { key: { $type: "string" } } });

export default mongoose.model("WalletTransaction", walletTransactionSchema);
