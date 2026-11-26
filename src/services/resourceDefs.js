import JobSeeker from "../models/JobSeeker.js";
import Company from "../models/Company.js";
import Affiliate from "../models/Affiliate.js";
import AdminUser from "../models/AdminUser.js";
import Coupon from "../models/Coupon.js";
import CouponUse from "../models/CouponUse.js";
import Subscription from "../models/Subscription.js";
import PlanPayment from "../models/PlanPayment.js";
import SignupPayment from "../models/SignupPayment.js";
import Referral from "../models/Referral.js";
import WalletTransaction from "../models/WalletTransaction.js";
import Interaction from "../models/Interaction.js";
import PendingSignup from "../models/PendingSignup.js";
import BlogRedirect from "../models/BlogRedirect.js";
import AffiliateAttribution from "../models/AffiliateAttribution.js";
import LoginHistory from "../models/LoginHistory.js";
import CreditTransaction from "../models/CreditTransaction.js";
import { ApiError } from "../utils/ApiError.js";
import * as adminCtl from "../controllers/adminController.js";
import { TWO_FACTOR_SECRET_KEYS } from "../models/twoFactorFields.js";
import { ALL_KEYS, BLOG_KEYS, staffGrants } from "./staffPermissions.js";

/* Agents and coupons keep the admin desk's own rules (a coupon is made for the agent, logins are emailed, discounts are checked),
   so the control center calls the same code instead of writing the records directly. */
async function updateAgent(req, res) {
  const extra = {};
  if (req.body.active !== undefined) extra.active = req.body.active === true || req.body.active === "true";
  if (req.body.loginId) {
    const v = String(req.body.loginId).trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,30}$/.test(v)) throw new ApiError(400, "Login id can use letters, numbers, dot, dash and underscore only (3 to 30 characters).");
    extra.loginId = v;
  }
  if (req.body.shortCode) {
    const v = String(req.body.shortCode).trim().toLowerCase();
    if (!/^[a-z0-9-]{3,40}$/.test(v)) throw new ApiError(400, "The short link can use letters, numbers and dashes (3 to 40 characters).");
    extra.shortCode = v;
  }
  if (Object.keys(extra).length) await Affiliate.updateOne({ _id: req.params.id }, { $set: extra });
  return adminCtl.updateAffiliate(req, res);
}

/**
 * Everything the control center can list, edit and delete is described here: the model, which fields
 * can be edited, what to search, and what to clean up when a record is deleted.
 * Field types: text, email, number, select, boolean, date, datetime, textarea, tags, json, password.
 */
const f = (key, label, type = "text", extra = {}) => ({ key, label, type, ...extra });
const yesNo = ["Yes", "No", "Hybrid"];

