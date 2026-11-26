import mongoose from "mongoose";

/** Delivery log. Only the recipient, subject and result are kept, never the message body. */
const emailLogSchema = new mongoose.Schema(
  {
    to: { type: String, default: "" },
    subject: { type: String, default: "" },
    provider: { type: String, enum: ["brevo", "smtp"], default: "brevo" },
    status: { type: String, enum: ["sent", "failed"], required: true, index: true },
    error: { type: String, default: "" },
    durationMs: { type: Number, default: 0 },
    kind: { type: String, default: "system" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
emailLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });

export default mongoose.model("EmailLog", emailLogSchema);
