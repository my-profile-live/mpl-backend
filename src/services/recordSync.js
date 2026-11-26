import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { saveSetting } from "./settings.js";

/*
 * Record sync: older records were saved before some fields existed (an admin without a role,
 * a user without a status...). Mongoose fills those gaps with the default whenever it loads a
 * record, so the app and the admin panel already treat them as set. Database queries do not,
 * so the console's lists, filters and counts could miss them.
 *
 * This writes the same defaults into the database, so every screen agrees. It only fills fields
 * that are missing. It never changes a value that is there, and never touches:
 *   - fields with a unique index (filling them could clash),
 *   - defaults made per record (ids, codes, dates), which would invent data,
 *   - log collections.
 * Runs once when the server starts and from the console (System > Record sync).
 */

const SKIP_MODELS = new Set(["Trash", "AuditLog", "ErrorLog", "EmailLog", "HealthSnapshot", "LoginHistory", "ControlSession"]);
const MODELS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "models");

let lastReport = null;
let running = null;

async function loadAllModels() {
  for (const file of fs.readdirSync(MODELS_DIR)) {
    if (!file.endsWith(".js")) continue;
    try {
      await import(pathToFileURL(path.join(MODELS_DIR, file)).href);
    } catch {
      /* a helper file that is not a model */
    }
  }
}

/** The value Mongoose would fill in, or undefined when this path should be left alone. */
function fillValue(schemaType) {
  if (schemaType.$isSingleNested || schemaType.$isMongooseDocumentArray) return undefined;
  const d = schemaType.defaultValue;
  if (d === undefined) return undefined;
  if (typeof d === "function") {
    /* Arrays default to an empty list. Any other function makes a value per record (an id, a code, a date): leave it. */
    if (!schemaType.$isMongooseArray) return undefined;
    return [];
  }
  if (d instanceof Date) return undefined;
  if (d !== null && typeof d === "object") return JSON.parse(JSON.stringify(d));
  return d;
}

function uniquePaths(schema) {
  const out = new Set();
  schema.eachPath((p, t) => {
    if (t?.options?.unique) out.add(p);
  });
  for (const [fields, options] of schema.indexes()) {
    if (options?.unique) for (const f of Object.keys(fields)) out.add(f);
  }
  return out;
}

/** Fill the field only where it is missing and every parent object is an object (or missing). */
function missingFilter(p) {
  const filter = { [p]: { $exists: false } };
  const parts = p.split(".");
  for (let i = 1; i < parts.length; i += 1) {
    filter[parts.slice(0, i).join(".")] = { $not: { $type: ["null", "string", "number", "bool", "array", "date", "objectId"] } };
  }
  return filter;
}

function fieldsToFill(model) {
  const skip = uniquePaths(model.schema);
  const out = [];
  model.schema.eachPath((p, t) => {
    if (p === "_id" || p === "__v" || p === "createdAt" || p === "updatedAt" || skip.has(p)) return;
    const value = fillValue(t);
    if (value === undefined) return;
    out.push([p, value]);
  });
  return out;
}

async function run({ reason, adminId }) {
  const started = Date.now();
  await loadAllModels();
  const collections = [];
  const errors = [];
  let total = 0;
  for (const name of mongoose.modelNames().sort()) {
    if (SKIP_MODELS.has(name)) continue;
    const model = mongoose.model(name);
    const fields = fieldsToFill(model);
    if (!fields.length) continue;
    /* One quick check first, so collections with nothing missing cost a single query. */
    const anyMissing = await model.collection.countDocuments({ $or: fields.map(([p]) => missingFilter(p)) }, { limit: 1 });
    if (!anyMissing) continue;
    const filled = {};
    for (const [p, value] of fields) {
      try {
        const r = await model.collection.updateMany(missingFilter(p), { $set: { [p]: value } });
        if (r.modifiedCount) {
          filled[p] = r.modifiedCount;
          total += r.modifiedCount;
        }
      } catch (err) {
        errors.push(`${name}.${p}: ${String(err.message).slice(0, 120)}`);
      }
    }
    if (Object.keys(filled).length) collections.push({ model: name, fields: filled });
  }
  const report = { ranAt: new Date().toISOString(), reason, ms: Date.now() - started, filled: total, collections, errors: errors.slice(0, 20) };
  lastReport = report;
  await saveSetting("recordSync", report, { adminId }).catch(() => {});
  if (total || errors.length) console.log(`[record-sync] filled ${total} missing field value(s) in ${collections.length} collection(s)${errors.length ? `, ${errors.length} error(s)` : ""} (${reason}).`);
  return report;
}

/** Runs the sync. Concurrent calls share one run. */
export function syncRecords({ reason = "manual", adminId = null } = {}) {
  if (!running) running = run({ reason, adminId }).finally(() => { running = null; });
  return running;
}

/** What still needs filling, without changing anything. */
export async function pendingRecordSync() {
  await loadAllModels();
  const rows = [];
  for (const name of mongoose.modelNames().sort()) {
    if (SKIP_MODELS.has(name)) continue;
    const model = mongoose.model(name);
    const fields = {};
    for (const [p] of fieldsToFill(model)) {
      const n = await model.collection.countDocuments(missingFilter(p));
      if (n) fields[p] = n;
    }
    if (Object.keys(fields).length) rows.push({ model: name, fields });
  }
  return rows;
}

export function lastRecordSync() {
  return lastReport;
}
