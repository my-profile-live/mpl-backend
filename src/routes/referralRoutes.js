import { Router } from "express";
import rateLimit from "express-rate-limit";
import { protect, requireRole } from "../middleware/auth.js";
import { requireActivePlan } from "../middleware/requireActivePlan.js";
import { featureGate } from "../middleware/featureGate.js";
import { requirePermission } from "../services/permissions.js";
import { moduleOn, requireModule } from "../services/modules.js";
import * as referral from "../controllers/referralController.js";

const router = Router();

const checkLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false });

/* While Refer & Earn is switched off, invite links simply stop showing who invited the visitor. */
router.get("/code/:code", checkLimiter, (req, res, next) => (moduleOn("referrals") ? next() : res.json({ success: true, statusCode: 200, data: { valid: false } })), referral.checkCode);

router.use(protect, requireRole("jobseeker"), requireModule("referrals"));
/* The balance (/me) is read by the plans window, so only the pages and history are held back. */
router.get("/me", referral.myReferral);
/* The balance (/me) stays open so a locked account can still spend it on a plan. History needs a live plan. */
router.get("/list", featureGate("referral"), requirePermission("referral"), requireActivePlan, referral.myReferrals);
router.get("/wallet", featureGate("referral"), requirePermission("referral"), requireActivePlan, referral.myWallet);

export default router;
