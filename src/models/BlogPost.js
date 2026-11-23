import mongoose from "mongoose";

const faqSchema = new mongoose.Schema({ question: String, answer: String }, { _id: false });

const blogPostSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    excerpt: { type: String, default: "", trim: true, maxlength: 400 },
    contentHtml: { type: String, default: "" },

    featuredImage: {
      url: { type: String, default: "" },
      alt: { type: String, default: "", maxlength: 200 },
      caption: { type: String, default: "", maxlength: 300 },
      width: { type: Number, default: 0 },
      height: { type: Number, default: 0 },
    },

    category: { type: mongoose.Schema.Types.ObjectId, ref: "BlogCategory", default: null, index: true },
    tags: { type: [String], default: [] },
    tagSlugs: { type: [String], default: [], index: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "BlogAuthor", default: null, index: true },

    /* Published and visible once publishedAt has passed. A future date means "scheduled". */
    status: { type: String, enum: ["draft", "published", "archived"], default: "draft", index: true },
    publishedAt: { type: Date, default: null, index: true },

    seo: {
      title: { type: String, default: "", trim: true, maxlength: 120 },
      description: { type: String, default: "", trim: true, maxlength: 320 },
      canonical: { type: String, default: "", trim: true, maxlength: 500 },
      index: { type: Boolean, default: true },
      follow: { type: Boolean, default: true },
      noarchive: { type: Boolean, default: false },
      nosnippet: { type: Boolean, default: false },
      maxImagePreview: { type: String, enum: ["none", "standard", "large"], default: "large" },
      focusKeyword: { type: String, default: "", trim: true, maxlength: 80 },
      ogTitle: { type: String, default: "", trim: true, maxlength: 120 },
      ogDescription: { type: String, default: "", trim: true, maxlength: 320 },
      ogImage: { type: String, default: "", trim: true, maxlength: 500 },
    },
    schemaType: { type: String, enum: ["BlogPosting", "Article", "NewsArticle"], default: "BlogPosting" },

    faqs: { type: [faqSchema], default: [] },
    wordCount: { type: Number, default: 0 },
    readingMinutes: { type: Number, default: 1 },

    featured: { type: Boolean, default: false },
    showToc: { type: Boolean, default: true },
    showAuthor: { type: Boolean, default: true },
    relatedPosts: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: "BlogPost" }], default: [] },
    contentUpdatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

blogPostSchema.index({ status: 1, publishedAt: -1 });

export default mongoose.model("BlogPost", blogPostSchema);
