import mongoose from "mongoose";
import JobSeeker from "../../models/JobSeeker.js";
import Company from "../../models/Company.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { audit } from "../../services/audit.js";
import { getSetting, saveSetting } from "../../services/settings.js";
import { PERMISSIONS, effectivePermissions, permissionKeys } from "../../services/permissions.js";

const modelOf = (type) => (type === "company" ? Company : type === "jobseeker" ? JobSeeker : null);
const nameOf = (type, d) => (type === "company" ? d.companyName : d.fullName);
const emailOf = (type, d) => (type === "company" ? d.companyEmail : d.email);

async function loadAccount(type, id) {
  const Model = modelOf(type);
  if (!Model) throw new ApiError(400, "Choose job seeker or company.");
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, "Invalid account.");
  const doc = await Model.findById(id);
  if (!doc) throw new ApiError(404, "Account not found.");
  return doc;
}

/** GET /api/control/permissions: the list of permissions and the defaults for each type of account. */
export async function overview(req, res) {
  const saved = getSetting("permissions").defaults || {};
  res.json(new ApiResponse(200, {
    catalog: PERMISSIONS,
    defaults: Object.fromEntries(["jobseeker", "company"].map((t) => [t, Object.fromEntries(permissionKeys(t).map((k) => [k, saved[t]?.[k] !== false]))])),
  }));
}

/** PUT /api/control/permissions/defaults { jobseeker: { key: bool }, company: { key: bool } } */
export async function saveDefaults(req, res) {
  const next = { jobseeker: {}, company: {} };
  for (const type of ["jobseeker", "company"]) {
    const given = req.body?.[type] || {};
    for (const p of PERMISSIONS[type]) {
      if (p.perUserOnly) continue;
      if (given[p.key] === false || given[p.key] === "false") next[type][p.key] = false; // only the switched-off ones are stored
    }
  }
  const before = getSetting("permissions").defaults;
  await saveSetting("permissions", { defaults: next }, { adminId: req.admin._id });
  await audit(req, { action: "permissions.defaults", entity: "permissions", summary: "Changed the default permissions", meta: { before, after: next } });
  res.json(new ApiResponse(200, null, "Default permissions saved. They apply to every account without its own setting."));
}

/** GET /api/control/permissions/user?userType=&id= */
export async function getUser(req, res) {
  const doc = await loadAccount(req.query.userType, req.query.id);
  res.json(new ApiResponse(200, {
    account: { id: String(doc._id), userType: req.query.userType, name: nameOf(req.query.userType, doc), email: emailOf(req.query.userType, doc) },
    overrides: doc.permissionOverrides || {},
    effective: effectivePermissions(req.query.userType, doc),
  }));
}

/** PUT /api/control/permissions/user { userType, id, overrides: { key: true | false | null } } null removes the override. */
export async function saveUser(req, res) {
  const { userType, id } = req.body || {};
  const doc = await loadAccount(userType, id);
  const keys = new Set(permissionKeys(userType));
  const next = { ...(doc.permissionOverrides || {}) };
  for (const [key, value] of Object.entries(req.body?.overrides || {})) {
    if (!keys.has(key)) throw new ApiError(400, `${key} is not a permission for this type of account.`);
    if (value === null || value === "default") delete next[key];
    else if (value === true || value === false) next[key] = value;
    else throw new ApiError(400, "Each permission must be allow, block or default.");
  }
  const before = doc.permissionOverrides || {};
  doc.permissionOverrides = next;
  doc.markModified("permissionOverrides");
  await doc.save();
  await audit(req, { action: "permissions.user", entity: userType, entityId: doc._id, summary: `Changed permissions for ${nameOf(userType, doc)}`, meta: { before, after: next } });
  res.json(new ApiResponse(200, { overrides: next, effective: effectivePermissions(userType, doc) }, "Permissions saved."));
}

/** GET /api/control/permissions/overrides: every account that has its own setting. */
export async function listOverrides(req, res) {
  const rows = [];
  for (const [type, Model] of [["jobseeker", JobSeeker], ["company", Company]]) {
    const docs = await Model.find({ $expr: { $gt: [{ $size: { $objectToArray: { $ifNull: ["$permissionOverrides", {}] } } }, 0] } }).select(`${type === "company" ? "companyName companyEmail" : "fullName email"} permissionOverrides`).limit(200).lean();
    for (const d of docs) rows.push({ id: String(d._id), userType: type, name: nameOf(type, d), email: emailOf(type, d), overrides: d.permissionOverrides });
  }
  res.json(new ApiResponse(200, { results: rows }));
}

/* ───────── Administrators and blog managers ───────── */
import AdminUser from "../../models/AdminUser.js";
import { STAFF_GROUPS, ALL_KEYS, BLOG_KEYS, cleanGrants, staffGrants } from "../../services/staffPermissions.js";

/** GET /api/control/staff-permissions: every switch, and what each staff account currently has. */
export async function staffOverview(req, res) {
  const rows = await AdminUser.find({ role: { $in: ["admin", "blog"] } }).select("name email role active permissions permissionsSet").lean();
  const accounts = {};
  for (const r of rows) {
    const grants = staffGrants(r);
    accounts[String(r._id)] = { full: grants.includes("*"), keys: grants.includes("*") ? (r.role === "blog" ? BLOG_KEYS : ALL_KEYS) : grants, exact: r.permissionsSet === true };
  }
  res.json(new ApiResponse(200, { groups: STAFF_GROUPS, total: ALL_KEYS.length, blogTotal: BLOG_KEYS.length, accounts }));
}

/** PUT /api/control/staff-permissions/:id { permissions: [key, ...] } sets exactly what the account may do. */
export async function saveStaff(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(400, "Invalid account.");
  const doc = await AdminUser.findOne({ _id: req.params.id, role: { $in: ["admin", "blog"] } });
  if (!doc) throw new ApiError(404, "Account not found.");
  const keys = cleanGrants(doc.role, req.body?.permissions);
  const before = staffGrants(doc);
  doc.permissions = keys;
  doc.permissionsSet = true;
  await doc.save();
  await audit(req, { action: "staff.permissions", entity: "admins", entityId: doc._id, summary: `Changed permissions for ${doc.name} (${keys.length} switches on)`, meta: { before: before.includes("*") ? "everything" : before, after: keys } });
  res.json(new ApiResponse(200, { keys }, "Permissions saved. They take effect on the next request."));
}
