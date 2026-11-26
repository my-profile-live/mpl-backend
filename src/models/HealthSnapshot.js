import mongoose from "mongoose";

/** A health reading taken every few minutes by the background job, used for the trend charts. */
const healthSnapshotSchema = new mongoose.Schema(
  {
    score: { type: Number, default: 0 },
    dbLatencyMs: { type: Number, default: 0 },
    requests: { type: Number, default: 0 },
    errorCount: { type: Number, default: 0 },
    avgLatencyMs: { type: Number, default: 0 },
    memoryMb: { type: Number, default: 0 },
    checks: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
healthSnapshotSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export default mongoose.model("HealthSnapshot", healthSnapshotSchema);
