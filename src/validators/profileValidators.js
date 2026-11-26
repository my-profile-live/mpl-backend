import { z } from "zod";
import { websiteField } from "../utils/website.js";
import { dobError, officeTimingError } from "../utils/profileFields.js";

/* Both update schemas are fully .partial() - PATCH-style updates where the
   client only sends the fields that changed (same UX as ProfileEdit.jsx's
   tabbed form saving one section at a time). */

export const updateJobSeekerSchema = z
  .object({
    fullName: z.string().min(1),
    dob: z.string(),
    gender: z.enum(["Male", "Female", "Other"]),
    about: z.string().max(1000),
    address: z.string(),
    state: z.string(),
    district: z.string(),
    city: z.string(),
    pinCode: z.string().regex(/^\d{6}$/, "PIN code must be exactly 6 digits"),
    currentJobTitle: z.string(),
    currentCompany: z.string(),
    totalExperience: z.string(),
    relevantExperience: z.string(),
    currentSalary: z.string(),
    expectedSalary: z.string(),
    noticePeriod: z.string(),
    preferredIndustry: z.string(),
    preferredJobState: z.string(),
    preferredJobCity: z.string(),
    jobType: z.string(),
    wfh: z.enum(["Yes", "No", "Hybrid"], { error: "Choose Yes, No or Hybrid" }),
    languagesKnown: z.array(z.string()),
    employmentHistory: z.array(z.record(z.string(), z.any())),
    education: z.array(z.record(z.string(), z.any())),
    skills: z.array(z.string()),
    hobbies: z.array(z.string()),
    willingToTravel: z.boolean(),
    readyToRelocate: z.boolean(),
    immediateJoining: z.boolean(),
    preferredSalary: z.string(),
    preferredState: z.string(),
    preferredDistrict: z.string(),
    preferredCity: z.string(),
  })
  .partial()
  .superRefine((data, ctx) => {
    if (data.dob) {
      const message = dobError(data.dob);
      if (message) ctx.addIssue({ code: "custom", path: ["dob"], message });
    }
  });

export const updateCompanySchema = z
  .object({
    companyName: z.string().min(1),
    companyType: z.string(),
    industry: z.string(),
    website: websiteField(),
    gstNumber: z.string(),
    cinNumber: z.string(),
    contactPersonName: z.string(),
    designation: z.string(),
    officeAddress: z.string(),
    state: z.string(),
    district: z.string(),
    city: z.string(),
    pinCode: z.string().regex(/^\d{6}$/, "PIN code must be exactly 6 digits"),
    companyDescription: z.string(),
    yearOfEstablishment: z.string(),
    numberOfEmployees: z.string(),
    productsServices: z.string(),
    workingDays: z.string(),
    officeTiming: z.string(),
  })
  .partial()
  .superRefine((data, ctx) => {
    if (data.officeTiming) {
      const message = officeTimingError(data.officeTiming);
      if (message) ctx.addIssue({ code: "custom", path: ["officeTiming"], message });
    }
    if (data.numberOfEmployees != null && String(data.numberOfEmployees).trim()) {
      const digits = String(data.numberOfEmployees).replace(/,/g, "");
      if (!/^[0-9]+$/.test(digits) || Number(digits) <= 0) {
        ctx.addIssue({ code: "custom", path: ["numberOfEmployees"], message: "Enter a number of employees above 0" });
      }
    }
  });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z
    .string()
    .min(8, "Must be at least 8 characters")
    .regex(/[a-z]/, "Must contain a lowercase letter")
    .regex(/[A-Z]/, "Must contain an uppercase letter")
    .regex(/[0-9]/, "Must contain a number"),
});
