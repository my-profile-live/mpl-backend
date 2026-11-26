import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import AdminUser from "../models/AdminUser.js";
import BlogAuthor from "../models/BlogAuthor.js";
import JobSeeker from "../models/JobSeeker.js";
import Company from "../models/Company.js";
import Affiliate from "../models/Affiliate.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { slugify } from "../utils/blogContent.js";
import { BLOG_KEYS, hasStaffPermission } from "../services/staffPermissions.js";

const STRONG = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,72}$/;

function present(user, author) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    active: user.active !== false,
    createdAt: user.createdAt,
    author: author
      ? { id: String(author._id), slug: author.slug, jobTitle: author.jobTitle || "", bio: author.bio || "", image: author.image || "" }
      : null,
  };
}

function cleanPassword(value) {
  const password = String(value || "");
  if (!STRONG.test(password)) {
    throw new ApiError(400, "Use a password of at least 10 characters with an uppercase letter, a lowercase letter, a number and a symbol.");
  }
  return password;
}

/** Only photos uploaded through the blog image uploader are accepted. */
function cleanImage(value) {
  const url = String(value || "").trim();
  if (!url) return "";
  if (!/^\/uploads\/[A-Za-z0-9_-]{8,32}\.webp$/.test(url)) throw new ApiError(400, "Upload the photo with the Upload button.");
  return url;
}

async function uniqueAuthorSlug(base, excludeId) {
  const root = slugify(base) || "author";
  let slug = root;
  let n = 2;
  while (await BlogAuthor.exists({ slug, ...(excludeId ? { _id: { $ne: excludeId } } : {}) })) {
    slug = `${root}-${n}`;
    n += 1;
  }
  return slug;
}

/** GET /api/admin/team lists blog manager accounts with their author profile. */
export async function listTeam(req, res) {
  const rows = await AdminUser.find({ role: "blog" }).sort({ createdAt: -1 }).lean();
  const authors = await BlogAuthor.find({ _id: { $in: rows.map((r) => r.author).filter(Boolean) } }).lean();
  const byId = new Map(authors.map((a) => [String(a._id), a]));
  res.json(new ApiResponse(200, { results: rows.map((r) => present(r, r.author ? byId.get(String(r.author)) : null)) }));
}

/** POST /api/admin/team { name, email, password, jobTitle?, bio?, image? } */
export async function createTeamMember(req, res) {
  const name = String(req.body.name || "").trim().slice(0, 80);
  const email = String(req.body.email || "").trim().toLowerCase();
  if (name.length < 2) throw new ApiError(400, "Enter the person's name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "Enter a valid email address.");
  const password = cleanPassword(req.body.password);
  const image = cleanImage(req.body.image);

  /* The login screen checks job seekers, then companies, then staff, so a shared email would never reach the staff account. */
  const taken = await Promise.all([
    AdminUser.exists({ email }),
    JobSeeker.exists({ email }),
    Company.exists({ companyEmail: email }),
    Affiliate.exists({ $or: [{ email }, { loginId: email }] }),
  ]);
  if (taken.some(Boolean)) throw new ApiError(409, "This email is already used by another account.");

  /* Every blog manager gets an author profile so they can publish under their own name and photo. */
  const author = await BlogAuthor.create({
    name,
    slug: await uniqueAuthorSlug(name),
    jobTitle: String(req.body.jobTitle || "").trim().slice(0, 120),
    bio: String(req.body.bio || "").trim().slice(0, 1200),
    image,
  });
  /* A new blog manager never gets more blog rights than the administrator creating them. */
  const permissions = BLOG_KEYS.filter((key) => hasStaffPermission(req.userDoc, key));
  const user = await AdminUser.create({ name, email, role: "blog", active: true, author: author._id, passwordHash: await bcrypt.hash(password, 10), permissions, permissionsSet: true });
  res.status(201).json(new ApiResponse(201, present(user, author), "Blog manager created."));
}

/** PATCH /api/admin/team/:id { name?, active?, password?, jobTitle?, bio?, image? } */
export async function updateTeamMember(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(400, "Invalid account.");
  const user = await AdminUser.findOne({ _id: req.params.id, role: "blog" });
  if (!user) throw new ApiError(404, "Blog manager not found.");

  let author = user.author ? await BlogAuthor.findById(user.author) : null;
  if (!author) {
    author = new BlogAuthor({ name: user.name, slug: await uniqueAuthorSlug(user.name) });
  }

  if (req.body.name !== undefined) {
    const name = String(req.body.name).trim().slice(0, 80);
    if (name.length < 2) throw new ApiError(400, "Enter the person's name.");
    user.name = name;
    author.name = name;
  }
  if (req.body.jobTitle !== undefined) author.jobTitle = String(req.body.jobTitle).trim().slice(0, 120);
  if (req.body.bio !== undefined) author.bio = String(req.body.bio).trim().slice(0, 1200);
  if (req.body.image !== undefined) author.image = cleanImage(req.body.image);
  if (req.body.active !== undefined) user.active = Boolean(req.body.active);
  if (req.body.password) {
    user.passwordHash = await bcrypt.hash(cleanPassword(req.body.password), 10);
    user.passwordChangedAt = new Date(); /* signs out any open session */
  }
  await author.save();
  user.author = author._id;
  await user.save();
  res.json(new ApiResponse(200, present(user, author), "Saved."));
}
