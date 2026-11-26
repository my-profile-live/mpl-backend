import mongoose from "mongoose";

/** Who signed in and when. Written by the login flows, read by the control center. */
const loginHistorySchema = new mongoose.Schema(
  {
    userType: { type: String, enum: ["jobseeker", "company", "agent", "admin", "blog", "superadmin"], required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    ip: { type: String, default: "" },
    userAgent: { type: String, default: "" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
loginHistorySchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 180 });

export default mongoose.model("LoginHistory", loginHistorySchema);
