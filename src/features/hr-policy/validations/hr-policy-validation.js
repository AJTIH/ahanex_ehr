import { z } from "zod";

// The policy numbers HR may change without a release (HR Policy - TMC, Draft 2). Ranges keep a typing mistake from
// switching a rule off ("0 days for probation").
export const POLICY_RANGES = {
  reengageMaxGapDays: { min: 0, max: 365 },
  probationDays: { min: 30, max: 365 },
  probationExtensionMaxDays: { min: 0, max: 120 },
  probationTotalMaxDays: { min: 30, max: 540 },
  renewalReviewDays: { min: 7, max: 180 },
  probationAutoConfirmDays: { min: 0, max: 60 },
  graceMonthMinutes: { min: 0, max: 600 },
  graceDayMaxMinutes: { min: 0, max: 600 },
  oneHourPerYear: { min: 0, max: 60 },
  oneHourPerMonth: { min: 0, max: 60 },
  regularizeLevel1Max: { min: 1, max: 60 },
  regularizeLevel2Max: { min: 1, max: 60 },
  regularizeMonthMax: { min: 1, max: 31 },
  attendanceLockDay: { min: 1, max: 28 },
  leaveMaxConsecutiveDays: { min: 1, max: 60 },
  leaveDirectorAboveDays: { min: 1, max: 60 },
  leaveWindowDays: { min: 1, max: 60 },
  leaveWindowMaxDays: { min: 1, max: 60 },
  compOffWithinDays: { min: 1, max: 365 },
  hodApprovalDays: { min: 1, max: 30 },
  joiningBackdateMaxDays: { min: 0, max: 183 },
  joiningFutureMaxDays: { min: 0, max: 365 },
};

export const POLICY_DEFAULTS = {
  reengageMaxGapDays: 30,
  probationDays: 180,
  probationExtensionMaxDays: 60,
  probationTotalMaxDays: 240,
  renewalReviewDays: 60,
  autoRenewEnabled: false,
  probationAutoConfirmEnabled: false,
  probationAutoConfirmDays: 7,
  autoCloseTraineeEnabled: false,
  workerTime: "00:30",
  graceMonthMinutes: 90,
  graceDayMaxMinutes: 30,
  oneHourPerYear: 6,
  oneHourPerMonth: 1,
  regularizeLevel1Max: 3,
  regularizeLevel2Max: 6,
  regularizeMonthMax: 1,
  attendanceLockDay: 1,
  attendanceLockTime: "18:00",
  leaveMaxConsecutiveRuleEnabled: true,
  leaveDirectorRuleEnabled: true,
  leaveWindowRuleEnabled: true,
  leaveMaxConsecutiveDays: 5,
  leaveDirectorAboveDays: 4,
  leaveWindowDays: 30,
  leaveWindowMaxDays: 4,
  compOffWithinDays: 60,
  hodApprovalDays: 3,
  joiningBackdateMaxDays: 30,
  joiningFutureMaxDays: 30,
};

// The settings that hold a 24-hour HH:MM time rather than a number.
export const TIME_SETTINGS = new Set(["workerTime", "attendanceLockTime"]);

// 24-hour HH:MM, two digits each ("24:00" and "7:5" are refused).
export const WORKER_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const days = (key, label, unit = "days") => {
  const { min, max } = POLICY_RANGES[key];
  return z.number({ message: `Enter the ${label}.` }).int(`Enter whole ${unit}.`).min(min, `Enter at least ${min} ${unit}.`).max(max, `Enter at most ${max} ${unit}.`);
};

const isNumber = (value) => typeof value === "number" && !Number.isNaN(value);

