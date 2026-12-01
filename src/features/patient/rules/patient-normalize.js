// Pure helpers that turn what a person typed into what is stored and compared. No database, no framework: the service
// calls them before every write, so the stored columns (mobile_no, full_name_search) always follow one rule.

// Digits only, as a 10-digit Indian mobile number. Accepts +91 / 91 / 0 in front and spaces, dashes and brackets.
// Anything that is not 10 digits afterwards comes back as the plain digits, so the validation can refuse it with a message.
export function normalizeMobile(value) {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

export const isValidMobile = (value) => /^\d{10}$/.test(normalizeMobile(value));

// Name as shown: trimmed, one space between words.
export const cleanName = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

// Name as compared and searched: lower case, letters and digits only (dots in initials, commas, hyphens become spaces).
// \p{M} keeps the vowel signs of Malayalam, Hindi and other scripts attached to their letters.
export function normalizeName(value) {
  return String(value ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();
}

export const nameTokens = (value) => normalizeName(value).split(" ").filter(Boolean);

const MS_PER_YEAR = 365.2425 * 24 * 60 * 60 * 1000;

// Whole years between a birth date and `today` (both "YYYY-MM-DD" or Date). Never stored.
export function ageInYears(dateOfBirth, today = new Date()) {
  const dob = new Date(dateOfBirth);
  const now = new Date(today);
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const birthdayNotYet = now.getUTCMonth() < dob.getUTCMonth() || (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate());
  if (birthdayNotYet) age -= 1;
  return age;
}

// Decision D4: when only an age is known the birth date is estimated as 1 January of the birth year, flagged as estimated.
export function estimatedDobFromAge(ageYears, today = new Date()) {
  const year = new Date(today).getUTCFullYear() - Number(ageYears);
  return `${String(year).padStart(4, "0")}-01-01`;
}

export function isPlausibleDob(dateOfBirth, today = new Date()) {
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime()) || dob > new Date(today)) return false;
  return (new Date(today) - dob) / MS_PER_YEAR <= 120;
}

// "34 y · Male", "~34 y" or "Not recorded": a patient quick-registered at the Appointment screen may have no birth date or gender yet.
const GENDER_WORD = { MALE: "Male", FEMALE: "Female", OTHER: "Other" };
export function ageSexText(patient, today = new Date(), { unit = "y" } = {}) {
  const parts = [];
  if (patient.dateOfBirth) parts.push(`${patient.dobIsEstimated ? "~" : ""}${ageInYears(patient.dateOfBirth, today)} ${unit}`);
  if (patient.gender) parts.push(GENDER_WORD[patient.gender] ?? patient.gender);
  return parts.length ? parts.join(" · ") : "Not recorded";
}
