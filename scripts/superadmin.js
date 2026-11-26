/**
 * One-time setup and recovery for the developer (super admin) account of the control center.
 *
 *   npm run superadmin:init     creates the account. Refuses to run if one already exists.
 *   npm run superadmin:reset    recovery: makes a new password, switches two-factor off and ends every session.
 *
 * The email comes from SUPERADMIN_EMAIL (environment or .env) or --email=you@example.com.
 * The password is NEVER stored in the repository. Set SUPERADMIN_INITIAL_PASSWORD to choose one, otherwise a strong
 * random one is made and shown once in this terminal. Run these on the server itself, so the password never travels.
 */
import "../src/config/loadEnv.js";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import AdminUser from "../src/models/AdminUser.js";
import ControlSession from "../src/models/ControlSession.js";
import AuditLog from "../src/models/AuditLog.js";
import { randomPassword } from "../src/services/crypto.js";

const STRONG = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,72}$/;
const command = process.argv[2];
const emailArg = process.argv.find((a) => a.startsWith("--email="))?.slice(8);
const email = String(emailArg || process.env.SUPERADMIN_EMAIL || "").trim().toLowerCase();
const name = process.env.SUPERADMIN_NAME || "Developer";

function fail(message) {
  console.error(`\n[superadmin] ${message}\n`);
  process.exit(1);
}

if (!["init", "reset"].includes(command)) fail("Usage: node scripts/superadmin.js init|reset");
if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) fail("Set SUPERADMIN_EMAIL (or pass --email=you@example.com) to a valid email address.");

await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });

try {
  const existing = await AdminUser.findOne({ role: "superadmin" });
  const chosen = process.env.SUPERADMIN_INITIAL_PASSWORD;
  if (chosen && !STRONG.test(chosen)) fail("SUPERADMIN_INITIAL_PASSWORD must have 12 or more characters with upper and lower case letters, a number and a symbol.");
  const password = chosen || randomPassword(20);
  const passwordHash = await bcrypt.hash(password, 12);

  if (command === "init") {
    if (existing) fail("A super admin account already exists. Use `npm run superadmin:reset` if you lost access.");
    if (await AdminUser.exists({ email })) fail("That email already belongs to a regular admin account. Use another email, or remove that admin first.");
    await AdminUser.create({ name, email, passwordHash, role: "superadmin", active: true, passwordChangedAt: new Date() });
    await AuditLog.create({ action: "setup.superadmin_created", entity: "admin", actorEmail: "setup-script", summary: "The developer account was created", status: "success" });
  } else {
    if (!existing) fail("There is no super admin account yet. Run `npm run superadmin:init` first.");
    if (existing.email !== email) fail(`The super admin account uses a different email (${existing.email}). Pass --email= with that address.`);
    existing.passwordHash = passwordHash;
    existing.passwordChangedAt = new Date();
    existing.totpEnabled = false;
    existing.totpSecretEnc = null;
    existing.recoveryCodeHashes = [];
    existing.failedLogins = 0;
    existing.lockedUntil = null;
    existing.active = true;
    await existing.save();
    await ControlSession.updateMany({ admin: existing._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    await AuditLog.create({ action: "setup.superadmin_reset", entity: "admin", entityId: String(existing._id), actorEmail: "setup-script", summary: "The developer account was recovered from the server", status: "success" });
  }

  console.log(`\n[superadmin] Done for ${email}.`);
  if (!chosen) {
    console.log("[superadmin] Password (shown once, not saved anywhere else):\n");
    console.log(`    ${password}\n`);
    console.log("[superadmin] Sign in, then change it under Security. Turn on two-factor login while you are there.");
  } else {
    console.log("[superadmin] The password you set in SUPERADMIN_INITIAL_PASSWORD is active. Remove it from the environment now.");
  }
} finally {
  await mongoose.disconnect();
}
