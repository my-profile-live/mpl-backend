import { Router } from "express";
import rateLimit from "express-rate-limit";
import { protect } from "../middleware/auth.js";
import { csrfGuard, privateHeaders, requireSuperAdmin } from "../middleware/controlGuard.js";
import * as auth from "../controllers/control/authController.js";
import * as resources from "../controllers/control/resourceController.js";
import * as subs from "../controllers/control/subscriptionController.js";
import * as credits from "../controllers/control/creditController.js";
import * as settings from "../controllers/control/settingsController.js";
import * as system from "../controllers/control/systemController.js";
import * as perms from "../controllers/control/permissionController.js";
import * as ops from "../controllers/control/opsController.js";
import * as adminReferral from "../controllers/adminReferralController.js";
import * as adminDesk from "../controllers/adminController.js";

/**
 * The developer control center. Everything here needs a super admin login, a live server-side session,
 * and (for changes) the CSRF header. There is no public route in this file except the login itself.
 */
const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, statusCode: 429, message: "Too many attempts. Please try again later." },
});

router.use(privateHeaders);
router.post("/auth/login", csrfGuard, loginLimiter, auth.login);

router.use(protect, requireSuperAdmin, csrfGuard);

/* Account and security */
router.post("/auth/logout", auth.logout);
router.get("/auth/me", auth.me);
router.post("/auth/change-password", auth.changePassword);
router.post("/auth/2fa/setup", auth.twoFactorSetup);
router.post("/auth/2fa/enable", auth.twoFactorEnable);
router.post("/auth/2fa/disable", auth.twoFactorDisable);
router.get("/auth/sessions", auth.listSessions);
router.delete("/auth/sessions/:id", auth.revokeSession);

/* Overview, reports, audit, health */
router.get("/overview", system.overview);
router.get("/reports/:name", system.report);
router.get("/audit", system.auditList);
router.get("/health", system.health);
router.get("/health/trends", system.healthTrends);
router.get("/health/report", system.healthReport);
router.get("/errors", system.errors);

/* Database */
router.get("/database", system.database);
router.post("/database/backups", system.backupNow);
router.get("/database/backups/:name/download", system.downloadBackup);
router.post("/database/backups/:name/verify", system.verifyBackupFile);
router.post("/database/backups/:name/restore", system.restoreFromBackup);
router.delete("/database/backups/:name", system.removeBackup);

/* Subscriptions and plans */
router.get("/subscriptions/overview", subs.overview);
router.get("/subscriptions/accounts", subs.accounts);
router.get("/subscriptions/history", subs.history);
router.get("/subscriptions/revenue", subs.revenue);
router.post("/subscriptions/assign", subs.assign);
router.post("/subscriptions/extend", subs.extend);
router.post("/subscriptions/expire", subs.expire);
router.get("/plans", subs.listPlans);
router.post("/plans", subs.createPlan);
router.post("/plans/restore-defaults", subs.restoreDefaults);
router.patch("/plans/:id", subs.updatePlan);
router.delete("/plans/:id", subs.deletePlan);

/* Credits, wallets and referral rules */
router.post("/credits/adjust", credits.adjust);
router.get("/credits/ledger", credits.ledger);
router.post("/credits/:id/reverse", credits.reverse);
router.get("/credits/pricing", subs.getPricing);
router.put("/credits/pricing", subs.updatePricing);
router.get("/wallets", adminReferral.listWallets);
router.get("/wallets/:userId", adminReferral.walletDetail);
router.post("/wallets/:userId/adjust", adminReferral.adjustWallet);
router.get("/referral-settings", adminReferral.getSettings);
router.put("/referral-settings", adminReferral.updateSettings);
router.post("/referrals/:id/cancel", adminReferral.cancelReferralByAdmin);
router.get("/sales", adminDesk.listSales);

/* What each type of account, and each account, may do */
router.get("/permissions", perms.overview);
router.put("/permissions/defaults", perms.saveDefaults);
router.get("/permissions/user", perms.getUser);
router.put("/permissions/user", perms.saveUser);
router.get("/permissions/overrides", perms.listOverrides);
router.get("/staff-permissions", perms.staffOverview);
router.put("/staff-permissions/:id", perms.saveStaff);

/* Build info, releases and caches */
router.get("/system", ops.systemInfo);
router.post("/system/deploys", ops.recordDeploy);
router.post("/system/clear-cache", ops.clearCaches);
router.get("/system/record-sync", ops.recordSyncStatus);
router.post("/system/record-sync", ops.recordSyncRun);

/* Settings, email, integrations */
router.get("/settings", settings.getAll);
router.put("/settings/email", settings.saveEmail);
router.put("/settings/:section", settings.saveSection);
router.get("/integrations", settings.integrations);
router.get("/admins/activity", settings.adminActivity);
router.post("/email/verify", settings.verifyConnection);
router.post("/email/test", settings.sendTest);
router.get("/email/logs", settings.emailLogs);
router.get("/email/templates", settings.listTemplates);
router.put("/email/templates/:key", settings.saveTemplate);
router.post("/email/templates/:key/test", settings.testTemplate);

/* Records in every section, plus the recycle bin */
router.get("/resources", resources.catalog);
router.get("/trash", resources.listTrash);
router.post("/trash/:id/restore", resources.restoreTrash);
router.get("/resources/:name/export", resources.exportCsv);
router.post("/resources/:name/bulk", resources.bulk);
router.get("/resources/:name", resources.list);
router.post("/resources/:name", resources.create);
router.get("/resources/:name/:id", resources.getOne);
router.patch("/resources/:name/:id", resources.update);
router.post("/resources/:name/:id/status", resources.setStatus);
router.post("/resources/:name/:id/reset-password", resources.resetPassword);
router.post("/resources/:name/:id/reset-2fa", resources.resetTwoFactor);
router.delete("/resources/:name/:id", resources.remove);

export default router;
