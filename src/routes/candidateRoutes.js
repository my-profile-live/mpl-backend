import { protect, requireRole } from "../middleware/auth.js";
import { requireActivePlan } from "../middleware/requireActivePlan.js";
import { featureGate } from "../middleware/featureGate.js";
import { requirePermission } from "../services/permissions.js";
import * as candidates from "../controllers/candidateController.js";
import { Router } from "express";

const router = Router();
router.use(protect, requireRole("company"), featureGate("candidateSearch"));

/* ─── Everything in the hiring area needs a live plan. ─── */
router.get("/", requirePermission("candidateSearch"), requireActivePlan, candidates.listCandidates);
router.get("/search", requirePermission("candidateSearch"), requireActivePlan, candidates.searchCandidates);
router.get("/saved", requireActivePlan, candidates.listSavedCandidates);
router.get("/shortlisted", requireActivePlan, candidates.listShortlistedCandidates);
router.get("/by-slug/:slug", candidates.getCandidateBySlug);
router.post("/by-slug/:slug/contact", requirePermission("unlockContacts"), requireActivePlan, candidates.contactCandidateBySlug);
router.post("/:id/share-link", candidates.ensureCandidateShareLink);
router.get("/:id", requirePermission("candidateSearch"), requireActivePlan, candidates.getCandidate);

/* ─── Mutating actions — blocked when plan hard-expired ─── */
router.post("/:id/save", requirePermission("saveShortlist"), requireActivePlan, candidates.toggleSaveCandidate);
router.post("/:id/shortlist", requirePermission("saveShortlist"), requireActivePlan, candidates.toggleShortlistCandidate);
router.post("/:id/contact", requirePermission("unlockContacts"), requireActivePlan, candidates.contactCandidate);

export default router;
