import Plan from "../models/Plan.js";
import { getDefaultPlans, setRuntimeCatalog, toPlanShape, applyExtraLeadPricing } from "../data/plans.js";
import { getSetting } from "./settings.js";

/** Puts the built-in plans into the database the first time, then loads the live list into memory. */
export async function loadPlanCatalog() {
  if ((await Plan.estimatedDocumentCount()) === 0) {
    const rows = [];
    for (const userType of ["jobseeker", "company"]) {
      getDefaultPlans(userType).forEach((p, i) => {
        rows.push({ userType, planId: p.id, label: p.label, duration: p.duration, days: p.days, price: p.price, leads: p.leads, badge: p.badge, features: [], active: true, sortOrder: i });
      });
    }
    await Plan.insertMany(rows, { ordered: false }).catch(() => {});
  }
  const all = await Plan.find({}).sort({ sortOrder: 1, createdAt: 1 }).lean();
  const catalog = { jobseeker: [], company: [] };
  for (const row of all) catalog[row.userType]?.push(toPlanShape(row));
  /* A role with no plans at all would break checkout, so keep the defaults for it. */
  if (!catalog.jobseeker.length) delete catalog.jobseeker;
  if (!catalog.company.length) delete catalog.company;
  setRuntimeCatalog(catalog);
  const override = getSetting("pricing")?.extraLeads;
  if (override) applyExtraLeadPricing(override);
  return catalog;
}
