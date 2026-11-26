/*
 * Schema defaults, read-only.
 * Older records can miss fields that were added later (an admin without a role, an account
 * without a status). The app loads records through Mongoose, which fills those gaps with the
 * default, so the app already treats them as set. The console reads raw rows, so it uses these
 * helpers to show and filter the same values, without writing anything to the database.
 */

/** The default Mongoose would fill in, or undefined when it is made per record (ids, dates) or absent. */
export function constantDefault(schemaType) {
  if (!schemaType || schemaType.$isSingleNested || schemaType.$isMongooseDocumentArray) return undefined;
  const d = schemaType.defaultValue;
  if (d === undefined) return undefined;
  if (typeof d === "function") return schemaType.$isMongooseArray ? [] : undefined;
  if (d instanceof Date) return undefined;
  if (d !== null && typeof d === "object") return JSON.parse(JSON.stringify(d));
  return d;
}

const cache = new WeakMap();

/** Top-level fields with a fixed default: [[path, value], ...]. */
export function topLevelDefaults(model) {
  if (cache.has(model)) return cache.get(model);
  const out = [];
  model.schema.eachPath((p, t) => {
    if (p.includes(".") || p === "_id" || p === "__v") return;
    const value = constantDefault(t);
    if (value !== undefined) out.push([p, value]);
  });
  cache.set(model, out);
  return out;
}

/** A raw row with missing fields shown as their default. `skip` lists fields that must stay out (hidden). */
export function withDefaults(model, row, skip = []) {
  const hidden = new Set(skip);
  const out = { ...row };
  for (const [p, value] of topLevelDefaults(model)) {
    if (out[p] === undefined && !hidden.has(p)) out[p] = Array.isArray(value) ? [] : value;
  }
  return out;
}

/** A filter for `field = value` that also matches rows where the field is missing and the default is that value. */
export function equalsWithDefault(model, field, value) {
  const def = topLevelDefaults(model).find(([p]) => p === field);
  if (def && def[1] === value) return { $or: [{ [field]: value }, { [field]: { $exists: false } }] };
  return { [field]: value };
}
