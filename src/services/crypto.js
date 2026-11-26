import crypto from "node:crypto";

/** AES-256-GCM for secrets kept in the database (SMTP password, API keys, 2FA secret). */
function key() {
  const raw = process.env.SETTINGS_ENCRYPTION_KEY || process.env.JWT_SECRET || "";
  if (!raw) throw new Error("No encryption key available. Set SETTINGS_ENCRYPTION_KEY or JWT_SECRET.");
  return crypto.createHash("sha256").update(`mpl-secrets:${raw}`).digest();
}

export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${data.toString("base64")}`;
}

/** Returns "" when the value is missing or cannot be decrypted (for example after the key changed). */
export function decryptSecret(payload) {
  try {
    const [version, iv, tag, data] = String(payload || "").split(":");
    if (version !== "v1" || !iv || !tag || !data) return "";
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

/** Shows only that a secret exists. */
export const maskSecret = (payload) => (payload ? "••••••••" : "");

export function randomPassword(length = 20) {
  const sets = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "!@#$%^&*-_=+"];
  const all = sets.join("");
  const chars = sets.map((s) => s[crypto.randomInt(s.length)]);
  while (chars.length < length) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
