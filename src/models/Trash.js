import mongoose from "mongoose";

/** A copy of every record deleted from the control center, kept 30 days so a mistake can be undone. */
const trashSchema = new mongoose.Schema(
  {
    resource: { type: String, required: true, index: true },
    docId: { type: String, required: true },
    label: { type: String, default: "" },
    data: { type: mongoose.Schema.Types.Mixed, required: true },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: "AdminUser", default: null },
    restoredAt: { type: Date, default: null },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
trashSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("Trash", trashSchema);
