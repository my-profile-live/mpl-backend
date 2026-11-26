import mongoose from "mongoose";

/** Key/value settings edited from the control center. Secret values are stored encrypted in `secrets`. */
const siteSettingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    value: { type: mongoose.Schema.Types.Mixed, default: {} },
    secrets: { type: mongoose.Schema.Types.Mixed, default: {} },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "AdminUser", default: null },
  },
  { timestamps: true }
);

export default mongoose.model("SiteSetting", siteSettingSchema);