export const hrPolicySchema = z
  .object({
    reengageMaxGapDays: days("reengageMaxGapDays", "number of days"),
    probationDays: days("probationDays", "number of days"),
    probationExtensionMaxDays: days("probationExtensionMaxDays", "number of days"),
    probationTotalMaxDays: days("probationTotalMaxDays", "number of days"),
    renewalReviewDays: days("renewalReviewDays", "number of days"),
    autoRenewEnabled: z.boolean({ message: "Choose on or off." }),
    probationAutoConfirmEnabled: z.boolean({ message: "Choose on or off." }),
    probationAutoConfirmDays: days("probationAutoConfirmDays", "number of days"),
    autoCloseTraineeEnabled: z.boolean({ message: "Choose on or off." }),
    workerTime: z.string({ message: "Enter the time." }).regex(WORKER_TIME_PATTERN, "Enter the time as HH:MM (24 hour)."),
    graceMonthMinutes: days("graceMonthMinutes", "number of minutes", "minutes"),
    graceDayMaxMinutes: days("graceDayMaxMinutes", "number of minutes", "minutes"),
    oneHourPerYear: days("oneHourPerYear", "number of permissions", "permissions"),
    oneHourPerMonth: days("oneHourPerMonth", "number of permissions", "permissions"),
    regularizeLevel1Max: days("regularizeLevel1Max", "number of requests", "requests"),
    regularizeLevel2Max: days("regularizeLevel2Max", "number of requests", "requests"),
    regularizeMonthMax: days("regularizeMonthMax", "number of requests", "requests").default(POLICY_DEFAULTS.regularizeMonthMax),
    attendanceLockDay: z.number({ message: "Enter the day of the month." }).int("Enter a whole day.").min(1, "Enter a day from 1 to 28.").max(28, "Enter a day from 1 to 28."),
    attendanceLockTime: z.string({ message: "Enter the time." }).regex(WORKER_TIME_PATTERN, "Enter the time as HH:MM (24 hour)."),
    leaveMaxConsecutiveRuleEnabled: z.boolean({ message: "Choose on or off." }).default(true),
    leaveDirectorRuleEnabled: z.boolean({ message: "Choose on or off." }).default(true),
    leaveWindowRuleEnabled: z.boolean({ message: "Choose on or off." }).default(true),
    leaveMaxConsecutiveDays: days("leaveMaxConsecutiveDays", "number of days"),
    leaveDirectorAboveDays: days("leaveDirectorAboveDays", "number of days"),
    leaveWindowDays: days("leaveWindowDays", "number of days"),
    leaveWindowMaxDays: days("leaveWindowMaxDays", "number of days"),
    compOffWithinDays: days("compOffWithinDays", "number of days"),
    hodApprovalDays: days("hodApprovalDays", "number of days"),
    joiningBackdateMaxDays: z.number({ message: "Enter the number of days." }).int("Enter whole days.").min(0, "Enter at least 0 days.").max(183, "Joining date back date not more than 6 months."),
    joiningFutureMaxDays: days("joiningFutureMaxDays", "number of days"),
  })
  .superRefine((data, ctx) => {
    if (data.probationTotalMaxDays < data.probationDays) ctx.addIssue({ code: "custom", path: ["probationTotalMaxDays"], message: "The total cannot be shorter than the probation itself." });
    if (isNumber(data.graceMonthMinutes) && isNumber(data.graceDayMaxMinutes) && data.graceDayMaxMinutes > data.graceMonthMinutes) ctx.addIssue({ code: "custom", path: ["graceDayMaxMinutes"], message: "The daily grace cannot be more than the monthly grace." });
    if (isNumber(data.oneHourPerMonth) && isNumber(data.oneHourPerYear) && data.oneHourPerMonth > data.oneHourPerYear) ctx.addIssue({ code: "custom", path: ["oneHourPerMonth"], message: "The monthly limit cannot be more than the yearly limit." });
    if (isNumber(data.regularizeLevel1Max) && isNumber(data.regularizeLevel2Max) && data.regularizeLevel1Max >= data.regularizeLevel2Max) ctx.addIssue({ code: "custom", path: ["regularizeLevel2Max"], message: "The second level must allow more than the first level." });
    if (data.leaveMaxConsecutiveRuleEnabled && data.leaveDirectorRuleEnabled && isNumber(data.leaveDirectorAboveDays) && isNumber(data.leaveMaxConsecutiveDays) && data.leaveDirectorAboveDays >= data.leaveMaxConsecutiveDays) {
      ctx.addIssue({ code: "custom", path: ["leaveDirectorAboveDays"], message: "The days that need the Director must be fewer than the most days in one stretch." });
    }
    if (isNumber(data.leaveWindowDays) && isNumber(data.leaveWindowMaxDays) && data.leaveWindowMaxDays > data.leaveWindowDays) ctx.addIssue({ code: "custom", path: ["leaveWindowMaxDays"], message: "The most leave in the window cannot be more than the window itself." });
  });
