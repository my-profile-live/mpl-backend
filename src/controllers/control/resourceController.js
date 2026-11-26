import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import Trash from "../../models/Trash.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { audit } from "../../services/audit.js";
import { randomPassword } from "../../services/crypto.js";
import { RESOURCES, RESOURCE_GROUPS, resourceMeta } from "../../services/resourceDefs.js";
import { disableTwoFactor } from "../../services/twoFactor.js";
import { TWO_FACTOR_SELECT } from "../../models/twoFactorFields.js";
import { equalsWithDefault, withDefaults } from "../../services/schemaDefaults.js";

const STRONG_ADMIN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,72}$/;
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function def(name) {
  const d = RESOURCES[name];
  if (!d) throw new ApiError(404, "Unknown section.");
  return d;
}

function assertWritable(d, { allowDeleteOnly = false } = {}) {
  if (d.readOnly) throw new ApiError(403, "This section is read only.");
  if (d.deleteOnly && !allowDeleteOnly) throw new ApiError(403, "Records here can only be deleted.");
}

function assertId(id) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, "Invalid id.");
}

const hiddenSelect = (d) => (d.hidden || []).map((k) => `-${k}`).join(" ");

/** GET /api/control/resources: every section, grouped, with its field list. */
export async function catalog(req, res) {
  const groups = RESOURCE_GROUPS.map((g) => ({ label: g.label, items: g.keys.map(resourceMeta) }));
  res.json(new ApiResponse(200, { groups }));
}

function buildFilter(d, query) {
  const filter = { ...(d.baseFilter || {}) };
  const and = [];
  const q = String(query.search || "").trim().slice(0, 80);
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    const or = (d.search || []).map((field) => ({ [field]: rx }));
    if (mongoose.isValidObjectId(q)) or.push({ _id: q });
    if (or.length) and.push({ $or: or });
  }
  for (const flt of d.filters || []) {
    /* "f_" names: the input sanitiser removes query keys that contain a dot. */
    const raw = query[`f_${flt.key}`] ?? query[flt.key];
    if (raw === undefined || raw === "" || raw === "all") continue;
    const value = raw === "true" ? true : raw === "false" ? false : String(raw).slice(0, 60);
    /* Older rows can miss a field; the app treats a missing field as its default, so the filter does too. */
    and.push(equalsWithDefault(d.model, flt.key, value));
  }
  const from = query.from ? new Date(query.from) : null;
  const to = query.to ? new Date(query.to) : null;
  if (from && !Number.isNaN(from.getTime())) and.push({ createdAt: { $gte: from } });
  if (to && !Number.isNaN(to.getTime())) and.push({ createdAt: { $lte: new Date(to.getTime() + 24 * 60 * 60 * 1000 - 1) } });
  if (and.length) filter.$and = and;
  return filter;
}

function present(d, doc) {
  /* Missing fields are shown as the default the app uses, so the console shows what people actually get. */
  const row = { ...withDefaults(d.model, doc, d.hidden || []), id: String(doc._id) };
  delete row._id;
  delete row.__v;
  row._title = d.title ? d.title(doc) : row.id;
  row._subtitle = d.subtitle ? d.subtitle(doc) : "";
  return row;
}

/** GET /api/control/resources/:name?search=&page=&limit=&sort=&f_status=… */
export async function list(req, res) {
  const d = def(req.params.name);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
  const sortable = new Set([...(d.columns || []), "createdAt"]);
  const sortKey = String(req.query.sort || "-createdAt");
  const key = sortKey.replace(/^-/, "");
  const sort = sortable.has(key) ? { [key]: sortKey.startsWith("-") ? -1 : 1, _id: -1 } : { createdAt: -1, _id: -1 };
  const filter = buildFilter(d, req.query);
  const [total, rows] = await Promise.all([
    d.model.countDocuments(filter),
    d.model.find(filter).select(hiddenSelect(d)).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
  ]);
  res.json(new ApiResponse(200, { results: rows.map((r) => present(d, r)), total, page, pages: Math.max(1, Math.ceil(total / limit)), limit }));
}

/** GET /api/control/resources/:name/:id */
export async function getOne(req, res) {
  const d = def(req.params.name);
  assertId(req.params.id);
  const doc = await d.model.findOne({ _id: req.params.id, ...(d.baseFilter || {}) }).select(hiddenSelect(d)).lean();
  if (!doc) throw new ApiError(404, "Record not found.");
  res.json(new ApiResponse(200, present(d, doc)));
}

