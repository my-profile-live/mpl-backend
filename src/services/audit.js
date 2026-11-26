import AuditLog from "../models/AuditLog.js";

const SENSITIVE = /pass|secret|token|hash|key|otp|code|authorization/i;

/** Copies a value for the audit log with anything secret-looking removed and long text shortened. */
export function scrub(value, depth = 0) {
  if (value == null || depth > 4) return value == null ? value : "[…]";
  if (Array.isArray(value)) return value.slice(0, 30).map((v) => scrub(v, depth + 1));
  if (value instanceof Date) return value;
  if (typeof value === "object") {
    if (typeof value.toObject === "function") value = value.toObject();
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 60)) out[k] = SENSITIVE.test(k) ? "[hidden]" : scrub(v, depth + 1);
    return out;
  }
  if (typeof value === "string") return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  return value;
}

export function clientIp(req) {
  return String(req?.ip || req?.socket?.remoteAddress || "").replace(/^::ffff:/, "");
}

/** Records a control-center action. Never throws, so a logging problem cannot break the action itself. */
export async function audit(req, { action, entity = "", entityId = "", summary = "", meta = null, status = "success", actor = null }) {
  try {
    const who = actor || req?.admin || null;
    await AuditLog.create({
      actor: who?._id || null,
      actorEmail: who?.email || "",
      actorRole: who?.role || "",
      action,
      entity,
      entityId: entityId ? String(entityId) : "",
      summary: String(summary || "").slice(0, 300),
      meta: meta ? scrub(meta) : null,
      status,
      ip: clientIp(req),
      userAgent: String(req?.headers?.["user-agent"] || "").slice(0, 200),
    });
  } catch (err) {
    console.error("[audit] could not write:", err.message);
  }
}
