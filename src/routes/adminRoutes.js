import { Router } from "express";
import rateLimit from "express-rate-limit";
import { protect, requireRole } from "../middleware/auth.js";
import * as admin from "../controllers/adminController.js";
import * as adminReferral from "../controllers/adminReferralController.js";
import adminBlogRoutes from "./adminBlogRoutes.js";
import * as team from "../controllers/adminTeamController.js";

import { requireStaff, staffGrants } from "../services/staffPermissions.js";
import { requireModule } from "../services/modules.js";

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, statusCode: 429, message: "Too many requests. Please try again later." },
});

router.post("/login", loginLimiter, admin.login);

router.use(protect);

/* What the signed-in administrator or blog manager may do, read fresh so a change in the control center shows on the next page load. */
router.get("/me/permissions", requireRole("admin", "blog", "superadmin"), (req, res) => {
  res.json({ success: true, statusCode: 200, data: { permissions: staffGrants(req.userDoc) } });
});

/* The SEO blog manager is open to admins and to blog managers. Everything below it is admin only. */
/* Modules switched off in the console block these for admins too (the developer is never blocked). */
router.use("/blog", requireRole("admin", "blog", "superadmin"), requireModule("blog"), adminBlogRoutes);

router.use(requireRole("admin"));
router.get("/companies", requireStaff("companies.view"), admin.companies);
router.get("/companies/export", requireStaff("companies.export"), admin.exportCompanies);
router.get("/jobseekers", requireStaff("jobseekers.view"), admin.jobSeekers);
router.get("/jobseekers/export", requireStaff("jobseekers.export"), admin.exportJobSeekers);
router.get("/coupons", requireStaff("coupons.view"), admin.listCoupons);
router.post("/coupons", requireStaff("coupons.create"), admin.createCoupon);
router.patch("/coupons/:id", requireStaff("coupons.edit"), admin.updateCoupon);
router.get("/coupons/:id/uses", requireStaff("coupons.view"), admin.couponUses);
router.get("/sales", requireStaff("sales.view"), admin.listSales);
router.get("/sales/export", requireStaff("sales.export"), admin.exportSales);
router.get("/affiliates", requireStaff("agents.view"), admin.listAffiliates);
router.get("/affiliates/export", requireStaff("agents.export"), admin.exportAffiliates);
router.post("/affiliates", requireStaff("agents.create"), admin.createAffiliate);
router.patch("/affiliates/:id", requireStaff("agents.edit"), admin.updateAffiliate);
router.delete("/affiliates/:id", requireStaff("agents.delete"), admin.deleteAffiliate);

/* Blog manager accounts */
const teamOn = requireModule("blog", "blogManagers");
router.get("/team", teamOn, requireStaff("team.view"), team.listTeam);
router.post("/team", teamOn, requireStaff("team.create"), team.createTeamMember);
router.patch("/team/:id", teamOn, requireStaff("team.edit"), team.updateTeamMember);

/* Employee referrals and wallets */
const referralsOn = requireModule("referrals");
router.get("/referrals", referralsOn, requireStaff("referrals.view"), adminReferral.listReferrals);
router.get("/referrals/export", referralsOn, requireStaff("referrals.export"), adminReferral.exportReferrals);
router.post("/referrals/:id/cancel", referralsOn, requireStaff("referrals.cancel"), adminReferral.cancelReferralByAdmin);
router.get("/wallets", referralsOn, requireStaff("wallets.view"), adminReferral.listWallets);
router.get("/wallets/:userId", referralsOn, requireStaff("wallets.view"), adminReferral.walletDetail);
router.post("/wallets/:userId/adjust", referralsOn, requireStaff("wallets.adjust"), adminReferral.adjustWallet);
router.get("/referral-settings", referralsOn, requireStaff("referralSettings.view"), adminReferral.getSettings);
router.put("/referral-settings", referralsOn, requireStaff("referralSettings.edit"), adminReferral.updateSettings);

export default router;
