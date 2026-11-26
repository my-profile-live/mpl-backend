import { Router } from "express";
import { protect, requireRole } from "../middleware/auth.js";
import { requireActivePlan } from "../middleware/requireActivePlan.js";
import { jobSeekerActivity, companyActivity } from "../controllers/activityController.js";

const router = Router();

router.get("/activity", protect, requireRole("jobseeker"), requireActivePlan, jobSeekerActivity);
router.get("/company/activity", protect, requireRole("company"), requireActivePlan, companyActivity);

export default router;
