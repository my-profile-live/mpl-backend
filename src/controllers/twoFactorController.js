import JobSeeker from "../models/JobSeeker.js";
import Company from "../models/Company.js";
import AdminUser from "../models/AdminUser.js";
import Affiliate from "../models/Affiliate.js";
import { TWO_FACTOR_SELECT } from "../models/twoFactorFields.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { completeSignIn } from "./authController.js";
import { checkPassword, checkSecondFactor, disableTwoFactor, finishSetup, makeRecoveryCodes, readChallenge, startSetup } from "../services/twoFactor.js";

const MODELS = { jobseeker: JobSeeker, company: Company, admin: AdminUser, blog: AdminUser, agent: Affiliate };
const ISSUER = { jobseeker: "My Profile Live", company: "My Profile Live", admin: "My Profile Live Admin", blog: "My Profile Live Blog", agent: "My Profile Live Agent" };

const accountLabel = (doc) => doc.email || doc.companyEmail || doc.loginId || "account";

function modelFor(role) {
  const Model = MODELS[role];
  if (!Model) throw new ApiError(403, "Two-factor login for this account is managed elsewhere.");
  return Model;
}

/** The signed-in account with its two-factor fields and password hash. */
async function loadSelf(req) {
  const doc = await modelFor(req.user.role).findById(req.user.id).select(`+passwordHash ${TWO_FACTOR_SELECT}`);
  if (!doc) throw new ApiError(404, "Account not found.");
  return doc;
}

/** GET /api/auth/2fa/status */
export async function status(req, res) {
  const doc = await loadSelf(req);
  res.json(new ApiResponse(200, { enabled: Boolean(doc.totpEnabled), recoveryCodesLeft: doc.totpEnabled ? (doc.recoveryCodeHashes || []).length : 0 }));
}

/** POST /api/auth/2fa/setup { password } gives the QR code and setup key. */
export async function setup(req, res) {
  const doc = await loadSelf(req);
  if (doc.totpEnabled) throw new ApiError(400, "Two-factor login is already on.");
  await checkPassword(doc, req.body?.password);
  res.json(new ApiResponse(200, await startSetup(doc, accountLabel(doc), ISSUER[req.user.role]), "Scan the QR code with your authenticator app."));
}

/** POST /api/auth/2fa/enable { code } */
export async function enable(req, res) {
  const doc = await loadSelf(req);
  if (doc.totpEnabled) throw new ApiError(400, "Two-factor login is already on.");
  const recoveryCodes = await finishSetup(doc, req.body?.code);
  res.json(new ApiResponse(200, { recoveryCodes }, "Two-factor login is on. Save your recovery codes now; they are shown only once."));
}

/** POST /api/auth/2fa/disable { password, code } */
export async function disable(req, res) {
  const doc = await loadSelf(req);
  if (!doc.totpEnabled) throw new ApiError(400, "Two-factor login is already off.");
  await checkPassword(doc, req.body?.password);
  const result = await checkSecondFactor(doc, req.body?.code);
  if (!result.ok) throw new ApiError(400, result.message);
  await disableTwoFactor(doc.constructor, doc._id);
  res.json(new ApiResponse(200, null, "Two-factor login is off."));
}

/** POST /api/auth/2fa/recovery-codes { password, code } replaces the old recovery codes. */
export async function newRecoveryCodes(req, res) {
  const doc = await loadSelf(req);
  if (!doc.totpEnabled) throw new ApiError(400, "Turn on two-factor login first.");
  await checkPassword(doc, req.body?.password);
  const result = await checkSecondFactor(doc, req.body?.code);
  if (!result.ok) throw new ApiError(400, result.message);
  const { codes, hashes } = makeRecoveryCodes();
  await doc.constructor.updateOne({ _id: doc._id }, { $set: { recoveryCodeHashes: hashes } });
  res.json(new ApiResponse(200, { recoveryCodes: codes }, "New recovery codes. The old ones no longer work."));
}

/** POST /api/auth/login/2fa { challenge, code } the second step of signing in. */
export async function completeLogin(req, res) {
  const ticket = readChallenge(req.body?.challenge);
  const Model = modelFor(ticket.ut);
  const doc = await Model.findById(ticket.uid).select(TWO_FACTOR_SELECT);
  if (!doc) throw new ApiError(400, "Account not found. Please sign in again.");

  let usedRecovery = false;
  let recoveryLeft = null;
  if (doc.totpEnabled) {
    const result = await checkSecondFactor(doc, req.body?.code);
    if (!result.ok) throw new ApiError(400, result.message);
    usedRecovery = result.usedRecovery;
    if (usedRecovery) recoveryLeft = Math.max(0, (doc.recoveryCodeHashes || []).length - 1);
  }
  /* A fresh copy without any two-factor field goes into the session. */
  const session = await completeSignIn(req, ticket.ut, await Model.findById(doc._id));
  res.json(new ApiResponse(200, { ...session, usedRecoveryCode: usedRecovery, recoveryCodesLeft: recoveryLeft }, "Logged in."));
}
