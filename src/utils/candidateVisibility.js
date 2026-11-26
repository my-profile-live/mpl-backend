/**
 * A job seeker profile is public only after payment.
 * The trial is ₹1 for a job seeker and ₹99 for a company, for 3 months. A longer plan selected at signup is a higher amount.
 * ₹0, including the account created at email OTP, stays hidden.
 */
export const MIN_PUBLIC_PAYMENT_RUPEES = 1;

export function paidCandidateQuery(now = new Date()) {
  return {
    paymentDone: true,
    paymentAmount: { $gte: MIN_PUBLIC_PAYMENT_RUPEES },
    status: { $ne: "Inactive" },
    /* An account can be hidden from company searches from the control center. */
    "permissionOverrides.searchable": { $ne: false },
    currentPlan: { $type: "string", $ne: "" },
    planExpiry: { $gt: now },
  };
}
