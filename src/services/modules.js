import { ApiError } from "../utils/ApiError.js";
import { getSetting } from "./settings.js";

/** True unless the developer switched this module off in the console (Launch controls > Modules). */
export function moduleOn(key) {
  return getSetting("modules")?.[key] !== false;
}

/** Blog managers only work on the blog, so they need both the Blog and the Blog managers module. */
export function blogManagersOn() {
  return moduleOn("blog") && moduleOn("blogManagers");
}

const OFF_MESSAGES = {
  referrals: "Refer & Earn is not available right now.",
  blog: "The blog is switched off right now.",
  blogManagers: "Blog manager access is switched off right now.",
};

export function moduleOffError(key) {
  return new ApiError(403, OFF_MESSAGES[key] || "This part of the site is switched off.", { code: "MODULE_OFF", module: key });
}

/**
 * Route guard. The developer (superadmin) is never blocked, so the console can still read the data.
 * Pass several keys when all of them must be on.
 */
export const requireModule = (...keys) => (req, res, next) => {
  if (req.user?.role === "superadmin") return next();
  const off = keys.find((key) => !moduleOn(key));
  if (off) throw moduleOffError(off);
  next();
};

/** Sign-in check for staff roles. Throws when a blog manager may not sign in. */
export function assertStaffSignInOpen(role) {
  if (role === "blog" && !blogManagersOn()) {
    throw new ApiError(403, "Blog manager sign-in is switched off right now. Please contact the site owner.", { code: "MODULE_OFF", module: moduleOn("blog") ? "blogManagers" : "blog" });
  }
}
