import crypto from "node:crypto";

/** Time-based one-time passwords (RFC 6238, SHA-1, 6 digits, 30 seconds), compatible with Google Authenticator and similar apps. */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text) {
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of String(text).replace(/=+$/, "").toUpperCase()) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function codeAt(secret, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 15;
  const num = ((hmac[offset] & 127) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(num % 1_000_000).padStart(6, "0");
}

export function totpNow(secret, at = Date.now()) {
  return codeAt(secret, Math.floor(at / 30000));
}

/**
 * Returns the 30-second window number the code belongs to (the current one, or one either side for clock drift),
 * or null when the code is wrong. The window number lets a caller refuse a code that was already used.
 */
export function matchTotpStep(secret, code, at = Date.now()) {
  const given = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(given) || !secret) return null;
  const counter = Math.floor(at / 30000);
  for (const step of [-1, 0, 1]) {
    const expected = codeAt(secret, counter + step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given))) return counter + step;
  }
  return null;
}

export function verifyTotp(secret, code, at = Date.now()) {
  return matchTotpStep(secret, code, at) !== null;
}

export function otpauthUrl({ secret, account, issuer = "My Profile Live" }) {
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
