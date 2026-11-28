// Pure rule for "does this session still owe a second factor?". Kept free of imports so it can be
// unit-tested and used by both getCurrentUser() and the login service.
//   required = holds a role listed in MFA_REQUIRED_ROLES, was marked "require two-factor" by an administrator
//              (users.mfa_required), already has two-factor enabled, or was allowed SMS OTP sign-in by an
//              administrator (users.otp_enabled)
//   userDisabled = an administrator switched two-factor off for this user (users.mfa_disabled): never asked, whatever
//              the other rules say. Only a Super Administrator / Administrator can set it (userService).
//   pending  = required and this session has not passed it yet
//   state    = ENROL (no authenticator confirmed yet) | VERIFY (enter an authenticator code) |
//              OTP (SMS code is the only second factor the user has)
//   otpAllowed = the user may also pick "send me an SMS code" instead of the authenticator
export function mfaStatus({
  roleCodes = [],
  requiredRoles = [],
  enabled = false,
  userRequired = false,
  userDisabled = false,
  otpEnabled = false,
  verifiedAt = null,
}) {
  const ownRule = enabled || userRequired || otpEnabled || roleCodes.some((code) => requiredRoles.includes(String(code).toUpperCase()));
  const required = userDisabled ? false : ownRule;
  return {
    mfaRequired: required,
    mfaPending: required && !verifiedAt,
    mfaState: enabled ? "VERIFY" : otpEnabled ? "OTP" : "ENROL",
    otpAllowed: otpEnabled,
  };
}
