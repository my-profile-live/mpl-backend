import { Router } from "express";
import rateLimit from "express-rate-limit";
import { protect, requireRole } from "../middleware/auth.js";
import * as referral from "../controllers/referralController.js";

const router = Router();

const checkLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false });

router.get("/code/:code", checkLimiter, referral.checkCode);

router.use(protect, requireRole("jobseeker"));
router.get("/me", referral.myReferral);
router.get("/list", referral.myReferrals);
router.get("/wallet", referral.myWallet);

export default router;
