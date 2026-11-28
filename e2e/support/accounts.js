// Accounts e2e/global-setup.js creates in the throwaway test database. The passwords exist only there.

// Seeded first admin (SUPER_ADMIN); the setup clears its forced password change.
export const ADMIN = { username: "e2e_admin", password: "E2e-Admin-Pass-1", displayName: "System Administrator" };

// Seeded VIEWER role: read-only.
export const VIEWER = { username: "e2e_viewer", password: "E2e-Viewer-Pass-1", displayName: "E2E Viewer" };

// Must choose a new password at first sign-in.
export const NEWBIE = {
  username: "e2e_newbie",
  password: "E2e-Newbie-Pass-1",
  newPassword: "E2e-Newbie-Changed-2",
  displayName: "E2E Newbie",
};

// Used by the lock-out test only.
export const LOCKEE = { username: "e2e_lockee", password: "E2e-Lockee-Pass-1", displayName: "E2E Lockee" };

// An administrator allowed SMS OTP sign-in for these (e2e/otp.spec.js). The mock SMS driver writes each code to
// SMS_MOCK_FILE, which the spec reads.
export const OTPER = { username: "e2e_otper", password: "E2e-Otper-Pass-1", displayName: "E2E OTP User", mobile: "9876543210" };

// The Viewer role held for ONE organization only (organization 1), nothing for the whole campus (e2e/scopes.spec.js).
export const SCOPED = { username: "e2e_scoped", password: "E2e-Scoped-Pass-1", displayName: "E2E Scoped Viewer" };

// Can add and edit users (and open the Users menu) but is NOT a Super Administrator / Administrator, so the
// "Allow sensitive-data access" switch is not offered to it (e2e/sensitive.spec.js).
export const USERMGR = { username: "e2e_usermgr", password: "E2e-Usermgr-Pass-1", displayName: "E2E User Manager" };

// Holds Users and Roles View plus the Settings module gate, but NOT the Users / Roles Access rights (e2e/menu-access.spec.js).
export const NOMENU = { username: "e2e_nomenu", password: "E2e-Nomenu-Pass-1", displayName: "E2E No Menu Access" };

// OTP is allowed but no mobile number is on file, so no code can be sent.
export const NOMOBILE = { username: "e2e_nomobile", password: "E2e-Nomobile-Pass-1", displayName: "E2E No Mobile" };
