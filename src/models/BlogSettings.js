import mongoose from "mongoose";

/** One document: SEO and wording for the /blog home page. */
const blogSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: "main", unique: true },
    title: { type: String, default: "Blog", trim: true, maxlength: 80 },
    heading: { type: String, default: "Hiring and career insights", trim: true, maxlength: 120 },
    intro: { type: String, default: "Practical advice for executives and the companies that hire them.", trim: true, maxlength: 400 },
    seoTitle: { type: String, default: "Blog | My Profile Live", trim: true, maxlength: 120 },
    seoDescription: {
      type: String,
      default: "Hiring tips, career advice and platform news from My Profile Live, the executive hiring platform in India.",
      trim: true,
      maxlength: 320,
    },
    index: { type: Boolean, default: true },
    postsPerPage: { type: Number, default: 9, min: 3, max: 30 },
  },
  { timestamps: true }
);

export default mongoose.model("BlogSettings", blogSettingsSchema);
