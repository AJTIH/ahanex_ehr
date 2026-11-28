// Auth tunables. Read from env with safe defaults (see .env.example).
function int(name, fallback) {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export const authConfig = {
  idleMinutes: int("SESSION_IDLE_MINUTES", 30),
  absoluteHours: int("SESSION_ABSOLUTE_HOURS", 12),
  resetTokenMinutes: int("RESET_TOKEN_MINUTES", 30),
  // Set-password links issued by an administrator live longer than self-service reset links.
  inviteTokenHours: int("INVITE_TOKEN_HOURS", 48),
  loginMaxFailures: int("LOGIN_MAX_FAILURES", 5),
  loginLockMinutes: int("LOGIN_LOCK_MINUTES", 15),
  // A new password may not equal the current one or any of the last (depth - 1) before it.
  passwordHistoryDepth: int("PASSWORD_HISTORY_DEPTH", 5),
};

// Roles whose holders must pass a second factor at every sign-in (comma-separated role codes in
// MFA_REQUIRED_ROLES; an empty value switches the requirement off). Anyone with two-factor already
// enabled is always asked for it, whatever their role.
export function mfaRequiredRoles(env = process.env) {
  return (env.MFA_REQUIRED_ROLES ?? "SUPER_ADMIN,ADMIN")
    .split(",")
    .map((code) => code.trim().toUpperCase())
    .filter(Boolean);
}

// scope -> { max hits, window seconds }
export const rateLimits = {
  LOGIN_IP: { max: 10, windowSeconds: 15 * 60 },
  LOGIN_USER: { max: 5, windowSeconds: 15 * 60 },
  RESET_IP: { max: 5, windowSeconds: 60 * 60 },
  RESET_EMAIL: { max: 3, windowSeconds: 60 * 60 },
  RESET_SUBMIT_IP: { max: 10, windowSeconds: 60 * 60 },
  CHANGE_PW: { max: 5, windowSeconds: 15 * 60 },
  MFA_USER: { max: 5, windowSeconds: 15 * 60 },
  OTP_SEND: { max: 5, windowSeconds: 60 * 60 },
  OTP_VERIFY: { max: 10, windowSeconds: 15 * 60 },
  DOC_SHARE: { max: 20, windowSeconds: 60 * 60 },
  // Revealing a sensitive profile value (PAN, Aadhaar, bank account...) in clear: per user, every attempt counts. Nine fields exist per person, so 20 in
  // ten minutes covers real work and stops a loop over many people. Past the limit the user gets the standard 429 and an audit row (RATE_LIMITED).
  PROFILE_REVEAL: { max: 20, windowSeconds: 10 * 60 },
};

// SMS one-time code: how long it lives, how soon another may be requested and how many wrong tries one code allows.
export const otpPolicy = { ttlSeconds: 5 * 60, resendSeconds: 60, maxAttempts: 5 };
