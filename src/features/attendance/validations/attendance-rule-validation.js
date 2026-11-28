import { z } from "zod";
import { MISSED_TREATMENT, PENALTY, RULE_BOUNDS } from "@/features/attendance/constants/attendance-rule-constants";

// Shape and range of an attendance rule set. Whether the actor may act, the default rule's protections and the duplicate checks are decided by
// attendanceRuleService. A blank number is an error, never 0: "not set" must not become a real zero.

const whole = (label, [min, max]) =>
  z
    .union([z.number(), z.string()], { message: `Enter ${label}.` })
    .transform((value) => (typeof value === "number" ? value : value.trim()))
    .refine((value) => value !== "", `Enter ${label}.`)
    .transform((value) => Number(value))
    .refine((value) => Number.isInteger(value), "Enter a whole number.")
    .refine((value) => value >= min && value <= max, `Enter ${label} from ${min} to ${max}.`);

const fields = {
  name: z.string({ message: "Enter a name." }).trim().min(1, "Enter a name.").max(100, "Use at most 100 characters."),
  organizationId: z.preprocess((value) => (value === "" || value === undefined ? null : value), z.coerce.number({ message: "Choose an organization." }).int().min(1).nullable()),
  lateGraceDayMinutes: whole("the daily grace in minutes", RULE_BOUNDS.graceDay),
  lateGraceMonthMinutes: whole("the monthly grace in minutes", RULE_BOUNDS.graceMonth),
  latePenalty: z.enum(Object.values(PENALTY), { message: "Choose what a late costs." }),
  earlyToleranceMinutes: whole("the early-going tolerance in minutes", RULE_BOUNDS.earlyTolerance),
  earlyPenalty: z.enum(Object.values(PENALTY), { message: "Choose what an early going costs." }),
  missedPunchTreatment: z.enum(Object.values(MISSED_TREATMENT), { message: "Choose how a missed punch is treated." }),
  regularizeWithinDays: whole("the days to regularise", RULE_BOUNDS.regularizeDays),
  doubleTapMinutes: whole("the minutes for a double tap", RULE_BOUNDS.doubleTap),
  windowBeforeMinutes: whole("the minutes before the shift", RULE_BOUNDS.windowBefore),
  windowAfterMinutes: whole("the minutes after the shift", RULE_BOUNDS.windowAfter),
  isActive: z.boolean({ message: "Choose active or not." }),
};

const graceOrder = (value, ctx) => {
  if (Number.isInteger(value.lateGraceDayMinutes) && Number.isInteger(value.lateGraceMonthMinutes) && value.lateGraceDayMinutes > value.lateGraceMonthMinutes) {
    ctx.addIssue({ code: "custom", path: ["lateGraceDayMinutes"], message: "The daily grace cannot be more than the monthly grace." });
  }
};

const code = z
  .string({ message: "Enter a code." })
  .trim()
  .toUpperCase()
  .min(1, "Enter a code.")
  .max(20, "Use at most 20 characters.")
  .regex(/^[A-Z0-9_-]+$/, "Use letters, digits, - and _ only.");

// A new rule set.
export const attendanceRuleSchema = z.object({ code, ...fields }).superRefine(graceOrder);

// A change: the code never changes; the form sends the token it loaded (the stale-save guard).
export const updateAttendanceRuleSchema = z
  .object({ ...fields, expectedUpdatedAt: z.string({ message: "Reload the page and try again." }).min(1, "Reload the page and try again.") })
  .superRefine(graceOrder);

export const rulesPageSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(100),
});
