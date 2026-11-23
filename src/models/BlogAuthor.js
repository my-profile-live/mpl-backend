import mongoose from "mongoose";

const blogAuthorSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    jobTitle: { type: String, default: "", trim: true, maxlength: 120 },
    bio: { type: String, default: "", trim: true, maxlength: 1200 },
    image: { type: String, default: "" },
    url: { type: String, default: "", trim: true },
    sameAs: { type: [String], default: [] },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export default mongoose.model("BlogAuthor", blogAuthorSchema);