/* ── turning form values into model values ── */
function coerce(field, value) {
  if (value === undefined) return undefined;
  switch (field.type) {
    case "number": {
      if (value === "" || value === null) return undefined;
      const n = Number(value);
      if (!Number.isFinite(n)) throw new ApiError(400, `${field.label} must be a number.`);
      return n;
    }
    case "boolean":
      return value === true || value === "true" || value === 1 || value === "1";
    case "date":
    case "datetime": {
      if (value === "" || value === null) return null;
      const dt = new Date(value);
      if (Number.isNaN(dt.getTime())) throw new ApiError(400, `${field.label} is not a valid date.`);
      return dt;
    }
    case "tags": {
      const list = Array.isArray(value) ? value : String(value || "").split(",");
      return list.map((v) => String(v).trim()).filter(Boolean).slice(0, 100);
    }
    case "json": {
      if (typeof value === "string") {
        if (!value.trim()) return [];
        try {
          return JSON.parse(value);
        } catch {
          throw new ApiError(400, `${field.label} is not valid JSON.`);
        }
      }
      return value;
    }
    case "select":
      return value === "" || value === null ? undefined : String(value);
    default:
      return value === null ? "" : String(value).slice(0, 5000);
  }
}

function pickFields(d, body, { creating }) {
  const out = {};
  for (const field of d.fields) {
    if (field.type === "password") continue;
    if (field.createOnly && !creating) continue;
    if (!(field.key in (body || {}))) continue;
    const value = coerce(field, body[field.key]);
    const banned = d.forbidden?.[field.key];
    if (banned && banned.includes(value)) throw new ApiError(403, "That value cannot be set here.");
    if (value === undefined && field.type !== "number") continue;
    out[field.key] = value;
  }
  return out;
}

function checkPassword(d, password) {
  const text = String(password || "");
  if (d.strongPassword) {
    if (!STRONG_ADMIN.test(text)) throw new ApiError(400, "Use at least 10 characters with an uppercase letter, a lowercase letter, a number and a symbol.");
  } else if (text.length < 8 || text.length > 72) {
    throw new ApiError(400, "The password must be 8 to 72 characters.");
  }
  return text;
}

/** Runs the admin desk's own create or update code and records it in the audit log. */
function runHandler(req, res, d, verb, fn) {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode < 400) {
      const id = req.params.id || body?.data?.affiliate?._id || body?.data?.coupon?._id || "";
      audit(req, { action: `${req.params.name}.${verb}`, entity: req.params.name, entityId: id, summary: `${verb === "create" ? "Created" : "Edited"} ${d.singular}`, meta: { fields: Object.keys(req.body || {}) } });
    }
    return json(body);
  };
  return fn(req, res);
}

/** POST /api/control/resources/:name */
export async function create(req, res) {
  const d = def(req.params.name);
  assertWritable(d);
  if (d.handlers?.create) return runHandler(req, res, d, "create", d.handlers.create);
  const values = pickFields(d, req.body, { creating: true });
  for (const field of d.fields) {
    if (field.required && field.type !== "password" && (values[field.key] === undefined || values[field.key] === "")) {
      throw new ApiError(400, `${field.label} is required.`);
    }
  }
  if (d.createDefaults) Object.assign(values, d.createDefaults);
  if (d.passwordField) values[d.passwordField] = await bcrypt.hash(checkPassword(d, req.body?.password), 10);
  const doc = await d.model.create(values);
  await audit(req, { action: `${req.params.name}.create`, entity: req.params.name, entityId: doc._id, summary: `Created ${d.singular}: ${d.title ? d.title(doc) : doc._id}`, meta: { fields: Object.keys(values) } });
  const fresh = await d.model.findById(doc._id).select(hiddenSelect(d)).lean();
  res.status(201).json(new ApiResponse(201, present(d, fresh), `${d.singular[0].toUpperCase()}${d.singular.slice(1)} created.`));
}

