// Fixed lists of the employee profile. The codes are what the database stores (ENUM / CHECK in migration 0048);
// the labels are what a person reads. No "server-only": the forms import this file too.

export const LANGUAGE_CODES = ["MALAYALAM", "HINDI", "ENGLISH", "TAMIL", "ARABIC", "OTHER"];
export const LANGUAGE_LABELS = { MALAYALAM: "Malayalam", HINDI: "Hindi", ENGLISH: "English", TAMIL: "Tamil", ARABIC: "Arabic", OTHER: "Other" };

export const GENDERS = ["MALE", "FEMALE", "OTHER"];
export const GENDER_LABELS = { MALE: "Male", FEMALE: "Female", OTHER: "Other" };

export const MARITAL_STATUSES = ["SINGLE", "MARRIED", "WIDOWED", "DIVORCED", "SEPARATED"];
export const MARITAL_STATUS_LABELS = { SINGLE: "Single", MARRIED: "Married", WIDOWED: "Widowed", DIVORCED: "Divorced", SEPARATED: "Separated" };

export const VERIFICATION_STATUSES = ["PENDING", "VERIFIED", "FAILED"];
export const VERIFICATION_STATUS_LABELS = { PENDING: "Pending", VERIFIED: "Verified", FAILED: "Failed" };

export const ADDRESS_KINDS = ["PERMANENT", "PRESENT"];
export const ADDRESS_KIND_LABELS = { PERMANENT: "Permanent address", PRESENT: "Present address" };

// The editable sections; each has its own optimistic-lock token in person_profile_sections (STATUTORY and BANK: migration 0050).
export const PROFILE_SECTIONS = ["PERSONAL", "CONTACT", "LANGUAGES", "VERIFICATION", "STATUTORY", "BANK"];

// ---- Plan 2: the four repeating-row sections ----
// At most this many ACTIVE rows per person and section (a bound with a plain message).
export const LIST_ROW_LIMIT = 100;
// The text the service throws for a row saved on a stale token (errors.conflict in the list services); the page shows it with a Reload button.
export const ROW_CONFLICT_MESSAGE = "This entry was changed by someone else. Reload and try again.";
export const PASS_FAILS = ["PASS", "FAIL"];
export const PASS_FAIL_LABELS = { PASS: "Pass", FAIL: "Fail" };

// ---- Plan 4: documents and photo ----
export const DOCUMENT_KINDS = ["CERTIFICATE", "ID_PROOF", "APPOINTMENT_LETTER", "EXPERIENCE_LETTER", "OTHER"];
export const DOCUMENT_KIND_LABELS = { CERTIFICATE: "Certificate", ID_PROOF: "ID proof", APPOINTMENT_LETTER: "Appointment letter", EXPERIENCE_LETTER: "Experience letter", OTHER: "Other" };
// At most this many ACTIVE documents per person (a bound with a plain message). The photo does not count.
export const MAX_DOCUMENTS = 50;
// The file-engine purpose a kind is uploaded and stored under: an ID proof is the sensitive, view-only purpose.
export const PURPOSE_OF_KIND = (kind) => (kind === "ID_PROOF" ? "PROFILE_ID_DOCUMENT" : "PROFILE_DOCUMENT");
export const PHOTO_PURPOSE = "PROFILE_PHOTO";
export const PHOTO_EXTENSIONS = ["png", "jpg", "jpeg", "webp"];
