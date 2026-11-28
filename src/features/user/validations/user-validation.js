import { z } from "zod";
import { normaliseMobile } from "@/lib/auth/mobile";
import { passwordSchema } from "@/features/auth/validations/auth-validation";

const idSchema = z.coerce.number().int().positive();

const emailField = z
  .string()
  .trim()
  .max(190)
  .transform((v) => (v === "" ? null : v))
  .pipe(z.union([z.null(), z.string().email("Enter a valid email address.")]))
  .optional();

// Optional 10-digit Indian mobile number for SMS sign-in codes ("+91 98765-43210" is tidied to 9876543210;
// empty clears it).
const mobileField = z
  .string()
  .trim()
  .max(20)
  .transform((value, ctx) => {
    if (value === "") return null;
    const mobile = normaliseMobile(value);
    if (!mobile) {
      ctx.addIssue({ code: "custom", message: "Enter a valid 10-digit mobile number." });
      return z.NEVER;
    }
    return mobile;
  });

// Optional; "" clears it. Only decides which placeholder portrait the module picker shows.
export const GENDERS = ["MALE", "FEMALE"];
const genderField = z
  .enum(["", ...GENDERS])
  .transform((value) => (value === "" ? null : value));

export const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters.")
    .max(50)
    .regex(/^[A-Za-z0-9._-]+$/, "Use letters, numbers, dot, dash or underscore only."),
  displayName: z.string().trim().min(1, "Enter the full name.").max(150),
  email: emailField,
  mobile: mobileField.optional(),
  gender: genderField.optional(),
  temporaryPassword: passwordSchema,
  // Roles to grant at creation: one entry per role at a campus (duplicates are dropped).
  assignments: z
    .array(z.object({ roleId: idSchema, campusId: idSchema }))
    .max(60)
    .default([])
    .transform((pairs) => {
      const seen = new Set();
      return pairs.filter((p) => {
        const key = `${p.campusId}:${p.roleId}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }),
  // Sign-in & security options (defaults match the old behaviour: active, must change password, no extra MFA).
  allowSignIn: z.boolean().default(true),
  forcePasswordChange: z.boolean().default(true),
  requireMfa: z.boolean().default(false),
  // Administrator's switch for SMS one-time codes at sign-in; needs a mobile number.
  allowOtp: z.boolean().default(false),
  // Second key to sensitive employee data; only a Super Administrator / Administrator may set it (checked in the service).
  allowSensitive: z.boolean().default(false),
  // Takes the user out of the second-factor step at sign-in; only a Super Administrator / Administrator may set it.
  disableMfa: z.boolean().default(false),
  sendSetPasswordLink: z.boolean().default(false),
});

// "Create login" on the Employees list: the name, mobile and link come from the employee; the password is generated.
// "Applies to" of a role given while creating a login for an employee: the organization / department are the employee's own,
// so the form never sends a target id (the service reads it from the employee record).
export const LOGIN_ROLE_SCOPES = ["CAMPUS", "ORGANIZATION", "DEPARTMENT", "SELF"];

export const createEmployeeUserSchema = z.object({
  username: createUserSchema.shape.username,
  email: emailField,
  // Optional: left out (or null) = the login is created without a role, to be given later under Users.
  roleId: idSchema.nullish(),
  scopeType: z.enum(LOGIN_ROLE_SCOPES).default("CAMPUS"),
});

export const updateUserSchema = z.object({
  displayName: z.string().trim().min(1, "Enter the full name.").max(150),
  email: emailField,
  // Left out = unchanged; "" clears the number.
  mobile: mobileField.optional(),
  // Left out = unchanged; "" clears it.
  gender: genderField.optional(),
  allowOtp: z.boolean().optional(),
  allowSensitive: z.boolean().optional(),
  // Left out = unchanged.
  disableMfa: z.boolean().optional(),
  // The employee (person) this login belongs to. Left out = unchanged; null = unlink.
  personId: z.number().int().positive().nullable().optional(),
});

export const userStatusSchema = z.enum(["ACTIVE", "LOCKED", "DISABLED"]);

// Which part of the campus the role covers: the whole campus, one organization, one department, or only the user's own
// records. An organization / department needs its id; the other two must not have one.
export const SCOPE_TYPES = ["CAMPUS", "ORGANIZATION", "DEPARTMENT", "SELF"];

export const assignRoleSchema = z
  .object({
    roleId: idSchema,
    campusId: idSchema,
    scopeType: z.enum(SCOPE_TYPES).default("CAMPUS"),
    scopeId: idSchema.nullish(),
  })
  .superRefine((value, ctx) => {
    const needsId = value.scopeType === "ORGANIZATION" || value.scopeType === "DEPARTMENT";
    if (needsId && value.scopeId == null) {
      ctx.addIssue({ code: "custom", path: ["scopeId"], message: value.scopeType === "ORGANIZATION" ? "Choose the organization." : "Choose the department." });
    }
    if (!needsId && value.scopeId != null) {
      ctx.addIssue({ code: "custom", path: ["scopeId"], message: "This scope does not take an organization or department." });
    }
  })
  .transform((value) => ({ ...value, scopeId: value.scopeId ?? null }));

// Client-side form schema: the typed fields only (the ticked roles are sent from component state).
export const userFormSchema = createUserSchema.omit({ assignments: true });
export const userEditFormSchema = updateUserSchema;
