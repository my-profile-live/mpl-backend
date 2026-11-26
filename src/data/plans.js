/* ═══════════════════════════════════════════════════════════════
   PLAN CONFIGURATION
   - id "1m" is the welcome plan granted at signup.
     Company trial: ₹99 including GST, 15 leads, 90 days. Job seeker trial: ₹1 including GST, 10 credits, 90 days.
   - "recommended" badge sits on the 6-Month plan for both roles
   - `days` is required by the backend for expiry math
   ═══════════════════════════════════════════════════════════════ */

export const COMPANY_PLANS = [
  {
    id: "1m",
    label: "3 Months",
    duration: "3 months",
    days: 90,
    price: 99,
    priceLabel: "₹99",
    leads: 15,
    badge: null,
  },
  {
    id: "3m",
    label: "3 Months",
    duration: "3 months",
    days: 90,
    price: 2549,
    priceLabel: "₹2,549",
    leads: 50,
    badge: null,
  },
  {
    id: "6m",
    label: "6 Months",
    duration: "6 months",
    days: 180,
    price: 4549,
    priceLabel: "₹4,549",
    leads: 120,
    badge: "recommended",
  },
  {
    id: "12m",
    label: "12 Months",
    duration: "12 months",
    days: 365,
    price: 8549,
    priceLabel: "₹8,549",
    leads: 250,
    badge: null,
  },
  {
    id: "10k",
    label: "₹10,000 Plan",
    duration: "12 months",
    days: 365,
    price: 10000,
    priceLabel: "₹10,000",
    leads: 300,
    badge: null,
  },
];

export const CANDIDATE_PLANS = [
  {
    id: "1m",
    label: "3 Months",
    duration: "3 months",
    days: 90,
    price: 1,
    priceLabel: "₹1",
    leads: 10,
    badge: null,
  },
  {
    id: "3m",
    label: "3 Months",
    duration: "3 months",
    days: 90,
    price: 249,
    priceLabel: "₹249",
    leads: 35,
    badge: null,
  },
  {
    id: "6m",
    label: "6 Months",
    duration: "6 months",
    days: 180,
    price: 449,
    priceLabel: "₹449",
    leads: 75,
    badge: "recommended",
  },
  {
    id: "12m",
    label: "12 Months",
    duration: "12 months",
    days: 365,
    price: 849,
    priceLabel: "₹849",
    leads: 150,
    badge: null,
  },
];

export const EXTRA_LEAD_PRICING = {
  company: {
    perLead: 50,
    minimum: 25,
    label: "Extra Lead = ₹50 (minimum 25 leads purchase)",
  },
  jobseeker: {
    perLead: 10,
    minimum: 25,
    label: "Extra Lead = ₹10 (minimum 25 leads purchase)",
  },
};

/* ── Runtime catalog ──────────────────────────────────────────
   The lists above are the built-in defaults. The control center keeps the live plan list in the database
   and loads it here (see services/planCatalog.js), so prices, durations and credits can change without a deploy.
   Until the catalog loads, the defaults are used. */
let runtime = null;

export function setRuntimeCatalog(catalog) {
  runtime = catalog;
}

const rupees = (n) => `₹${Number(n).toLocaleString("en-IN")}`;

export function toPlanShape(row) {
  return {
    id: row.planId,
    label: row.label,
    duration: row.duration || "",
    days: row.days,
    price: row.price,
    priceLabel: rupees(row.price),
    leads: row.leads,
    badge: row.badge || null,
    features: row.features || [],
    active: row.active !== false,
    sortOrder: row.sortOrder || 0,
  };
}

const defaultsFor = (userType) => (userType === "company" ? COMPANY_PLANS : CANDIDATE_PLANS);

/** Plans that can be bought right now. */
export const getPlansForUser = (userType) => {
  const list = runtime?.[userType === "company" ? "company" : "jobseeker"];
  return list ? list.filter((p) => p.active !== false) : defaultsFor(userType);
};

/** Any plan by id, including one that is no longer for sale (needed for invoices and old subscriptions). */
export const getPlanById = (userType, planId) => {
  const list = runtime?.[userType === "company" ? "company" : "jobseeker"] || defaultsFor(userType);
  return list.find((p) => p.id === planId);
};

export const getDefaultPlans = (userType) => defaultsFor(userType);

/** Changes the extra-lead price and minimum in place, so every module that imported the object sees it. */
export function applyExtraLeadPricing(override) {
  for (const role of ["company", "jobseeker"]) {
    const next = override?.[role];
    if (!next) continue;
    const perLead = Number(next.perLead);
    const minimum = Number(next.minimum);
    if (Number.isFinite(perLead) && perLead > 0) EXTRA_LEAD_PRICING[role].perLead = perLead;
    if (Number.isInteger(minimum) && minimum > 0) EXTRA_LEAD_PRICING[role].minimum = minimum;
    EXTRA_LEAD_PRICING[role].label = `Extra Lead = ${rupees(EXTRA_LEAD_PRICING[role].perLead)} (minimum ${EXTRA_LEAD_PRICING[role].minimum} leads purchase)`;
  }
}

/* 🎁 The free plan every new user gets on signup.
   Welcome plan id. Job seekers and companies receive a 90-day trial. */
export const DEFAULT_FREE_PLAN_ID = "1m";