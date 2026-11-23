import mongoose from "mongoose";

/**
 * One row per referred person. It starts as "pending" when the referred person
 * signs up with a referral code, and becomes "successful" after their first paid plan.
 */
const referralSchema = new mongoose.Schema(
  {
    referrer: { type: mongoose.Schema.Types.ObjectId, ref: "JobSeeker", required: true, index: true },
    referredType: { type: String, enum: ["jobseeker", "company"], required: true },
    referred: { type: mongoose.Schema.Types.ObjectId, required: true },
    referredName: { type: String, default: "" },
    referredEmail: { type: String, default: "" },
    code: { type: String, required: true },
    status: { type: String, enum: ["pending", "successful", "cancelled"], default: "pending", index: true },
    rewardPaise: { type: Number, default: 0 },
    rewardCount: { type: Number, default: 0 },
    planId: { type: String, default: "" },
    amountPaidPaise: { type: Number, default: 0 },
    paymentRef: { type: String, default: "" },
    rewardedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelNote: { type: String, default: "" },
  },
  { timestamps: true }
);

/* A person can be referred by only one referrer. */
referralSchema.index({ referredType: 1, referred: 1 }, { unique: true });

export default mongoose.model("Referral", referralSchema);