/** PATCH /api/control/resources/:name/:id */
export async function update(req, res) {
  const d = def(req.params.name);
  assertWritable(d);
  assertId(req.params.id);
  if (d.handlers?.update) return runHandler(req, res, d, "update", d.handlers.update);
  const doc = await d.model.findOne({ _id: req.params.id, ...(d.baseFilter || {}) });
  if (!doc) throw new ApiError(404, "Record not found.");
  const values = pickFields(d, req.body, { creating: false });
  const changed = {};
  for (const [key, value] of Object.entries(values)) {
    const before = doc.get(key);
    const same = JSON.stringify(before ?? null) === JSON.stringify(value ?? null);
    if (same) continue;
    changed[key] = [before instanceof Date ? before.toISOString() : Array.isArray(before) ? `[${before.length} items]` : before, value instanceof Date ? value.toISOString() : Array.isArray(value) ? `[${value.length} items]` : value];
    doc.set(key, value);
  }
  if (!Object.keys(changed).length) return res.json(new ApiResponse(200, present(d, doc.toObject()), "Nothing changed."));
  d.beforeSave?.(doc, changed);
  await doc.save();
  await audit(req, { action: `${req.params.name}.update`, entity: req.params.name, entityId: doc._id, summary: `Edited ${d.singular}: ${d.title ? d.title(doc) : doc._id}`, meta: { changed } });
  const fresh = await d.model.findById(doc._id).select(hiddenSelect(d)).lean();
  res.json(new ApiResponse(200, present(d, fresh), "Saved."));
}

/** POST /api/control/resources/:name/:id/status { action: "suspend" | "activate" } */
export async function setStatus(req, res) {
  const d = def(req.params.name);
  assertWritable(d);
  assertId(req.params.id);
  const patch = d.statusActions?.[req.body?.action];
  if (!patch) throw new ApiError(400, "Unknown action.");
  const result = await d.model.updateOne({ _id: req.params.id, ...(d.baseFilter || {}) }, { $set: patch });
  if (!result.matchedCount) throw new ApiError(404, "Record not found.");
  await audit(req, { action: `${req.params.name}.${req.body.action}`, entity: req.params.name, entityId: req.params.id, summary: `${req.body.action === "suspend" ? "Suspended" : "Activated"} ${d.singular}`, meta: patch });
  res.json(new ApiResponse(200, null, req.body.action === "suspend" ? "Suspended." : "Activated."));
}

/** POST /api/control/resources/:name/:id/reset-password { newPassword? } */
export async function resetPassword(req, res) {
  const d = def(req.params.name);
  assertWritable(d);
  assertId(req.params.id);
  if (!d.passwordField) throw new ApiError(400, "This section has no passwords.");
  const doc = await d.model.findOne({ _id: req.params.id, ...(d.baseFilter || {}) });
  if (!doc) throw new ApiError(404, "Record not found.");
  const generated = !req.body?.newPassword;
  const password = generated ? randomPassword(16) : checkPassword(d, req.body.newPassword);
  doc.set(d.passwordField, await bcrypt.hash(password, 10));
  doc.passwordChangedAt = new Date(); // signs the person out everywhere
  await doc.save();
  await audit(req, { action: `${req.params.name}.reset_password`, entity: req.params.name, entityId: doc._id, summary: `Reset password for ${d.singular}: ${d.title ? d.title(doc) : doc._id}` });
  res.json(new ApiResponse(200, generated ? { password } : null, generated ? "A new password was made. It is shown only once." : "Password changed."));
}

/** POST /api/control/resources/:name/:id/reset-2fa for someone who lost their phone and recovery codes. */
export async function resetTwoFactor(req, res) {
  const d = def(req.params.name);
  assertId(req.params.id);
  if (!d.twoFactor) throw new ApiError(400, "This section has no two-factor login.");
  const doc = await d.model.findOne({ _id: req.params.id, ...(d.baseFilter || {}) });
  if (!doc) throw new ApiError(404, "Record not found.");
  if (!doc.totpEnabled) throw new ApiError(400, "Two-factor login is not on for this account.");
  await disableTwoFactor(d.model, doc._id);
  await audit(req, { action: `${req.params.name}.reset_2fa`, entity: req.params.name, entityId: doc._id, summary: `Turned off two-factor login for ${d.singular}: ${d.title ? d.title(doc) : doc._id}` });
  res.json(new ApiResponse(200, null, "Two-factor login is off for this account. They can sign in with their password and set it up again."));
}

async function removeOne(req, d, name, id) {
  /* The recycle-bin copy keeps the password hash and two-factor secrets, so a restored account works as before. */
  const doc = await d.model.findOne({ _id: id, ...(d.baseFilter || {}) }).select(`+passwordHash ${TWO_FACTOR_SELECT}`).lean();
  if (!doc) return false;
  await Trash.create({ resource: name, docId: String(doc._id), label: d.title ? d.title(doc) : String(doc._id), data: doc, deletedBy: req.admin._id });
  await d.cascade?.(doc);
  await d.model.deleteOne({ _id: id });
  await audit(req, { action: `${name}.delete`, entity: name, entityId: id, summary: `Deleted ${d.singular}: ${d.title ? d.title(doc) : id}` });
  return true;
}

