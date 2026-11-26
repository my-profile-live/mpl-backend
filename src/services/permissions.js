import { ApiError } from "../utils/ApiError.js";
import { getSetting } from "./settings.js";

/**
 * What a job seeker or company account is allowed to do. Each permission is on unless it has been switched off,
 * either for everyone of that type (defaults) or for one account (override). An account override always wins.
 */
export const PERMISSIONS = {
  jobseeker: [
    { key: "profileEdit", label: "Edit profile", description: "Change profile details, photo and resume." },
    { key: "shareProfile", label: "Share public profile", description: "Create and use the public share link." },
    { key: "referral", label: "Refer & Earn", description: "Referral code, link, history and wallet page." },
    { key: "walletSpend", label: "Spend wallet money", description: "Use earned wallet money when buying a plan." },
    { key: "planPurchase", label: "Buy plans", description: "Start or upgrade a plan." },
    { key: "extraCredits", label: "Buy extra credits", description: "Top up credits on top of a plan." },
    { key: "searchable", label: "Appear to companies", description: "Show the profile in company searches.", perUserOnly: true },
  ],
  company: [
    { key: "profileEdit", label: "Edit company profile", description: "Change company details and logo." },
    { key: "candidateSearch", label: "Browse candidates", description: "Search and open candidate profiles." },
    { key: "unlockContacts", label: "Unlock contacts", description: "Use a lead to reveal a candidate's phone and email." },
    { key: "saveShortlist", label: "Save and shortlist", description: "Save candidates and build shortlists." },
    { key: "planPurchase", label: "Buy plans", description: "Start or upgrade a plan." },
    { key: "extraCredits", label: "Buy extra leads", description: "Top up leads on top of a plan." },
  ],
};

export const permissionKeys = (type) => (PERMISSIONS[type] || []).map((p) => p.key);

/** The effective answer for one account. */
export function hasPermission(userType, doc, key) {
  const own = doc?.permissionOverrides?.[key];
  if (typeof own === "boolean") return own;
  const def = getSetting("permissions").defaults?.[userType]?.[key];
  return def !== false;
}

export function effectivePermissions(userType, doc) {
  return Object.fromEntries(permissionKeys(userType).map((k) => [k, hasPermission(userType, doc, k)]));
}

/** Route guard. Runs after `protect`. */
export const requirePermission = (key) => (req, res, next) => {
  if (hasPermission(req.user?.role, req.userDoc, key)) return next();
  throw new ApiError(403, "Your account does not have permission to do this. Please contact support.", { code: "PERMISSION_DENIED", permission: key });
};
