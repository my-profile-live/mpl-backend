import { ApiError } from "../utils/ApiError.js";
import { getSetting } from "../services/settings.js";

/** True when a feature is not switched to "coming soon". */
export function featureOpen(key) {
  return getSetting("comingSoon").features?.[key]?.enabled !== true;
}

export function featureMessage(key) {
  return getSetting("comingSoon").features?.[key]?.message || "This feature is coming soon.";
}

/** Blocks a route while its feature is marked "coming soon" in the control center. */
export const featureGate = (key) => (req, res, next) => {
  if (featureOpen(key)) return next();
  throw new ApiError(503, featureMessage(key), { code: "FEATURE_COMING_SOON", feature: key });
};
