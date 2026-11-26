import bcrypt from "bcryptjs";
import AdminUser from "../../models/AdminUser.js";
import ControlSession from "../../models/ControlSession.js";
import LoginHistory from "../../models/LoginHistory.js";
import ErrorLog from "../../models/ErrorLog.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { signToken } from "../../utils/jwt.js";
import { audit, clientIp } from "../../services/audit.js";
import { TWO_FACTOR_SELECT } from "../../models/twoFactorFields.js";
import { checkSecondFactor, disableTwoFactor, finishSetup, startSetup } from "../../services/twoFactor.js";

const DUMMY_HASH = bcrypt.hashSync("mpl-invalid-control-login", 12);
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const STRONG = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,72}$/;
const sessionHours = () => Math.min(Math.max(Number(process.env.CONTROL_SESSION_HOURS) || 8, 1), 24);

function presentAdmin(admin) {
  return { id: String(admin._id), name: admin.name, email: admin.email };
}

/** The same vague answer for every failure, so the response never says which part was wrong. */
const invalid = () => new ApiError(401, "Invalid login details.");

/** POST /api/control/auth/login { email, password, code? } */
export async function login(req, res) {
  const email = String(req.body.email || "").trim().toLowerCase().slice(0, 200);
  const password = String(req.body.password || "").slice(0, 200);
  const code = String(req.body.code || "").trim();

  const admin = await AdminUser.findOne({ email, role: "superadmin" }).select(`+passwordHash ${TWO_FACTOR_SELECT}`);

  /* Always run one bcrypt comparison, so timing does not reveal whether the account exists. */
  const passwordOk = await bcrypt.compare(password, admin?.passwordHash || DUMMY_HASH);

  if (admin?.lockedUntil && admin.lockedUntil > new Date()) {
    await audit(req, { action: "auth.locked", entity: "admin", entityId: admin._id, summary: "Login attempt while locked", status: "failure", actor: admin });
    throw new ApiError(429, "Too many failed attempts. Try again in a few minutes.");
  }

  if (!admin || admin.active === false || !passwordOk) {
    if (admin) {
      admin.failedLogins = (admin.failedLogins || 0) + 1;
      if (admin.failedLogins >= MAX_FAILS) {
        admin.lockedUntil = new Date(Date.now() + LOCK_MS);
        admin.failedLogins = 0;
      }
      await admin.save();
    }
    await audit(req, { action: "auth.failed", entity: "admin", entityId: admin?._id || "", summary: `Failed control login for ${email}`, status: "failure", actor: admin });
    ErrorLog.create({ kind: "security", message: "Failed control center login", method: "POST", path: "/api/control/auth/login", statusCode: 401, meta: { ip: clientIp(req) } }).catch(() => {});
    throw invalid();
  }

  /* Second factor, when it is switched on. */
  if (admin.totpEnabled) {
    if (!code) {
      return res.json(new ApiResponse(200, { twoFactorRequired: true }, "Enter your authentication code."));
    }
    let ok = false;
    try {
      const result = await checkSecondFactor(admin, code);
      ok = result.ok;
    } catch (err) {
      await audit(req, { action: "auth.2fa_locked", entity: "admin", entityId: admin._id, summary: "Too many wrong authentication codes", status: "failure", actor: admin });
      throw err;
    }
    if (!ok) {
      await audit(req, { action: "auth.2fa_failed", entity: "admin", entityId: admin._id, summary: "Wrong authentication code", status: "failure", actor: admin });
      throw invalid();
    }
  }

  const expiresAt = new Date(Date.now() + sessionHours() * 60 * 60 * 1000);
  const session = await ControlSession.create({
    admin: admin._id,
    ip: clientIp(req),
    userAgent: String(req.headers["user-agent"] || "").slice(0, 200),
    expiresAt,
  });
  admin.failedLogins = 0;
  admin.lockedUntil = null;
  admin.lastLoginAt = new Date();
  admin.lastLoginIp = clientIp(req);
  await admin.save();
  LoginHistory.create({ userType: "superadmin", user: admin._id, ip: clientIp(req), userAgent: String(req.headers["user-agent"] || "").slice(0, 200) }).catch(() => {});

  const token = signToken({ id: String(admin._id), role: "superadmin", sid: String(session._id) }, `${sessionHours()}h`);
  await audit(req, { action: "auth.login", entity: "admin", entityId: admin._id, summary: "Signed in to the control center", actor: admin });
  res.json(new ApiResponse(200, { token, userType: "superadmin", user: presentAdmin(admin), profile: presentAdmin(admin), plan: null, expiresAt }, "Signed in."));
}

