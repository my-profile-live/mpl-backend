import mongoose from "mongoose";

/** Server errors, failed database commands and security events, kept 30 days. */
const errorLogSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ["server", "database", "unhandled", "security", "csp"], default: "server", index: true },
    message: { type: String, default: "" },
    stack: { type: String, default: "" },
    method: { type: String, default: "" },
    path: { type: String, default: "" },
    statusCode: { type: Number, default: 0 },
    meta: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
errorLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export default mongoose.model("ErrorLog", errorLogSchema);
