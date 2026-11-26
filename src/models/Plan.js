import mongoose from "mongoose";

/** A subscription plan sold to job seekers or companies. Edited from the control center. */
const planSchema = new mongoose.Schema(
  {
    userType: { type: String, enum: ["jobseeker", "company"], required: true },
    planId: { type: String, required: true, trim: true, lowercase: true, match: /^[a-z0-9_-]{1,20}$/ },
    label: { type: String, required: true, trim: true, maxlength: 60 },
    duration: { type: String, default: "", trim: true, maxlength: 40 },
    days: { type: Number, required: true, min: 1, max: 3650 },
    price: { type: Number, required: true, min: 0, max: 10000000 },
    leads: { type: Number, required: true, min: 0, max: 1000000 },
    badge: { type: String, default: null },
    features: { type: [String], default: [] },
    active: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true }
);
planSchema.index({ userType: 1, planId: 1 }, { unique: true });

export default mongoose.model("Plan", planSchema);
