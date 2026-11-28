import { z } from "zod";
import { expectedUpdatedAt, isBlank } from "@/features/profile/validations/profile-validation";

// Shape and format of the Statutory and Bank sections (doc/plan/plan-profile-3-sensitive.md "Formats").
// Every field is optional with three meanings, so a masked value the screen never knew is never sent back:
//   undefined (key left out)   = keep what is stored
//   "" / null / only spaces    = clear it
//   a string                   = replace it (normalised here, checked against its format)
// No message ever repeats the submitted value, and none of these schemas puts a value in an issue.

const CLEAR = null;

// The value as stored and checked: `strip` removes spaces and hyphens (or only spaces), then upper-case.
const noSpacesOrHyphens = (value) => String(value).replace(/[\s-]+/g, "").toUpperCase();
const noSpaces = (value) => String(value).replace(/\s+/g, "").toUpperCase();

// A keep / clear / replace field. `prepare` normalises a non-blank string; `check` is a zod string schema of the result.
// A non-string (number, object...) is refused with the same message, never coerced.
const keepClearReplace = (prepare, check, message) =>
  z
    .preprocess((value) => {
      if (isBlank(value)) return CLEAR;
      if (typeof value !== "string") return 0; // fails the string check below with `message`
      return prepare(value);
    }, z.string({ message }).pipe(check).nullable())
    .optional();

const format = (regex, message) => z.string().regex(regex, message);
// At most 30 letters, digits, "/" or "-", with at least ONE letter or digit: a value of only hyphens or slashes would be stored with an
// empty last-four, shown as "Not recorded" and could not be cleared (a ghost value).
const upTo30 = (message) => z.string().max(30, message).regex(/^(?=.*[A-Z0-9])[A-Z0-9/-]+$/, message);

export const PAN_MESSAGE = "Enter a valid PAN (5 letters, 4 digits, 1 letter).";
export const AADHAAR_MESSAGE = "Enter a valid Aadhaar number (12 digits, not starting with 0 or 1).";
export const PASSPORT_MESSAGE = "Enter a valid passport number (1 letter and 7 digits).";
export const LICENCE_MESSAGE = "Enter a valid licence number (up to 30 letters, digits, / or -).";
export const PF_MESSAGE = "Enter a valid PF number (up to 30 letters, digits, / or -).";
export const UAN_MESSAGE = "Enter a valid UAN (12 digits).";
export const ESI_MESSAGE = "Enter a valid ESI number (up to 30 letters, digits, / or -).";
export const NPS_MESSAGE = "Enter a valid NPS number (up to 30 letters, digits, / or -).";
export const LWF_MESSAGE = "Enter a valid LWF number (up to 30 letters, digits, / or -).";
export const ACCOUNT_MESSAGE = "Enter a valid account number (6 to 20 digits).";
export const IFSC_MESSAGE = "Enter a valid IFSC (4 letters, 0, then 6 letters or digits).";

export const panField = keepClearReplace(noSpacesOrHyphens, format(/^[A-Z]{5}[0-9]{4}[A-Z]$/, PAN_MESSAGE), PAN_MESSAGE);
// Spaces (and hyphens) are allowed on input: "2345 6789 0123".
export const aadhaarField = keepClearReplace(noSpacesOrHyphens, format(/^[2-9][0-9]{11}$/, AADHAAR_MESSAGE), AADHAAR_MESSAGE);
export const passportField = keepClearReplace(noSpacesOrHyphens, format(/^[A-Z][0-9]{7}$/, PASSPORT_MESSAGE), PASSPORT_MESSAGE);
// Licence (an implementation choice, the plan sets no format), PF, ESI, NPS and LWF: spaces removed, upper-case, at most 30 letters,
// digits, "/" or "-", at least one letter or digit.
export const licenceField = keepClearReplace(noSpaces, upTo30(LICENCE_MESSAGE), LICENCE_MESSAGE);
export const pfNoField = keepClearReplace(noSpaces, upTo30(PF_MESSAGE), PF_MESSAGE);
export const uanField = keepClearReplace(noSpaces, format(/^[0-9]{12}$/, UAN_MESSAGE), UAN_MESSAGE);
export const esiNoField = keepClearReplace(noSpaces, upTo30(ESI_MESSAGE), ESI_MESSAGE);
export const npsNoField = keepClearReplace(noSpaces, upTo30(NPS_MESSAGE), NPS_MESSAGE);
export const lwfNoField = keepClearReplace(noSpaces, upTo30(LWF_MESSAGE), LWF_MESSAGE);
export const accountNoField = keepClearReplace(noSpacesOrHyphens, format(/^[0-9]{6,20}$/, ACCOUNT_MESSAGE), ACCOUNT_MESSAGE);
export const ifscField = keepClearReplace(noSpaces, format(/^[A-Z]{4}0[A-Z0-9]{6}$/, IFSC_MESSAGE), IFSC_MESSAGE);

// Plain (not encrypted) text with the same keep / clear / replace meaning.
const keptText = (max, message) => keepClearReplace((value) => value.trim(), z.string().max(max, message), message);

// A status flag: undefined = keep, otherwise yes / no.
const keptFlag = z
  .preprocess((value) => {
    if (value === undefined) return undefined;
    if (value === true || value === "true" || value === 1 || value === "1" || value === "on") return true;
    if (value === false || value === "false" || value === 0 || value === "0" || isBlank(value)) return false;
    return value;
  }, z.boolean({ message: "Choose yes or no." }).optional())
  .optional();

// A master id: undefined = keep, blank = clear, a positive whole number = replace.
const keptId = z
  .preprocess((value) => {
    if (isBlank(value)) return null;
    if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
    return value;
  }, z.number({ message: "Choose a value from the list." }).int("Choose a value from the list.").positive("Choose a value from the list.").nullable())
  .optional();

export const saveStatutorySchema = z.object({
  pan: panField,
  aadhaar: aadhaarField,
  passport: passportField,
  licence: licenceField,
  pfStatus: keptFlag,
  pfNo: pfNoField,
  uan: uanField,
  esiStatus: keptFlag,
  esiNo: esiNoField,
  npsStatus: keptFlag,
  npsNo: npsNoField,
  lwfStatus: keptFlag,
  lwfNo: lwfNoField,
  expectedUpdatedAt,
});

export const saveBankSchema = z.object({
  bankId: keptId,
  branch: keptText(150, "Use at most 150 characters for the branch."),
  accountNo: accountNoField,
  ifsc: ifscField,
  salaryType: keptText(30, "Use at most 30 characters for the salary type."),
  expectedUpdatedAt,
});

// The fields a Reveal may open (the stored column kinds, never anything else).
export const STATUTORY_REVEAL_FIELDS = ["pan", "aadhaar", "passport", "licence", "pf_no", "uan", "esi_no", "nps_no", "lwf_no"];
export const BANK_REVEAL_FIELDS = ["account_no"];
