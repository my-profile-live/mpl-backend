import mongoose from "mongoose";

/** Keeps old blog URLs working (301) after a post's slug changes. */
const blogRedirectSchema = new mongoose.Schema(
  {
    from: { type: String, required: true, unique: true, lowercase: true, trim: true },
    post: { type: mongoose.Schema.Types.ObjectId, ref: "BlogPost", required: true, index: true },
  },
  { timestamps: true }
);

export default mongoose.model("BlogRedirect", blogRedirectSchema);
