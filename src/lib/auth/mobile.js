// Mobile numbers for SMS sign-in codes. Stored as the 10 digits of an Indian mobile number (no +91, spaces or dashes).
// Pure helpers with no imports, so forms, services and tests can share them.

const INDIAN_MOBILE = /^[6-9]\d{9}$/;

// "+91 98765-43210" / "098765 43210" -> "9876543210"; anything that is not a valid number -> null.
export function normaliseMobile(input) {
  const digits = String(input ?? "").replace(/\D/g, "");
  const national = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
  return INDIAN_MOBILE.test(national) ? national : null;
}

// "9876543210" -> "••••••3210": enough for the person to recognise their phone, nothing more.
export function maskMobile(mobile) {
  const digits = String(mobile ?? "").replace(/\D/g, "");
  return digits.length < 4 ? "••••" : `${"•".repeat(Math.max(digits.length - 4, 4))}${digits.slice(-4)}`;
}
