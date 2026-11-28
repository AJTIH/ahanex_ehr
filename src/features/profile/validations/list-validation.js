import { z } from "zod";
import { campusToday } from "@/features/employee/rules/termRules";
import { GENDERS, PASS_FAILS } from "@/features/profile/lib/profile-constants";
import { blankToNull, choice, flag, isBlank, mobile, optionalId, text } from "@/features/profile/validations/profile-validation";

// Shape and format of the four list sections. Which master rows are allowed, the person-bound row, scope, the 100-row bound and the
// row-level lock are the services' job. An unknown key (a "salary" sent by hand, say) is dropped, never stored.

const required = (max, message) => z.string({ message }).trim().min(1, message).max(max, `Use at most ${max} characters.`);
const requiredId = (message) => z.coerce.number({ message }).int(message).positive(message);

const real = (value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
// An optional calendar day as the browser's date field sends it: a real date, not before `minDay`.
const day = (minDay, tooEarly) =>
  z.preprocess(
    blankToNull,
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.").refine(real, "Enter a real date.").refine((value) => value >= minDay, tooEarly).nullable(),
  );

// The id of a row and the token it was loaded with (a row's own updated_at, ISO text with milliseconds).
export const rowIdSchema = z.preprocess(
  (value) => (typeof value === "string" ? (/^\d+$/.test(value.trim()) ? Number(value.trim()) : Number.NaN) : value),
  z.number({ message: "Choose a valid entry." }).int("Choose a valid entry.").positive("Choose a valid entry.").max(Number.MAX_SAFE_INTEGER, "Choose a valid entry."),
);
const rowToken = z.string({ message: "Reload the page and try again." }).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "Reload the page and try again.");
export const rowRefSchema = z.object({ expectedUpdatedAt: rowToken });
// update = the fields plus the token; built per section below.
const withToken = (shape) => z.object({ ...shape, expectedUpdatedAt: rowToken });

// ---- Relatives ----

const MRD = /^[A-Za-z0-9/-]{3,30}$/;
const mrdNumber = z.preprocess(
  (value) => (isBlank(value) ? "" : String(value).trim().toUpperCase()),
  z.string().min(1, "Enter the MRD number.").regex(MRD, "Use 3 to 30 letters, digits, / or -."),
);
const approxAge = z.preprocess(blankToNull, z.coerce.number({ message: "Enter the age in years." }).int("Enter whole years.").min(0, "The age cannot be negative.").max(120, "The age cannot be more than 120.").nullable());
const relativeDob = z.preprocess(
  blankToNull,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date of birth.")
    .refine(real, "Enter a real date.")
    .refine((value) => value >= "1900-01-01", "The date of birth cannot be before 1 January 1900.")
    .refine((value) => value <= campusToday(), "The date of birth cannot be in the future.")
    .nullable(),
);

const relativeShape = {
  relation: required(40, "Enter the relation."),
  name: required(150, "Enter the name."),
  sex: choice(GENDERS, "Choose a sex from the list."),
  dateOfBirth: relativeDob,
  approxAge,
  mobile,
  address: text(300),
  mrdNumber,
};
const eitherAgeOrBirthday = (value, context) => {
  if (value.dateOfBirth && value.approxAge !== null && value.approxAge !== undefined) {
    context.addIssue({ code: "custom", path: ["approxAge"], message: "Enter the date of birth or an approximate age, not both." });
  }
};
export const relativeSchema = z.object(relativeShape).superRefine(eitherAgeOrBirthday);
export const relativeUpdateSchema = withToken(relativeShape).superRefine(eitherAgeOrBirthday);

// ---- Qualifications ----

const qualificationYear = z.preprocess(
  blankToNull,
  z.coerce
    .number({ message: "Enter the year." })
    .int("Enter a year.")
    .min(1950, "The year cannot be before 1950.")
    .refine((value) => value <= Number(campusToday().slice(0, 4)) + 1, "The year is too far in the future.")
    .nullable(),
);
const qualificationShape = {
  educationLevelId: requiredId("Choose an education level."),
  courseId: requiredId("Choose a course."),
  specializationId: optionalId,
  boardId: optionalId,
  universityId: optionalId,
  year: qualificationYear,
  markOrGrade: text(40),
  passFail: choice(PASS_FAILS, "Choose pass or fail."),
};
export const qualificationSchema = z.object(qualificationShape);
export const qualificationUpdateSchema = withToken(qualificationShape);

// ---- Registrations ----

const registrationShape = {
  registrationCouncilId: requiredId("Choose a registration council."),
  registrationNo: required(60, "Enter the registration number."),
  validUntil: day("1950-01-01", "The date cannot be before 1950."),
  renewalChallanNo: text(60),
  renewalValidUntil: day("1950-01-01", "The date cannot be before 1950."),
};
export const registrationSchema = z.object(registrationShape);
export const registrationUpdateSchema = withToken(registrationShape);

// ---- Experience ----

const experienceShape = {
  institution: required(150, "Enter the institution."),
  isOwnHospital: flag,
  designation: text(150),
  fromOn: day("1900-01-01", "The date cannot be before 1900."),
  toOn: day("1900-01-01", "The date cannot be before 1900."),
};
const startBeforeEnd = (value, context) => {
  if (value.fromOn && value.toOn && value.fromOn > value.toOn) {
    context.addIssue({ code: "custom", path: ["toOn"], message: "The end date cannot be before the start date." });
  }
};
export const experienceSchema = z.object(experienceShape).superRefine(startBeforeEnd);
export const experienceUpdateSchema = withToken(experienceShape).superRefine(startBeforeEnd);
