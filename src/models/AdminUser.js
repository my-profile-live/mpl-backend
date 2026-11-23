import mongoose from "mongoose";

const adminUserSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    passwordChangedAt: { type: Date, default: null },
    /* "admin" sees everything. "blog" can only manage the blog. */
    role: { type: String, enum: ["admin", "blog"], default: "admin" },
    active: { type: Boolean, default: true },
    /* The blog author profile this account writes as (blog managers). */
    author: { type: mongoose.Schema.Types.ObjectId, ref: "BlogAuthor", default: null },
  },
  { timestamps: true }
);

export default mongoose.model("AdminUser", adminUserSchema);
