import { z } from "zod";
import { STAGES } from "@/features/employment-category/constants/stages";
import { campusToday } from "@/features/employee/rules/termRules";

// CLOSED is a term that ended by renewal / conversion; it can be shown but never chosen by hand (the service refuses it).
export const EMPLOYEE_STATUSES = ["ACTIVE", "CLOSED", "LEFT"];
// Why an employment ended (employments.end_reason).
export const END_REASONS = ["RESIGNED", "TERMINATED", "RETIRED", "COMPLETED", "ABSCONDED", "DECEASED", "OTHER"];
export const END_REASON_LABELS = { RESIGNED: "Resigned", TERMINATED: "Terminated", RETIRED: "Retired", COMPLETED: "Training or contract completed", ABSCONDED: "Absconded", DECEASED: "Deceased", OTHER: "Other" };

const blankToNull = (value) => (value === "" || value === undefined ? null : value);

const fullName = z.string().trim().min(1, "Enter the full name.").max(150);
const mobileNo = z.preprocess(blankToNull, z.string().trim().regex(/^\+?[0-9 ]{7,20}$/, "Enter a valid mobile number.").nullable());
// The mobile number is mandatory when an employee is ADDED (an older stored employee may have none, so the edit form keeps it optional).
const requiredMobileNo = z.string({ message: "Enter the mobile number." }).trim().min(1, "Enter the mobile number.").regex(/^\+?[0-9 ]{7,20}$/, "Enter a valid mobile number.");
const optionalPhone = z.preprocess(blankToNull, z.string().trim().regex(/^\+?[0-9 ]{7,20}$/, "Enter a valid phone number.").nullable());
const email = z.preprocess(blankToNull, z.string().trim().max(190).email("Enter a valid email address.").nullable());
// A calendar day as the browser's date field sends it. It must be a real date.
export const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.")
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value, "Enter a real date.");
const optionalDay = z.preprocess(blankToNull, day.nullable());
const birthDay = z.preprocess(
  blankToNull,
  day.refine((value) => value >= "1900-01-01", "The date of birth cannot be before 1 January 1900.").refine((value) => value <= campusToday(), "The date of birth cannot be in the future.").nullable(),
);
const id = (message) => z.coerce.number({ message }).int().positive(message);

const optionalId = z.preprocess(blankToNull, z.coerce.number().int().positive().nullable());

// One address of the add form. District, state and nation are NOT sent: the server derives them from the locality ("region").
const addressInput = z.object({
  line1: z.string({ message: "Enter address line 1." }).trim().min(1, "Enter address line 1.").max(150, "Use at most 150 characters."),
  line2: z.preprocess(blankToNull, z.string().trim().max(150, "Use at most 150 characters.").nullable()),
  pincode: z.preprocess(blankToNull, z.string().trim().regex(/^[0-9]{6}$/, "Enter a 6-digit PIN code.").nullable()),
  localityId: id("Choose a region (locality)."),
});

// The Emp ID and Emp No are issued by the server (never typed): there is no number field here.
export const createEmployeeSchema = z.object({
  fullName,
  mobileNo: requiredMobileNo,
  secondaryPhone: optionalPhone,
  landline: optionalPhone,
  email,
  dateOfBirth: birthDay,
  gender: z.enum(["MALE", "FEMALE", "OTHER"], { message: "Choose a gender." }),
  bloodGroupId: id("Choose a blood group."),
  religionId: id("Choose a religion."),
  gradeId: id("Choose a grade."),
  isDoctor: z.boolean().default(false),
  doctorTypeId: optionalId,
  permanent: addressInput,
  presentSameAsPermanent: z.boolean().default(false),
  present: z.preprocess((value) => (value && typeof value === "object" && Object.values(value).every((part) => part === "" || part === null || part === undefined) ? null : blankToNull(value)), addressInput.nullable()),
  organizationId: id("Choose an organization."),
  departmentId: id("Choose a department."),
  designationId: id("Choose a designation."),
  employmentCategoryId: id("Choose an employment category."),
  staffGroupId: optionalId,
  previousPersonId: optionalId, // the person worked here before: a new employment, or the old Emp ID after training
  joinedOn: optionalDay,
}).superRefine((data, ctx) => {
  if (data.isDoctor && !data.doctorTypeId) ctx.addIssue({ code: "custom", path: ["doctorTypeId"], message: "Choose the doctor type." });
  if (!data.presentSameAsPermanent && !data.present) ctx.addIssue({ code: "custom", path: ["present", "line1"], message: "Enter the present address, or tick \"same as permanent\"." });
});