/** POST /api/control/auth/logout */
export async function logout(req, res) {
  if (req.controlSessionId) await ControlSession.updateOne({ _id: req.controlSessionId }, { $set: { revokedAt: new Date() } });
  await audit(req, { action: "auth.logout", entity: "admin", entityId: req.admin._id, summary: "Signed out" });
  res.json(new ApiResponse(200, null, "Signed out."));
}

/** GET /api/control/auth/me */
export async function me(req, res) {
  const admin = await AdminUser.findById(req.admin._id).select("+recoveryCodeHashes");
  res.json(new ApiResponse(200, {
    ...presentAdmin(admin),
    twoFactorEnabled: admin.totpEnabled,
    recoveryCodesLeft: (admin.recoveryCodeHashes || []).length,
    lastLoginAt: admin.lastLoginAt,
    lastLoginIp: admin.lastLoginIp,
    sessionExpiresAt: (await ControlSession.findById(req.controlSessionId).lean())?.expiresAt || null,
  }));
}

/** POST /api/control/auth/change-password { currentPassword, newPassword } */
export async function changePassword(req, res) {
  const admin = await AdminUser.findById(req.admin._id).select("+passwordHash");
  const { currentPassword, newPassword } = req.body || {};
  if (!(await bcrypt.compare(String(currentPassword || ""), admin.passwordHash))) throw new ApiError(400, "Your current password is not correct.");
  if (!STRONG.test(String(newPassword || ""))) throw new ApiError(400, "Use at least 12 characters with upper and lower case letters, a number and a symbol.");
  if (await bcrypt.compare(String(newPassword), admin.passwordHash)) throw new ApiError(400, "Choose a password you have not used just now.");
  admin.passwordHash = await bcrypt.hash(String(newPassword), 12);
  admin.passwordChangedAt = new Date();
  await admin.save();
  /* Every other session ends; the token from before the change stops working too, so the user signs in again. */
  await ControlSession.updateMany({ admin: admin._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  await audit(req, { action: "auth.password_changed", entity: "admin", entityId: admin._id, summary: "Changed the password" });
  res.json(new ApiResponse(200, null, "Password changed. Please sign in again."));
}

/** POST /api/control/auth/2fa/setup: makes a secret, shows it as a QR code and waits for the first code. */
export async function twoFactorSetup(req, res) {
  const admin = await AdminUser.findById(req.admin._id);
  if (admin.totpEnabled) throw new ApiError(400, "Two-factor login is already on.");
  res.json(new ApiResponse(200, await startSetup(admin, admin.email, "My Profile Live Console")));
}

/** POST /api/control/auth/2fa/enable { code } */
export async function twoFactorEnable(req, res) {
  const admin = await AdminUser.findById(req.admin._id).select(TWO_FACTOR_SELECT);
  if (admin.totpEnabled) throw new ApiError(400, "Two-factor login is already on.");
  const recoveryCodes = await finishSetup(admin, req.body?.code);
  await audit(req, { action: "auth.2fa_enabled", entity: "admin", entityId: admin._id, summary: "Turned on two-factor login" });
  res.json(new ApiResponse(200, { recoveryCodes }, "Two-factor login is on. Keep the recovery codes somewhere safe; they are shown only once."));
}

/** POST /api/control/auth/2fa/disable { password, code } */
export async function twoFactorDisable(req, res) {
  const admin = await AdminUser.findById(req.admin._id).select(`+passwordHash ${TWO_FACTOR_SELECT}`);
  if (!admin.totpEnabled) throw new ApiError(400, "Two-factor login is already off.");
  if (!(await bcrypt.compare(String(req.body?.password || ""), admin.passwordHash))) throw new ApiError(400, "Password is not correct.");
  const result = await checkSecondFactor(admin, req.body?.code);
  if (!result.ok) throw new ApiError(400, result.message);
  await disableTwoFactor(AdminUser, admin._id);
  await audit(req, { action: "auth.2fa_disabled", entity: "admin", entityId: admin._id, summary: "Turned off two-factor login" });
  res.json(new ApiResponse(200, null, "Two-factor login is off."));
}

/** GET /api/control/auth/sessions */
export async function listSessions(req, res) {
  const rows = await ControlSession.find({ admin: req.admin._id, revokedAt: null, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 }).lean();
  res.json(new ApiResponse(200, {
    results: rows.map((s) => ({ id: String(s._id), ip: s.ip, userAgent: s.userAgent, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, expiresAt: s.expiresAt, current: String(s._id) === String(req.controlSessionId) })),
  }));
}

/** DELETE /api/control/auth/sessions/:id */
export async function revokeSession(req, res) {
  const result = await ControlSession.updateOne({ _id: req.params.id, admin: req.admin._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  if (!result.modifiedCount) throw new ApiError(404, "Session not found.");
  await audit(req, { action: "auth.session_revoked", entity: "session", entityId: req.params.id, summary: "Ended a session" });
  res.json(new ApiResponse(200, null, "Session ended."));
}
