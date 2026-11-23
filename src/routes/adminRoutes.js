import { Router } from "express";
import rateLimit from "express-rate-limit";
import { protect, requireRole } from "../middleware/auth.js";
import * as admin from "../controllers/adminController.js";
import * as adminReferral from "../controllers/adminReferralController.js";
import adminBlogRoutes from "./adminBlogRoutes.js";
import * as team from "../controllers/adminTeamController.js";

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

/* The SEO blog manager is open to admins and to blog managers. Everything below it is admin only. */
router.use("/blog", requireRole("admin", "blog"), adminBlogRoutes);

router.use(requireRole("admin"));
router.get("/companies", admin.companies);
router.get("/companies/export", admin.exportCompanies);
router.get("/jobseekers", admin.jobSeekers);
router.get("/jobseekers/export", admin.exportJobSeekers);
router.get("/coupons", admin.listCoupons);
router.post("/coupons", admin.createCoupon);
router.patch("/coupons/:id", admin.updateCoupon);
router.get("/coupons/:id/uses", admin.couponUses);
router.get("/sales", admin.listSales);
router.get("/sales/export", admin.exportSales);
router.get("/affiliates", admin.listAffiliates);
router.get("/affiliates/export", admin.exportAffiliates);
router.post("/affiliates", admin.createAffiliate);
router.patch("/affiliates/:id", admin.updateAffiliate);
router.delete("/affiliates/:id", admin.deleteAffiliate);

/* Blog manager accounts */
router.get("/team", team.listTeam);
router.post("/team", team.createTeamMember);
router.patch("/team/:id", team.updateTeamMember);

/* Employee referrals and wallets */
router.get("/referrals", adminReferral.listReferrals);
router.get("/referrals/export", adminReferral.exportReferrals);
router.post("/referrals/:id/cancel", adminReferral.cancelReferralByAdmin);
router.get("/wallets", adminReferral.listWallets);
router.get("/wallets/:userId", adminReferral.walletDetail);
router.post("/wallets/:userId/adjust", adminReferral.adjustWallet);
router.get("/referral-settings", adminReferral.getSettings);
router.put("/referral-settings", adminReferral.updateSettings);

export default router;