// The mobile number / e-mail the edit form LOADED (optional: absent = an older caller). A blank becomes null; no format check, a stored value may be legacy.
const loadedContact = z.string().trim().max(190).transform((value) => (value === "" ? null : value)).nullable().optional();

// The organization may change: a transfer keeps both numbers (the change is a new assignment, effective on `effectiveFrom`).
export const updateEmployeeSchema = z
  .object({
    fullName,
    mobileNo,
    email,
    loadedMobileNo: loadedContact,
    loadedEmail: loadedContact,
    organizationId: id("Choose an organization."),
    departmentId: id("Choose a department."),
    designationId: id("Choose a designation."),
    staffGroupId: optionalId,
    joinedOn: optionalDay,
    effectiveFrom: optionalDay, // needed only when the organization, department or designation changes
    status: z.enum(EMPLOYEE_STATUSES),
    leftOn: optionalDay,
    endReason: z.preprocess(blankToNull, z.enum(END_REASONS).nullable()),
  })
  .superRefine((data, ctx) => {
    if (data.status === "LEFT" && !data.leftOn) ctx.addIssue({ code: "custom", path: ["leftOn"], message: "Enter the day the employee left." });
    if (data.status === "ACTIVE" && data.leftOn) ctx.addIssue({ code: "custom", path: ["leftOn"], message: "Clear this date, or set the status to Left." });
    if (data.joinedOn && data.leftOn && data.leftOn < data.joinedOn) ctx.addIssue({ code: "custom", path: ["leftOn"], message: "This cannot be before the joining date." });
  });

// "Change designation": only the new designation and the day it takes effect. The organization and department stay as they are.
export const changeDesignationSchema = z.object({
  designationId: id("Choose a designation."),
  effectiveFrom: z.string({ message: "Enter the date the new designation takes effect." }).pipe(day),
});

// The list's filters, read from the URL. A bad value is dropped, never an error.
export const employeeFilterSchema = z.object({
  q: z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, 60) : ""), z.string()),
  organizationId: z.preprocess((v) => (/^\d+$/.test(String(v ?? "")) ? Number(v) : null), z.number().nullable()),
  departmentId: z.preprocess((v) => (/^\d+$/.test(String(v ?? "")) ? Number(v) : null), z.number().nullable()),
  // Default: the people who work here now. "ALL" shows those who left as well.
  status: z.preprocess((v) => (v === "LEFT" || v === "ALL" ? v : "ACTIVE"), z.enum(["ACTIVE", "LEFT", "ALL"])),
  stage: z.preprocess((v) => (STAGES.includes(v) ? v : null), z.enum(STAGES).nullable()),
});

// The search and filters of the Renewal / Confirmation and Probation confirmation lists. Anything unknown is dropped, never an error.
export const dueFilterSchema = z.object({
  q: z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, 60) : ""), z.string()),
  organizationId: z.preprocess((v) => (/^\d+$/.test(String(v ?? "")) ? Number(v) : null), z.number().nullable()),
  departmentId: z.preprocess((v) => (/^\d+$/.test(String(v ?? "")) ? Number(v) : null), z.number().nullable()),
  stage: z.preprocess((v) => (STAGES.includes(v) ? v : null), z.enum(STAGES).nullable()),
  due: z.preprocess((v) => (v === "OVERDUE" ? v : "ALL"), z.enum(["ALL", "OVERDUE"])),
});

// What HR sends for approval from Renewal / Confirmation: renew for another term, convert to permanent, or close the contract. Renew and convert
// need the category and the start day of the next term; closing needs neither (it takes effect on the term's end day, read by the server).
export const RENEWAL_ACTIONS = ["RENEW", "CONVERT", "CLOSE"];
export const renewalRequestSchema = z
  .object({
    action: z.enum(RENEWAL_ACTIONS, { message: "Choose renew, convert or close." }),
    categoryId: id("Choose an employment category.").nullish(),
    termStart: day.nullish(),
  })
  .superRefine((data, ctx) => {
    if (data.action === "CLOSE") return;
    if (data.categoryId == null) ctx.addIssue({ code: "custom", path: ["categoryId"], message: "Choose an employment category." });
    if (!data.termStart) ctx.addIssue({ code: "custom", path: ["termStart"], message: "Enter the date the next term starts." });
  });

// "Approve and issue next term" (a renewal or a conversion). The category and the start day are checked against the policy in the service.
export const issueTermSchema = z.object({
  action: z.enum(["RENEW", "CONVERT"], { message: "Choose renew or convert." }),
  categoryId: id("Choose an employment category."),
  termStart: day,
});
