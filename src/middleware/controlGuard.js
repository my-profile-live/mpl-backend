import { ApiError } from "../utils/ApiError.js";
import { isAllowedOrigin } from "../config/origins.js";

/**
 * Only the developer (super admin) account gets through. Runs after `protect`, which has already
 * verified the token, the account and the server-side session.
 */
export function requireSuperAdmin(req, res, next) {
  if (req.user?.role !== "superadmin" || req.userDoc?.role !== "superadmin" || req.userDoc?.active === false) {
    throw new ApiError(403, "This area is for the developer account only.");
  }
  req.admin = req.userDoc;
  next();
}

/**
 * CSRF defence for every state-changing control-center request.
 * The token travels in the Authorization header (not a cookie), so a malicious site cannot make the browser
 * attach it. As a second layer a custom header is required, which cross-site forms cannot send, and a request
 * that carries an Origin must come from an allowed origin.
 */
export function csrfGuard(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.headers["x-requested-with"] !== "mpl-control") throw new ApiError(403, "Missing request header.");
  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) throw new ApiError(403, "This origin is not allowed.");
  next();
}

/** Keeps the private area out of search engines and caches, whatever the client does. */
export function privateHeaders(req, res, next) {
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  res.setHeader("Cache-Control", "no-store");
  next();
}
