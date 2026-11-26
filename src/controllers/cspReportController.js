import ErrorLog from "../models/ErrorLog.js";

/*
 * Browsers post here when the Content-Security-Policy blocks something on the site.
 * Each distinct problem is logged once per 6 hours, at most 200 a day, so a broken
 * page shows up in the control center without flooding it. Browser extensions are ignored.
 */
const seen = new Map();
const WINDOW_MS = 6 * 60 * 60 * 1000;
let day = "";
let todayCount = 0;

function originOf(value) {
  const text = String(value || "");
  if (!text) return "";
  if (/^(inline|eval|data|blob|wasm-eval|trusted-types-sink)$/i.test(text)) return text.toLowerCase();
  try {
    const url = new URL(text);
    return url.protocol === "data:" || url.protocol === "blob:" ? url.protocol.slice(0, -1) : url.origin;
  } catch {
    return text.slice(0, 80);
  }
}

function pathOf(value) {
  try {
    return new URL(String(value)).pathname.slice(0, 160);
  } catch {
    return "";
  }
}

/** Accepts both the old report-uri body and the Reporting API list. */
function readReports(body) {
  if (Array.isArray(body)) {
    return body.filter((r) => r && r.type === "csp-violation" && r.body).map((r) => ({
      directive: r.body.effectiveDirective || r.body.violatedDirective,
      blocked: r.body.blockedURL || r.body.blockedURI,
      page: r.body.documentURL || r.url,
      source: r.body.sourceFile,
      line: r.body.lineNumber,
      disposition: r.body.disposition,
    }));
  }
  const r = body?.["csp-report"];
  if (!r) return [];
  return [{
    directive: r["effective-directive"] || r["violated-directive"],
    blocked: r["blocked-uri"],
    page: r["document-uri"],
    source: r["source-file"],
    line: r["line-number"],
    disposition: r.disposition,
  }];
}

export function cspReport(req, res) {
  res.status(204).end();
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    todayCount = 0;
  }
  for (const report of readReports(req.body).slice(0, 5)) {
    const source = String(report.source || "");
    const blocked = String(report.blocked || "");
    if (/^(chrome|moz|safari|ms-browser)-extension:/i.test(source) || /^(chrome|moz|safari|ms-browser)-extension:/i.test(blocked)) continue;
    const directive = String(report.directive || "unknown").split(" ")[0].slice(0, 40);
    const blockedOrigin = originOf(blocked);
    const page = pathOf(report.page);
    const key = `${directive}|${blockedOrigin}|${page}`;
    if ((seen.get(key) || 0) > now - WINDOW_MS || todayCount >= 200) continue;
    seen.set(key, now);
    todayCount += 1;
    if (seen.size > 2000) {
      for (const [k, at] of seen) if (at < now - WINDOW_MS) seen.delete(k);
    }
    ErrorLog.create({
      kind: "csp",
      message: `Blocked by ${directive}: ${blockedOrigin || "unknown"}`.slice(0, 300),
      method: "GET",
      path: page,
      statusCode: 0,
      meta: {
        directive,
        blocked: blockedOrigin,
        source: originOf(source),
        line: Number(report.line) || undefined,
        reportOnly: report.disposition === "report",
      },
    }).catch(() => {});
  }
}
