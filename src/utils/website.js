import { z } from "zod";

export const WEBSITE_ERROR = "Enter a valid website, for example www.yourcompany.com";

/**
 * Same rules as the website field in the app (src/utils/httpUrl.js).
 * Returns "" when empty, the address with https:// added when it was missing, or null when invalid.
 */
export function normalizeWebsite(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  let candidate = trimmed;
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(trimmed)) return null;
    candidate = `https://${trimmed.replace(/^\/+/, "")}`;
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const host = url.hostname;
    if (!host.includes(".") || host.startsWith(".") || host.endsWith(".")) return null;
  } catch {
    return null;
  }
  return candidate;
}

/** Optional website field for zod schemas: empty is allowed, https:// is added when missing. */
export function websiteField() {
  return z
    .string()
    .max(300, "Website is too long")
    .optional()
    .transform((value, ctx) => {
      const website = normalizeWebsite(value || "");
      if (website === null) {
        ctx.addIssue({ code: "custom", message: WEBSITE_ERROR });
        return z.NEVER;
      }
      return website;
    });
}