const jobSeekerFields = [
  f("fullName", "Full name", "text", { required: true, group: "Account" }),
  f("email", "Email", "email", { required: true, group: "Account" }),
  f("mobileNumber", "Mobile number", "text", { required: true, group: "Account" }),
  f("password", "Password", "password", { createOnly: true, required: true, group: "Account", help: "Stored securely. The user can sign in with it straight away." }),
  f("status", "Account status", "select", { options: ["Active", "Inactive"], group: "Account" }),
  f("isMobileVerified", "Mobile verified", "boolean", { group: "Account" }),
  f("isEmailVerified", "Email verified", "boolean", { group: "Account" }),
  f("photo", "Photo URL", "text", { group: "Account" }),
  f("dob", "Date of birth", "text", { group: "Personal" }),
  f("gender", "Gender", "select", { options: ["Male", "Female", "Other"], group: "Personal" }),
  f("about", "About", "textarea", { group: "Personal" }),
  f("address", "Address", "text", { group: "Personal" }),
  f("state", "State", "text", { group: "Personal" }),
  f("district", "District", "text", { group: "Personal" }),
  f("city", "City", "text", { group: "Personal" }),
  f("pinCode", "PIN code", "text", { group: "Personal" }),
  f("currentJobTitle", "Current job title", "text", { group: "Professional" }),
  f("currentCompany", "Current company", "text", { group: "Professional" }),
  f("totalExperience", "Total experience", "text", { group: "Professional" }),
  f("relevantExperience", "Relevant experience", "text", { group: "Professional" }),
  f("currentSalary", "Current salary", "text", { group: "Professional" }),
  f("expectedSalary", "Expected salary", "text", { group: "Professional" }),
  f("noticePeriod", "Notice period", "text", { group: "Professional" }),
  f("preferredIndustry", "Preferred industry", "text", { group: "Preferences" }),
  f("preferredJobState", "Preferred job state", "text", { group: "Preferences" }),
  f("preferredJobCity", "Preferred job city", "text", { group: "Preferences" }),
  f("preferredJobLocation", "Preferred job location", "text", { group: "Preferences" }),
  f("jobType", "Job type", "text", { group: "Preferences" }),
  f("wfh", "Work from home", "select", { options: yesNo, group: "Preferences" }),
  f("languagesKnown", "Languages", "tags", { group: "Preferences" }),
  f("skills", "Skills", "tags", { group: "Preferences" }),
  f("hobbies", "Hobbies", "tags", { group: "Preferences" }),
  f("willingToTravel", "Willing to travel", "boolean", { group: "Preferences" }),
  f("readyToRelocate", "Ready to relocate", "boolean", { group: "Preferences" }),
  f("immediateJoining", "Immediate joining", "boolean", { group: "Preferences" }),
  f("employmentHistory", "Employment history", "json", { group: "History", help: "A list of jobs. Edit the JSON carefully." }),
  f("education", "Education", "json", { group: "History", help: "A list of qualifications. Edit the JSON carefully." }),
  f("currentPlan", "Plan id", "text", { group: "Plan & payment", help: "Use the Subscriptions page to assign a plan properly." }),
  f("planExpiry", "Plan expires", "datetime", { group: "Plan & payment" }),
  f("leadsRemaining", "Credits left", "number", { group: "Plan & payment", help: "Use the Credits page for a tracked change." }),
  f("paymentDone", "Payment done (account active)", "boolean", { group: "Plan & payment" }),
  f("referralEligible", "Can refer others", "boolean", { group: "Plan & payment" }),
  f("profileCompletion", "Profile completion %", "number", { group: "Plan & payment" }),
];

const companyFields = [
  f("companyName", "Company name", "text", { required: true, group: "Account" }),
  f("companyEmail", "Email", "email", { required: true, group: "Account" }),
  f("mobileNumber", "Mobile number", "text", { required: true, group: "Account" }),
  f("password", "Password", "password", { createOnly: true, required: true, group: "Account" }),
  f("status", "Verification status", "select", { options: ["Pending Verification", "Verified", "Rejected", "Suspended"], group: "Account" }),
  f("isMobileVerified", "Mobile verified", "boolean", { group: "Account" }),
  f("isEmailVerified", "Email verified", "boolean", { group: "Account" }),
  f("companyLogo", "Logo URL", "text", { group: "Account" }),
  f("companyType", "Company type", "select", { options: ["Private Limited", "LLP", "Proprietorship", "Partnership"], group: "Business" }),
  f("industry", "Industry", "text", { group: "Business" }),
  f("panNumber", "PAN", "text", { required: true, group: "Business" }),
  f("gstNumber", "GST number", "text", { group: "Business" }),
  f("cinNumber", "CIN", "text", { group: "Business" }),
  f("website", "Website", "text", { group: "Business" }),
  f("yearOfEstablishment", "Year of establishment", "text", { group: "Business" }),
  f("numberOfEmployees", "Number of employees", "text", { group: "Business" }),
  f("productsServices", "Products and services", "textarea", { group: "Business" }),
  f("companyDescription", "Description", "textarea", { group: "Business" }),
  f("workingDays", "Working days", "text", { group: "Business" }),
  f("officeTiming", "Office timing", "text", { group: "Business" }),
  f("contactPersonName", "Contact person", "text", { group: "Contact" }),
  f("designation", "Designation", "text", { group: "Contact" }),
  f("officeAddress", "Office address", "text", { group: "Contact" }),
  f("state", "State", "text", { group: "Contact" }),
  f("district", "District", "text", { group: "Contact" }),
  f("city", "City", "text", { group: "Contact" }),
  f("pinCode", "PIN code", "text", { group: "Contact" }),
  f("currentPlan", "Plan id", "text", { group: "Plan & payment" }),
  f("planExpiry", "Plan expires", "datetime", { group: "Plan & payment" }),
  f("leadsRemaining", "Leads left", "number", { group: "Plan & payment" }),
  f("paymentDone", "Payment done (account active)", "boolean", { group: "Plan & payment" }),
  f("profileCompletion", "Profile completion %", "number", { group: "Plan & payment" }),
];

