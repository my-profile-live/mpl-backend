import mongoose from "mongoose";
import { twoFactorFields } from "./twoFactorFields.js";
import { cleanRichText } from "../utils/richText.js";

const educationSchema = new mongoose.Schema(
  {
    qualification: String,
    specialization: String,
    college: String,
    university: String,
    outOfIndia: { type: Boolean, default: false },
    country: String,
    state: String,
    district: String,
    passingYear: String,
    percentage: String,
  },
  { _id: true }
);

const employmentSchema = new mongoose.Schema(
  {
    companyName: String,
    designation: String,
    joiningDate: String,
    leavingDate: String,
    experience: String,
    salary: String,
    /* Shown to other users as HTML, so it is cleaned on every write. */
    responsibilities: { type: String, set: cleanRichText },
    state: String,
    district: String,
  },
  { _id: true }
);

const jobSeekerSchema = new mongoose.Schema(
  {
    ...twoFactorFields,

    // ── Personal ──────────────────────────────────────
    fullName: { type: String, required: true, trim: true },
    /** Public share handle, e.g. himanshu-kapuriya-k7m2. Never the database id. */
    publicSlug: { type: String, unique: true, sparse: true, index: true },
    photo: { type: String, default: null },
    mobileNumber: { type: String, required: true, unique: true, index: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: true, select: false },
    passwordChangedAt: { type: Date, default: null },
    dob: String,
    gender: { type: String, enum: ["Male", "Female", "Other"] },
    about: { type: String, maxlength: 1000 },
    address: String,
    state: String,
    district: String,
    city: String,
    pinCode: String,

    // ── Professional ──────────────────────────────────
    currentJobTitle: String,
    currentCompany: String,
    totalExperience: String,
    relevantExperience: String,
    currentSalary: String,
    expectedSalary: String,
    noticePeriod: String,
    preferredIndustry: String,
    preferredJobState: String,
    preferredJobCity: String,
    preferredJobLocation: String,
    jobType: String,
    wfh: { type: String, enum: ["Yes", "No", "Hybrid"] },
    languagesKnown: { type: [String], default: [] },

    // ── History ───────────────────────────────────────
    employmentHistory: { type: [employmentSchema], default: [] },
    education: { type: [educationSchema], default: [] },

    // ── Skills & preferences ──────────────────────────
    skills: { type: [String], default: [] },
    hobbies: { type: [String], default: [] },
    willingToTravel: { type: Boolean, default: false },
    readyToRelocate: { type: Boolean, default: false },
    immediateJoining: { type: Boolean, default: false },
    preferredSalary: String,
    preferredState: String,
    preferredDistrict: String,
    preferredCity: String,

    // ── Account / verification state ──────────────────
    isMobileVerified: { type: Boolean, default: false },
    isEmailVerified: { type: Boolean, default: false },
    profileCompletion: { type: Number, default: 0 },
    status: { type: String, enum: ["Active", "Inactive"], default: "Active" },

    // ── Plan / leads ──────────────────────────────────
    currentPlan: { type: String, default: null },
    planExpiry: { type: Date, default: null },
    leadsRemaining: { type: Number, default: 0 },

    // ── Payment ───────────────────────────────────────
    paymentDone: { type: Boolean, default: false },
    paymentAmount: { type: Number, default: 0 },
    paymentAt: { type: Date, default: null },
    paymentId: { type: String, default: null },   /* ✅ NEW — mirrors Company */
     hasSeenWelcome: { type: Boolean, default: false },

    // ── Referral program ──────────────────────────────
    referralCode: { type: String, uppercase: true, trim: true, default: undefined },
    referralEligible: { type: Boolean, default: false },
    referralEligibleAt: { type: Date, default: null },

    lastLoginAt: Date,

    /* Per-account permission overrides set in the control center, for example { referral: false }. */
    permissionOverrides: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

jobSeekerSchema.index({ referralCode: 1 }, { unique: true, partialFilterExpression: { referralCode: { $type: "string" } } });

jobSeekerSchema.index({
  fullName: "text",
  currentJobTitle: "text",
  skills: "text",
  currentCompany: "text",
});

export default mongoose.model("JobSeeker", jobSeekerSchema);