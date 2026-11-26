import SiteSetting from "../models/SiteSetting.js";
import { decryptSecret, encryptSecret } from "./crypto.js";

/**
 * Runtime settings. Reads are served from memory (refreshed after every save and every minute),
 * so hot paths such as sending email or checking maintenance mode do not hit the database each time.
 */
const cache = new Map();
let loadedAt = 0;

export const DEFAULTS = {
  site: {
    siteName: "My Profile Live",
    tagline: "",
    logoUrl: "",
    faviconUrl: "",
    contactEmail: "",
    contactPhone: "",
    social: { x: "", instagram: "", facebook: "", youtube: "", linkedin: "" },
  },
  registration: { jobseekersOpen: true, companiesOpen: true, message: "Sign-ups are paused for now. Please try again soon." },
  maintenance: { enabled: false, message: "We are making improvements and will be back shortly.", eta: "" },
  seo: { titleSuffix: "", defaultOgImage: "", googleVerification: "", bingVerification: "", pages: {} },
  comingSoon: { pages: {}, features: {} },
  modules: { referrals: true, blog: true, blogManagers: true },
  permissions: { defaults: { jobseeker: {}, company: {} } },
  redirects: { rules: [] },
  sitemap: { extra: [], includeProfiles: true, includeBlog: true },
  robots: { custom: "" },
  system: { cacheVersion: 1 },
  announcement: { enabled: false, tone: "info", text: "", link: "" },
  email: {
    provider: "brevo",
    smtp: { host: "", port: 587, secure: false, user: "", fromEmail: "", fromName: "" },
    brevo: { senderEmail: "", senderName: "" },
    templates: {},
  },
  pricing: { extraLeads: null },
};

export async function refreshSettings() {
  const rows = await SiteSetting.find({}).lean();
  cache.clear();
  for (const row of rows) cache.set(row.key, { value: row.value || {}, secrets: row.secrets || {} });
  loadedAt = Date.now();
}

/** Returns the saved value merged over the defaults. */
export function getSetting(key) {
  const saved = cache.get(key)?.value || {};
  const base = DEFAULTS[key];
  if (!base || typeof base !== "object") return saved;
  const out = { ...base, ...saved };
  for (const [k, v] of Object.entries(base)) {
    if (v && typeof v === "object" && !Array.isArray(v) && saved[k] && typeof saved[k] === "object") out[k] = { ...v, ...saved[k] };
  }
  return out;
}

/** Decrypted secret, only for server-side use. Never send this to the browser. */
export function getSecret(key, name) {
  return decryptSecret(cache.get(key)?.secrets?.[name]);
}

export function hasSecret(key, name) {
  return Boolean(cache.get(key)?.secrets?.[name]);
}

export async function saveSetting(key, value, { secrets = {}, adminId = null } = {}) {
  const doc = (await SiteSetting.findOne({ key })) || new SiteSetting({ key });
  doc.value = value;
  const next = { ...(doc.secrets || {}) };
  for (const [name, plain] of Object.entries(secrets)) {
    if (plain === undefined) continue; // not sent: keep what is stored
    if (plain === null || plain === "") delete next[name];
    else next[name] = encryptSecret(plain);
  }
  doc.secrets = next;
  doc.markModified("secrets");
  doc.markModified("value");
  doc.updatedBy = adminId;
  await doc.save();
  await refreshSettings();
  return doc;
}

export async function startSettings() {
  await refreshSettings();
  setInterval(() => {
    refreshSettings().catch(() => {});
  }, 60_000).unref();
}

export const settingsLoadedAt = () => loadedAt;