const agentFields = [
  f("username", "Name", "text", { required: true }),
  f("loginId", "Login id", "text", { required: true }),
  f("email", "Email", "email", { required: true }),
  f("password", "Password", "password", { createOnly: true, required: true }),
  f("mobileNumber", "Mobile number", "text"),
  f("state", "State", "text"),
  f("district", "District", "text"),
  f("active", "Account active", "boolean", { help: "Off = cannot sign in and the agent link stops working." }),
  f("shortCode", "Short link code", "text", { required: true }),
  f("linkType", "Link type", "select", { options: ["referral", "coupon", "coupon_commission"], required: true, help: "What the agent's link does." }),
  f("discountPercent", "Discount %", "number"),
  f("commissionPercent", "Commission %", "number"),
  f("appliesTo", "Applies to", "select", { options: ["company", "jobseeker", "both"] }),
];

const adminFields = [
  f("name", "Name", "text", { required: true }),
  f("email", "Email", "email", { required: true }),
  f("password", "Password", "password", { createOnly: true, required: true, help: "At least 10 characters with upper and lower case, a number and a symbol." }),
  f("role", "Role", "select", { options: ["admin", "blog"], required: true, help: "Admin = admin desk. Blog = blog manager only. The developer role cannot be created here." }),
  f("active", "Account active", "boolean"),
];

const couponFields = [
  f("code", "Code", "text", { required: true }),
  f("tag", "Tag (label)", "text", { required: true }),
  f("discountPercent", "Discount %", "number", { required: true }),
  f("appliesTo", "Applies to", "select", { options: ["company", "jobseeker", "both"] }),
  f("usage", "Usage", "select", { options: ["once", "repeat"] }),
  f("startsAt", "Starts", "datetime"),
  f("endsAt", "Ends", "datetime"),
  f("active", "Active", "boolean"),
];

const subscriptionFields = [
  f("planId", "Plan id", "text", { required: true }),
  f("label", "Label", "text"),
  f("price", "Price", "number"),
  f("leadsGranted", "Credits granted", "number"),
  f("startedAt", "Started", "datetime"),
  f("expiresAt", "Expires", "datetime", { required: true }),
  f("status", "Status", "select", { options: ["active", "expired", "cancelled"] }),
];

const redirectFields = [f("from", "Old path", "text", { required: true })];

const notEditable = (label) => ({ readOnly: true, label });

