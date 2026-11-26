import mongoose from "mongoose";
import { twoFactorFields } from "./twoFactorFields.js";

const adminUserSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    passwordChangedAt: { type: Date, default: null },
    /* "superadmin" is the developer account and is only ever created by the setup script.
       "admin" runs the day-to-day admin desk. "blog" can only manage the blog. */
    role: { type: String, enum: ["admin", "blog", "superadmin"], default: "admin" },
    active: { type: Boolean, default: true },
    /* Which admin desk modules this admin may use. Empty means all of them (how admins worked before). */
    permissions: { type: [String], default: [] },
    /* When true the list above is exact (empty = nothing allowed). When false it is the older behaviour (empty = everything). */
    permissionsSet: { type: Boolean, default: false },
    /* The blog author profile this account writes as (blog managers). */
    author: { type: mongoose.Schema.Types.ObjectId, ref: "BlogAuthor", default: null },

    /* Two-factor login, and the developer console's login lock. */
    ...twoFactorFields,
    failedLogins: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    lastLoginIp: { type: String, default: "" },
  },
  { timestamps: true }
);

export default mongoose.model("AdminUser", adminUserSchema);
