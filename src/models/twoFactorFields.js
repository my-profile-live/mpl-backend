/** Two-factor login (authenticator app) fields, shared by every kind of account. Secrets are never selected by default. */
export const twoFactorFields = {
  totpEnabled: { type: Boolean, default: false },
  totpSecretEnc: { type: String, default: null, select: false },
  totpPendingEnc: { type: String, default: null, select: false },
  recoveryCodeHashes: { type: [String], default: [], select: false },
  /* The last 30-second window whose code was accepted, so a code cannot be used twice. */
  totpLastStep: { type: Number, default: 0, select: false },
  twoFactorFails: { type: Number, default: 0, select: false },
  twoFactorLockedUntil: { type: Date, default: null, select: false },
};

export const TWO_FACTOR_SELECT = "+totpSecretEnc +totpPendingEnc +recoveryCodeHashes +totpLastStep +twoFactorFails +twoFactorLockedUntil";
export const TWO_FACTOR_SECRET_KEYS = ["totpSecretEnc", "totpPendingEnc", "recoveryCodeHashes", "totpLastStep", "twoFactorFails", "twoFactorLockedUntil"];