export const RESOURCES = {
  jobseekers: {
    label: "Job seekers",
    singular: "job seeker",
    model: JobSeeker,
    userType: "jobseeker",
    title: (d) => d.fullName,
    subtitle: (d) => d.email,
    search: ["fullName", "email", "mobileNumber", "publicSlug", "currentJobTitle", "city"],
    columns: ["fullName", "email", "mobileNumber", "status", "totpEnabled", "currentPlan", "planExpiry", "leadsRemaining", "createdAt"],
    fields: jobSeekerFields,
    filters: [
      { key: "totpEnabled", label: "2FA", options: [{ value: "true", label: "On" }, { value: "false", label: "Off" }] },
      { key: "status", label: "Status", options: ["Active", "Inactive"] },
      { key: "paymentDone", label: "Payment", options: [{ value: "true", label: "Paid" }, { value: "false", label: "Unpaid" }] },
      { key: "currentPlan", label: "Plan", options: ["1m", "3m", "6m", "12m"] },
    ],
    statusActions: { suspend: { status: "Inactive" }, activate: { status: "Active" } },
    hidden: ["passwordHash", ...TWO_FACTOR_SECRET_KEYS],
    twoFactor: true,
    passwordField: "passwordHash",
    cascade: async (doc) => {
      const owner = doc._id;
      await Promise.all([
        Interaction.deleteMany({ jobSeeker: owner }),
        WalletTransaction.deleteMany({ user: owner }),
        Subscription.deleteMany({ owner }),
        LoginHistory.deleteMany({ user: owner }),
        CreditTransaction.deleteMany({ owner }),
        Referral.deleteMany({ referred: owner }),
      ]);
    },
    keeps: "Payment and invoice records are kept for accounting.",
  },
  companies: {
    label: "Companies",
    singular: "company",
    model: Company,
    userType: "company",
    title: (d) => d.companyName,
    subtitle: (d) => d.companyEmail,
    search: ["companyName", "companyEmail", "mobileNumber", "panNumber", "gstNumber", "city", "contactPersonName"],
    columns: ["companyName", "companyEmail", "mobileNumber", "status", "totpEnabled", "currentPlan", "planExpiry", "leadsRemaining", "createdAt"],
    fields: companyFields,
    filters: [
      { key: "totpEnabled", label: "2FA", options: [{ value: "true", label: "On" }, { value: "false", label: "Off" }] },
      { key: "status", label: "Status", options: ["Pending Verification", "Verified", "Rejected", "Suspended"] },
      { key: "paymentDone", label: "Payment", options: [{ value: "true", label: "Paid" }, { value: "false", label: "Unpaid" }] },
      { key: "currentPlan", label: "Plan", options: ["1m", "3m", "6m", "12m", "10k"] },
    ],
    statusActions: { suspend: { status: "Suspended" }, activate: { status: "Verified" } },
    hidden: ["passwordHash", ...TWO_FACTOR_SECRET_KEYS],
    twoFactor: true,
    passwordField: "passwordHash",
    cascade: async (doc) => {
      const owner = doc._id;
      await Promise.all([
        Interaction.deleteMany({ company: owner }),
        Subscription.deleteMany({ owner }),
        LoginHistory.deleteMany({ user: owner }),
        CreditTransaction.deleteMany({ owner }),
        Referral.deleteMany({ referred: owner }),
      ]);
    },
    keeps: "Payment and invoice records are kept for accounting.",
  },
  agents: {
    label: "Agents",
    singular: "agent",
    model: Affiliate,
    title: (d) => d.username,
    subtitle: (d) => d.loginId,
    search: ["username", "loginId", "email", "shortCode", "mobileNumber"],
    columns: ["username", "loginId", "email", "totpEnabled", "linkType", "discountPercent", "commissionPercent", "active", "createdAt"],
    fields: agentFields,
    filters: [
      { key: "totpEnabled", label: "2FA", options: [{ value: "true", label: "On" }, { value: "false", label: "Off" }] },
      { key: "active", label: "Access", options: [{ value: "true", label: "Active" }, { value: "false", label: "Switched off" }] },
      { key: "linkType", label: "Link type", options: ["referral", "coupon", "coupon_commission"] },
    ],
    statusActions: { suspend: { active: false }, activate: { active: true } },
    hidden: ["passwordHash", ...TWO_FACTOR_SECRET_KEYS],
    twoFactor: true,
    passwordField: "passwordHash",
    handlers: { create: adminCtl.createAffiliate, update: updateAgent },
    cascade: async (doc) => {
      if (doc.coupon) await Coupon.deleteOne({ _id: doc.coupon });
    },
    keeps: "Conversion records stay. The agent's coupon is deleted with the agent.",
  },
  admins: {
    label: "Administrators",
    singular: "administrator",
    model: AdminUser,
    /* Every staff account except the developer. Older admins were saved before roles existed and have no role (they are admins). */
    baseFilter: { role: { $ne: "superadmin" } },
    title: (d) => d.name,
    subtitle: (d) => d.email,
    search: ["name", "email"],
    columns: ["name", "email", "role", "active", "totpEnabled", "createdAt"],
    fields: adminFields,
    filters: [
      { key: "totpEnabled", label: "2FA", options: [{ value: "true", label: "On" }, { value: "false", label: "Off" }] },
      { key: "role", label: "Role", options: ["admin", "blog"] },
      { key: "active", label: "Access", options: [{ value: "true", label: "Active" }, { value: "false", label: "Switched off" }] },
    ],
    statusActions: { suspend: { active: false }, activate: { active: true } },
    hidden: ["passwordHash", ...TWO_FACTOR_SECRET_KEYS],
    twoFactor: true,
    passwordField: "passwordHash",
    strongPassword: true,
    forbidden: { role: ["superadmin"] },
    /* A new administrator starts with nothing switched on. Everything is granted explicitly. */
    createDefaults: { permissionsSet: true, permissions: [] },
    /* Changing someone's role must never widen their access: they keep only what was switched on and fits the new role. */
    beforeSave: (doc, changed) => {
      if (!changed.role) return;
      const grants = staffGrants({ role: changed.role[0], permissions: doc.permissions, permissionsSet: doc.permissionsSet });
      const keep = grants.includes("*") ? ALL_KEYS : grants;
      doc.permissions = doc.role === "blog" ? keep.filter((k) => BLOG_KEYS.includes(k)) : keep;
      doc.permissionsSet = true;
    },
    cascade: async () => {},
  },
  coupons: {
    label: "Coupons",
    singular: "coupon",
    model: Coupon,
    title: (d) => d.code,
    subtitle: (d) => d.tag,
    search: ["code", "tag"],
    columns: ["code", "tag", "discountPercent", "appliesTo", "usage", "endsAt", "active", "createdAt"],
    fields: couponFields,
    filters: [
      { key: "active", label: "Status", options: [{ value: "true", label: "Active" }, { value: "false", label: "Paused" }] },
      { key: "appliesTo", label: "For", options: ["company", "jobseeker", "both"] },
    ],
    statusActions: { suspend: { active: false }, activate: { active: true } },
    handlers: { create: adminCtl.createCoupon, update: adminCtl.updateCoupon },
    cascade: async () => {},
  },
  subscriptions: {
    label: "Subscription records",
    singular: "subscription record",
    model: Subscription,
    title: (d) => `${d.label || d.planId} (${d.ownerType})`,
    subtitle: (d) => String(d.owner),
    search: ["planId", "label"],
    columns: ["ownerType", "planId", "label", "price", "leadsGranted", "startedAt", "expiresAt", "status"],
    fields: subscriptionFields,
    filters: [
      { key: "status", label: "Status", options: ["active", "expired", "cancelled"] },
      { key: "ownerType", label: "Type", options: ["jobseeker", "company"] },
    ],
    cascade: async () => {},
    note: "To change what a person can use, use the Subscriptions page. These rows are the history.",
  },
  payments: {
    label: "Payments",
    singular: "payment",
    model: PlanPayment,
    readOnly: true,
    title: (d) => d.invoiceNumber || d.orderId,
    subtitle: (d) => `${d.userType} · ${d.purpose}`,
    search: ["orderId", "paymentId", "invoiceNumber", "couponCode", "planId"],
    columns: ["userType", "purpose", "planId", "amount", "walletPaise", "status", "invoiceNumber", "createdAt"],
    fields: [
      f("userType", "Type", "text"), f("purpose", "Purpose", "text"), f("planId", "Plan", "text"), f("leadsCount", "Leads", "number"),
      f("orderId", "Order id", "text"), f("paymentId", "Payment id", "text"), f("amount", "Amount (paise)", "number"),
      f("walletPaise", "Wallet part (paise)", "number"), f("couponCode", "Coupon", "text"), f("status", "Status", "text"),
      f("invoiceNumber", "Invoice no.", "text"), f("dummy", "Test payment", "boolean"),
    ],
    filters: [
      { key: "status", label: "Status", options: ["created", "paid", "failed"] },
      { key: "userType", label: "Type", options: ["jobseeker", "company"] },
      { key: "purpose", label: "Purpose", options: ["plan", "leads"] },
    ],
    note: "Payment records are financial history and cannot be edited or deleted here.",
  },
  signupPayments: {
    label: "Signup payments",
    singular: "signup payment",
    model: SignupPayment,
    readOnly: true,
    title: (d) => d.orderId,
    subtitle: (d) => d.customerEmail || "",
    search: ["orderId", "paymentId", "customerEmail", "couponCode"],
    columns: ["userType", "planId", "amount", "status", "customerEmail", "createdAt"],
    fields: [f("userType", "Type", "text"), f("planId", "Plan", "text"), f("amount", "Amount (paise)", "number"), f("status", "Status", "text"), f("customerEmail", "Email", "text"), f("couponCode", "Coupon", "text")],
    filters: [{ key: "status", label: "Status", options: ["created", "paid", "failed"] }],
    note: "Financial history. Read only.",
  },
  referrals: {
    label: "Referrals",
    singular: "referral",
    model: Referral,
    readOnly: true,
    title: (d) => d.referredName || d.referredEmail,
    subtitle: (d) => d.code,
    search: ["referredName", "referredEmail", "code"],
    columns: ["referredType", "referredName", "referredEmail", "code", "status", "rewardPaise", "createdAt"],
    fields: [f("referredType", "Type", "text"), f("referredName", "Name", "text"), f("referredEmail", "Email", "text"), f("code", "Code", "text"), f("status", "Status", "text"), f("rewardPaise", "Reward (paise)", "number")],
    filters: [{ key: "status", label: "Status", options: ["pending", "successful", "cancelled"] }],
    note: "Cancel a referral and reverse its reward from the Admin desk, which keeps the wallet ledger correct.",
  },
  couponUses: {
    label: "Coupon uses",
    singular: "coupon use",
    model: CouponUse,
    readOnly: true,
    title: (d) => d.code,
    subtitle: (d) => d.email,
    search: ["code", "email", "name", "paymentId"],
    columns: ["code", "userType", "email", "name", "amountPaid", "createdAt"],
    fields: [f("code", "Code", "text"), f("userType", "Type", "text"), f("email", "Email", "text"), f("name", "Name", "text"), f("amountPaid", "Amount paid", "number")],
    filters: [{ key: "userType", label: "Type", options: ["jobseeker", "company"] }],
  },
  attributions: {
    label: "Agent conversions",
    singular: "conversion",
    model: AffiliateAttribution,
    readOnly: true,
    title: (d) => String(d._id),
    subtitle: () => "",
    search: [],
    columns: ["affiliate", "userType", "createdAt"],
    fields: [f("userType", "Type", "text")],
    filters: [],
  },
  interactions: {
    label: "Candidate activity",
    singular: "activity record",
    model: Interaction,
    title: (d) => `${d.type} · ${d.direction}`,
    subtitle: (d) => String(d.company),
    search: [],
    columns: ["type", "direction", "company", "jobSeeker", "createdAt"],
    fields: [f("type", "Type", "select", { options: ["view", "save", "shortlist", "contact"], required: true }), f("direction", "Direction", "select", { options: ["company_to_jobseeker", "jobseeker_to_company"] })],
    filters: [{ key: "type", label: "Type", options: ["view", "save", "shortlist", "contact"] }],
    deleteOnly: true,
    cascade: async () => {},
  },
  pendingSignups: {
    label: "Unfinished signups",
    singular: "unfinished signup",
    model: PendingSignup,
    title: (d) => d.email,
    subtitle: (d) => d.userType,
    search: ["email", "mobile"],
    columns: ["userType", "email", "mobile", "mobileVerified", "emailVerified", "createdAt"],
    fields: [f("userType", "Type", "text"), f("email", "Email", "text"), f("mobile", "Mobile", "text"), f("mobileVerified", "Mobile verified", "boolean"), f("emailVerified", "Email verified", "boolean")],
    filters: [{ key: "userType", label: "Type", options: ["jobseeker", "company"] }],
    deleteOnly: true,
    hidden: ["payload", "emailOtpHash", "mobileReqId"],
    cascade: async () => {},
    note: "These clear themselves after 30 minutes. Deleting one just lets the person start again.",
  },
  blogRedirects: {
    label: "Blog redirects",
    singular: "redirect",
    model: BlogRedirect,
    title: (d) => d.from,
    subtitle: (d) => String(d.post),
    search: ["from"],
    columns: ["from", "post", "createdAt"],
    fields: redirectFields,
    filters: [],
    deleteOnly: true,
    cascade: async () => {},
  },
  loginHistory: {
    label: "Login history",
    singular: "login",
    model: LoginHistory,
    readOnly: true,
    title: (d) => `${d.userType} login`,
    subtitle: (d) => d.ip,
    search: ["ip"],
    columns: ["userType", "user", "ip", "createdAt"],
    fields: [f("userType", "Type", "text"), f("ip", "IP", "text"), f("userAgent", "Browser", "text")],
    filters: [{ key: "userType", label: "Type", options: ["jobseeker", "company", "agent", "admin", "blog", "superadmin"] }],
  },
};

export const RESOURCE_GROUPS = [
  { label: "People", keys: ["jobseekers", "companies", "agents", "admins"] },
  { label: "Commerce", keys: ["coupons", "subscriptions", "payments", "signupPayments", "couponUses", "attributions", "referrals"] },
  { label: "Activity", keys: ["interactions", "pendingSignups", "loginHistory", "blogRedirects"] },
];

/** What the browser needs to draw a screen for a resource. Nothing secret. */
export function resourceMeta(key) {
  const r = RESOURCES[key];
  return {
    key,
    label: r.label,
    singular: r.singular,
    readOnly: Boolean(r.readOnly),
    deleteOnly: Boolean(r.deleteOnly),
    canCreate: !r.readOnly && !r.deleteOnly,
    canEdit: !r.readOnly && !r.deleteOnly,
    canDelete: !r.readOnly,
    hasStatusActions: Boolean(r.statusActions),
    hasPassword: Boolean(r.passwordField),
    hasTwoFactor: Boolean(r.twoFactor),
    columns: r.columns,
    fields: r.fields,
    filters: r.filters || [],
    note: r.note || "",
    keeps: r.keeps || "",
  };
}
