/**
 * In-memory request metrics for the health dashboard: one bucket per minute for the last 3 hours,
 * a short list of recent failed requests, and failed or slow database commands.
 * It resets when the server restarts; the health job saves a reading every few minutes to keep the trend.
 */
const BUCKETS = 180;
const buckets = new Map(); // minute -> { requests, errors, clientErrors, rateLimited, totalMs }
const failedRequests = [];
const dbIssues = [];
const startedAt = Date.now();

const minuteOf = (t = Date.now()) => Math.floor(t / 60000);

function bucket(min) {
  let b = buckets.get(min);
  if (!b) {
    b = { requests: 0, errors: 0, clientErrors: 0, rateLimited: 0, totalMs: 0 };
    buckets.set(min, b);
    for (const key of buckets.keys()) if (key < min - BUCKETS) buckets.delete(key);
  }
  return b;
}

export function requestMetrics(req, res, next) {
  const t0 = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const b = bucket(minuteOf());
    b.requests += 1;
    b.totalMs += ms;
    if (res.statusCode >= 500) b.errors += 1;
    else if (res.statusCode === 429) b.rateLimited += 1;
    else if (res.statusCode >= 400) b.clientErrors += 1;
    if (res.statusCode >= 500 || res.statusCode === 429) {
      failedRequests.unshift({ at: new Date(), method: req.method, path: String(req.originalUrl || req.url).split("?")[0].slice(0, 120), status: res.statusCode, ms: Math.round(ms) });
      if (failedRequests.length > 100) failedRequests.pop();
    }
  });
  next();
}

export function recordDbIssue(issue) {
  dbIssues.unshift({ at: new Date(), ...issue });
  if (dbIssues.length > 100) dbIssues.pop();
}

export function windowStats(minutes = 5) {
  const now = minuteOf();
  const total = { requests: 0, errors: 0, clientErrors: 0, rateLimited: 0, totalMs: 0 };
  for (let m = now - minutes + 1; m <= now; m += 1) {
    const b = buckets.get(m);
    if (!b) continue;
    for (const k of Object.keys(total)) total[k] += b[k];
  }
  return { ...total, avgMs: total.requests ? Math.round(total.totalMs / total.requests) : 0 };
}

/** Per-minute series for charts, oldest first. */
export function series(minutes = 60) {
  const now = minuteOf();
  const out = [];
  for (let m = now - minutes + 1; m <= now; m += 1) {
    const b = buckets.get(m) || { requests: 0, errors: 0, clientErrors: 0, rateLimited: 0, totalMs: 0 };
    out.push({ t: m * 60000, requests: b.requests, errors: b.errors, rateLimited: b.rateLimited, avgMs: b.requests ? Math.round(b.totalMs / b.requests) : 0 });
  }
  return out;
}

export const recentFailedRequests = () => failedRequests.slice(0, 50);
export const recentDbIssues = () => dbIssues.slice(0, 50);
export const uptimeSeconds = () => Math.round((Date.now() - startedAt) / 1000);
