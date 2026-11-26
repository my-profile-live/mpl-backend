import { ApiError } from "../utils/ApiError.js";

/**
 * Everything an administrator or blog manager can be allowed to do, A to Z.
 * Each line is one on/off switch in the control center and one check on the server.
 */
export const STAFF_GROUPS = [
  { id: "companies", label: "Companies", items: [
    { key: "companies.view", label: "See the companies list" },
    { key: "companies.export", label: "Export companies to CSV" },
  ] },
  { id: "jobseekers", label: "Job seekers", items: [
    { key: "jobseekers.view", label: "See the job seekers list" },
    { key: "jobseekers.export", label: "Export job seekers to CSV" },
  ] },
  { id: "coupons", label: "Coupons", items: [
    { key: "coupons.view", label: "See coupons and who used them" },
    { key: "coupons.create", label: "Create coupons" },
    { key: "coupons.edit", label: "Edit, pause or resume coupons" },
  ] },
  { id: "sales", label: "Sales & invoices", items: [
    { key: "sales.view", label: "See sales and payments" },
    { key: "sales.export", label: "Export sales to CSV" },
  ] },
  { id: "agents", label: "Agents", items: [
    { key: "agents.view", label: "See agents and their conversions" },
    { key: "agents.export", label: "Export agents to CSV" },
    { key: "agents.create", label: "Create agent logins and links" },
    { key: "agents.edit", label: "Edit agents" },
    { key: "agents.delete", label: "Delete agents" },
  ] },
  { id: "referrals", label: "Referrals", items: [
    { key: "referrals.view", label: "See referrals" },
    { key: "referrals.export", label: "Export referrals to CSV" },
    { key: "referrals.cancel", label: "Cancel a referral and reverse its reward" },
  ] },
  { id: "wallets", label: "Wallets", items: [
    { key: "wallets.view", label: "See wallet balances and history" },
    { key: "wallets.adjust", label: "Add or take wallet money" },
  ] },
  { id: "referralSettings", label: "Referral rules", items: [
    { key: "referralSettings.view", label: "See reward amounts and rules" },
    { key: "referralSettings.edit", label: "Change reward amounts and rules" },
  ] },
  { id: "team", label: "Blog manager logins", items: [
    { key: "team.view", label: "See blog manager accounts" },
    { key: "team.create", label: "Create blog manager accounts" },
    { key: "team.edit", label: "Edit or switch off blog managers" },
  ] },
  { id: "blog", label: "Blog posts", blog: true, items: [
    { key: "blog.posts.view", label: "See all posts, categories, tags and authors" },
    { key: "blog.posts.create", label: "Write and duplicate posts" },
    { key: "blog.posts.edit", label: "Edit posts" },
    { key: "blog.posts.publish", label: "Publish, schedule, unpublish and archive posts" },
    { key: "blog.posts.delete", label: "Delete posts" },
    { key: "blog.upload", label: "Upload images" },
  ] },
  { id: "blogStructure", label: "Blog setup", blog: true, items: [
    { key: "blog.categories.manage", label: "Add, rename and delete categories" },
    { key: "blog.tags.manage", label: "Rename and delete tags" },
    { key: "blog.authors.manage", label: "Add, edit and delete author profiles" },
    { key: "blog.settings.edit", label: "Change blog title, intro and SEO settings" },
  ] },
];

export const ALL_KEYS = STAFF_GROUPS.flatMap((g) => g.items.map((i) => i.key));
export const BLOG_KEYS = STAFF_GROUPS.filter((g) => g.blog).flatMap((g) => g.items.map((i) => i.key));

/** Older accounts stored whole module names such as "companies". Each one stands for every switch in that module. */
function expandLegacy(list) {
  const out = new Set();
  for (const entry of list || []) {
    if (ALL_KEYS.includes(entry)) out.add(entry);
    else for (const key of ALL_KEYS) if (key.startsWith(`${entry}.`)) out.add(key);
  }
  return out;
}

/** The switches that are on for an account. "*" means everything. */
export function staffGrants(doc) {
  if (!doc) return [];
  if (doc.role === "superadmin") return ["*"];
  let granted;
  if (doc.permissionsSet === true) granted = expandLegacy(doc.permissions);
  else if (doc.role === "blog") granted = new Set(BLOG_KEYS);
  else if (!(doc.permissions || []).length) return ["*"]; // an older admin with no limits
  else {
    granted = expandLegacy(doc.permissions);
    for (const k of BLOG_KEYS) granted.add(k); // the blog tool was always open to admins
  }
  if (doc.role === "blog") for (const k of [...granted]) if (!BLOG_KEYS.includes(k)) granted.delete(k);
  return [...granted];
}

export function hasStaffPermission(doc, key) {
  const grants = staffGrants(doc);
  return grants.includes("*") || grants.includes(key);
}

/** Route guard for admin-desk and blog routes. Runs after `protect`. */
export const requireStaff = (key) => (req, res, next) => {
  if (hasStaffPermission(req.userDoc, key)) return next();
  throw new ApiError(403, "You do not have permission to do this.", { code: "STAFF_PERMISSION_DENIED", permission: key });
};

/** Checks a list of keys from the control center before it is saved. */
export function cleanGrants(role, list) {
  const keys = [...new Set((Array.isArray(list) ? list : []).map(String))];
  const allowed = role === "blog" ? new Set(BLOG_KEYS) : new Set(ALL_KEYS);
  for (const k of keys) if (!allowed.has(k)) throw new ApiError(400, `${k} cannot be given to ${role === "blog" ? "a blog manager" : "this account"}.`);
  return keys;
}
