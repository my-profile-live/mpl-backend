import mongoose from "mongoose";

/** One document. Reward amounts are in paise (₹10 = 1000). */
const referralSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: "main", unique: true },
    enabled: { type: Boolean, default: true },
    jobseekerRewardPaise: { type: Number, default: 1000, min: 0 },
    companyRewardPaise: { type: Number, default: 5000, min: 0 },
    /* "first" pays once per referred person. "every" pays on each paid plan purchase. */
    rewardMode: { type: String, enum: ["first", "every"], default: "first" },
    /* A job seeker becomes a referrer after buying one of these plans. */
    eligiblePlanIds: { type: [String], default: ["12m"] },
  },
  { timestamps: true }
);

export default mongoose.model("ReferralSettings", referralSettingsSchema);
