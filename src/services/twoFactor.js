import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import QRCode from "qrcode";
import { ApiError } from "../utils/ApiError.js";
import { signToken, verifyToken } from "../utils/jwt.js";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { generateTotpSecret, matchTotpStep, otpauthUrl } from "./totp.js";

const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const CHALLENGE_MINUTES = 5;

export const hashRecoveryCode = (code) => crypto.createHash("sha256").update(normaliseCode(code)).digest("hex");

/** Spaces are ignored and a recovery code typed without its dash is accepted. */
function normaliseCode(code) {
  const compact = String(code || "").toLowerCase().replace(/[\s-]/g, "");
  return /^[0-9a-f]{12}$/.test(compact) ? `${compact.slice(0, 6)}-${compact.slice(6)}` : compact;
}

export function makeRecoveryCodes() {
  const codes = Array.from({ length: 8 }, () => `${crypto.randomBytes(3).toString("hex")}-${crypto.randomBytes(3).toString("hex")}`);
  return { codes, hashes: codes.map(hashRecoveryCode) };
}

/** The QR code is drawn on this server, so the secret is never sent to an outside service. */
export async function setupDetails(secret, account, issuer = "My Profile Live") {
  const url = otpauthUrl({ secret, account, issuer });
  const qr = await QRCode.toDataURL(url, { errorCorrectionLevel: "M", margin: 2, width: 264 });
  return { secret, otpauthUrl: url, qr };
}

/** Makes a new secret and keeps it as "pending" until the first code from the app proves it was scanned. */
export async function startSetup(doc, account, issuer) {
  const secret = generateTotpSecret();
  await doc.constructor.updateOne({ _id: doc._id }, { $set: { totpPendingEnc: encryptSecret(secret) } });
  return setupDetails(secret, account, issuer);
}

/** Turns two-factor on once the pending secret's code checks out. Returns the one-time recovery codes. */
export async function finishSetup(doc, code) {
  const secret = decryptSecret(doc.totpPendingEnc);
  if (!secret) throw new ApiError(400, "Start the setup again, then scan the new QR code.");
  const step = matchTotpStep(secret, code);
  if (step === null) throw new ApiError(400, "That code is not right. Check that your phone's time is set automatically and try the newest code.");
  const { codes, hashes } = makeRecoveryCodes();
  await doc.constructor.updateOne(
    { _id: doc._id },
    { $set: { totpSecretEnc: doc.totpPendingEnc, totpPendingEnc: null, totpEnabled: true, recoveryCodeHashes: hashes, totpLastStep: step, twoFactorFails: 0, twoFactorLockedUntil: null } }
  );
  return codes;
}

export async function disableTwoFactor(Model, id) {
  await Model.updateOne(
    { _id: id },
    { $set: { totpEnabled: false, totpSecretEnc: null, totpPendingEnc: null, recoveryCodeHashes: [], totpLastStep: 0, twoFactorFails: 0, twoFactorLockedUntil: null } }
  );
}

/**
 * Checks an authenticator or recovery code for a document loaded with TWO_FACTOR_SELECT.
 * Each code works once, and five wrong codes lock this step for 15 minutes.
 */
export async function checkSecondFactor(doc, code) {
  const Model = doc.constructor;
  if (doc.twoFactorLockedUntil && doc.twoFactorLockedUntil > new Date()) {
    throw new ApiError(429, "Too many wrong codes. Please wait a few minutes and try again.");
  }
  const clean = normaliseCode(code);
  const secret = decryptSecret(doc.totpSecretEnc);
  const step = secret ? matchTotpStep(secret, clean) : null;
  if (step !== null) {
    /* Accept only a newer window than the last one used (and only once, even with two requests at the same moment). */
    const result = await Model.updateOne(
      { _id: doc._id, $or: [{ totpLastStep: { $lt: step } }, { totpLastStep: null }] },
      { $set: { totpLastStep: step, twoFactorFails: 0, twoFactorLockedUntil: null } }
    );
    if (result.modifiedCount) return { ok: true, usedRecovery: false };
    return { ok: false, message: "That code was already used. Wait for your app to show a new one." };
  }
  const hash = hashRecoveryCode(clean);
  if ((doc.recoveryCodeHashes || []).includes(hash)) {
    const result = await Model.updateOne({ _id: doc._id, recoveryCodeHashes: hash }, { $pull: { recoveryCodeHashes: hash }, $set: { twoFactorFails: 0 } });
    if (result.modifiedCount) return { ok: true, usedRecovery: true };
  }
  const after = await Model.findByIdAndUpdate(doc._id, { $inc: { twoFactorFails: 1 } }, { new: true }).select("+twoFactorFails");
  if ((after?.twoFactorFails || 0) >= MAX_FAILS) {
    await Model.updateOne({ _id: doc._id }, { $set: { twoFactorLockedUntil: new Date(Date.now() + LOCK_MS), twoFactorFails: 0 } });
  }
  return { ok: false, message: "That code is not right." };
}

export async function checkPassword(doc, password) {
  /* 400, not 401: a wrong password on a signed-in screen must not sign the person out. */
  if (!doc.passwordHash || !(await bcrypt.compare(String(password || ""), doc.passwordHash))) {
    throw new ApiError(400, "Your password is not correct.");
  }
}

/**
 * After the password (or mobile code) is right but before the second factor: a short-lived ticket.
 * It carries no role, so it cannot be used as a login token anywhere.
 */
export function twoFactorChallenge(userType, doc) {
  return {
    twoFactorRequired: true,
    challenge: signToken({ purpose: "2fa", uid: String(doc._id), ut: userType }, `${CHALLENGE_MINUTES}m`),
  };
}

export function readChallenge(token) {
  try {
    const payload = verifyToken(String(token || ""));
    if (payload.purpose === "2fa" && payload.uid && payload.ut) return payload;
  } catch {
    /* expired or tampered */
  }
  throw new ApiError(400, "Your sign-in timed out. Please enter your password again.", { code: "CHALLENGE_EXPIRED" });
}