/** DELETE /api/control/resources/:name/:id   body { confirm: "DELETE" } */
export async function remove(req, res) {
  const d = def(req.params.name);
  assertWritable(d, { allowDeleteOnly: true });
  assertId(req.params.id);
  if (req.body?.confirm !== "DELETE") throw new ApiError(400, 'Send confirm: "DELETE" to delete.');
  if (!(await removeOne(req, d, req.params.name, req.params.id))) throw new ApiError(404, "Record not found.");
  res.json(new ApiResponse(200, null, "Deleted. It stays in the recycle bin for 30 days."));
}

/** POST /api/control/resources/:name/bulk { ids, action } where action is suspend, activate or delete (delete needs confirm). */
export async function bulk(req, res) {
  const d = def(req.params.name);
  assertWritable(d, { allowDeleteOnly: true });
  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))].filter((id) => mongoose.isValidObjectId(id)).slice(0, 200);
  if (!ids.length) throw new ApiError(400, "Select at least one record.");
  const action = req.body?.action;
  let done = 0;
  if (action === "delete") {
    if (req.body?.confirm !== "DELETE") throw new ApiError(400, 'Send confirm: "DELETE" to delete.');
    for (const id of ids) if (await removeOne(req, d, req.params.name, id)) done += 1;
  } else {
    const patch = d.statusActions?.[action];
    if (!patch) throw new ApiError(400, "Unknown action.");
    const result = await d.model.updateMany({ _id: { $in: ids }, ...(d.baseFilter || {}) }, { $set: patch });
    done = result.modifiedCount;
    await audit(req, { action: `${req.params.name}.bulk_${action}`, entity: req.params.name, summary: `${action} ${done} ${d.label.toLowerCase()}`, meta: { count: done } });
  }
  res.json(new ApiResponse(200, { done }, `${done} record${done === 1 ? "" : "s"} updated.`));
}

const csvCell = (value) => {
  let text = value == null ? "" : value instanceof Date ? value.toISOString() : typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** GET /api/control/resources/:name/export */
export async function exportCsv(req, res) {
  const d = def(req.params.name);
  const rows = await d.model.find(buildFilter(d, req.query)).select(hiddenSelect(d)).sort({ createdAt: -1 }).limit(5000).lean();
  const columns = ["_id", ...(d.columns || [])];
  const body = [columns.join(","), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(","))].join("\n");
  await audit(req, { action: `${req.params.name}.export`, entity: req.params.name, summary: `Exported ${rows.length} ${d.label.toLowerCase()}` });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${req.params.name}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${body}`);
}

/** GET /api/control/trash */
export async function listTrash(req, res) {
  const rows = await Trash.find({ restoredAt: null }).select("-data").sort({ createdAt: -1 }).limit(200).lean();
  res.json(new ApiResponse(200, { results: rows.map((r) => ({ id: String(r._id), resource: r.resource, label: r.label, deletedAt: r.createdAt, expiresAt: r.expiresAt })) }));
}

/** POST /api/control/trash/:id/restore */
export async function restoreTrash(req, res) {
  assertId(req.params.id);
  const item = await Trash.findOne({ _id: req.params.id, restoredAt: null });
  if (!item) throw new ApiError(404, "Nothing to restore.");
  const d = RESOURCES[item.resource];
  if (!d) throw new ApiError(400, "This section no longer exists.");
  if (await d.model.exists({ _id: item.docId })) throw new ApiError(409, "A record with this id already exists.");
  try {
    await d.model.collection.insertOne({ ...item.data, _id: new mongoose.Types.ObjectId(item.docId) });
  } catch (err) {
    if (err?.code === 11000) throw new ApiError(409, "Cannot restore: another record now uses the same email, mobile or code.");
    throw err;
  }
  item.restoredAt = new Date();
  await item.save();
  await audit(req, { action: `${item.resource}.restore`, entity: item.resource, entityId: item.docId, summary: `Restored ${d.singular}: ${item.label}` });
  res.json(new ApiResponse(200, null, "Restored. Activity history that was deleted with it is not brought back."));
}
