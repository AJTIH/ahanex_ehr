import { describe, expect, it } from "vitest";
import { POLICY_DEFAULTS, hrPolicySchema } from "@/features/hr-policy/validations/hr-policy-validation";

const messageOf = (result, field) => result.error.issues.find((issue) => issue.path[0] === field)?.message;

describe("hrPolicySchema", () => {
  it("accepts the policy defaults", () => {
    expect(hrPolicySchema.parse(POLICY_DEFAULTS)).toMatchObject({ reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60, autoRenewEnabled: false, probationAutoConfirmEnabled: false, probationAutoConfirmDays: 7, autoCloseTraineeEnabled: false, workerTime: "00:30", graceMonthMinutes: 90, graceDayMaxMinutes: 30, oneHourPerYear: 6, oneHourPerMonth: 1, regularizeLevel1Max: 3, regularizeLevel2Max: 6, attendanceLockDay: 1, attendanceLockTime: "18:00", leaveMaxConsecutiveDays: 5, leaveDirectorAboveDays: 4, leaveWindowDays: 30, leaveWindowMaxDays: 4, compOffWithinDays: 60, hodApprovalDays: 3, joiningBackdateMaxDays: 30, joiningFutureMaxDays: 30 });
  });

  it("starts the three leave day-limit rules ON, and keeps a switch that is sent off", () => {
    const parsed = hrPolicySchema.parse(POLICY_DEFAULTS);
    expect([parsed.leaveMaxConsecutiveRuleEnabled, parsed.leaveDirectorRuleEnabled, parsed.leaveWindowRuleEnabled]).toEqual([true, true, true]);
    expect(hrPolicySchema.parse({ ...POLICY_DEFAULTS, leaveWindowRuleEnabled: false }).leaveWindowRuleEnabled).toBe(false);
  });

  it("needs the Director days to be fewer than the longest stretch only while both rules are on", () => {
    const result = (patch) => hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, ...patch });
    expect(messageOf(result({ leaveDirectorAboveDays: 5, leaveMaxConsecutiveDays: 5 }), "leaveDirectorAboveDays")).toBe("The days that need the Director must be fewer than the most days in one stretch.");
    expect(result({ leaveDirectorAboveDays: 5, leaveMaxConsecutiveDays: 5, leaveDirectorRuleEnabled: false }).success).toBe(true);
    expect(result({ leaveDirectorAboveDays: 5, leaveMaxConsecutiveDays: 5, leaveMaxConsecutiveRuleEnabled: false }).success).toBe(true);
  });

  it("takes the attendance and leave numbers inside their ranges, edges included", () => {
    const ok = (patch) => hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, ...patch }).success;
    expect(ok({ graceMonthMinutes: 0, graceDayMaxMinutes: 0 })).toBe(true);
    expect(ok({ graceMonthMinutes: 600, graceDayMaxMinutes: 600 })).toBe(true);
    expect(ok({ graceMonthMinutes: 601 })).toBe(false);
    expect(ok({ graceMonthMinutes: -1, graceDayMaxMinutes: 0 })).toBe(false);
    expect(ok({ graceMonthMinutes: 90.5 })).toBe(false);
    expect(ok({ oneHourPerYear: 60 })).toBe(true);
    expect(ok({ oneHourPerYear: 61 })).toBe(false);
    expect(ok({ oneHourPerYear: 0, oneHourPerMonth: 0 })).toBe(true);
    expect(ok({ regularizeLevel1Max: 1, regularizeLevel2Max: 60 })).toBe(true);
    expect(ok({ regularizeLevel1Max: 0 })).toBe(false);
    expect(ok({ regularizeLevel2Max: 61 })).toBe(false);
    expect(ok({ attendanceLockDay: 28 })).toBe(true);
    expect(ok({ attendanceLockDay: 29 })).toBe(false);
    expect(ok({ attendanceLockDay: 0 })).toBe(false);
    expect(ok({ leaveMaxConsecutiveDays: 60 })).toBe(true);
    expect(ok({ leaveMaxConsecutiveDays: 0 })).toBe(false);
    expect(ok({ leaveDirectorAboveDays: 61 })).toBe(false);
    expect(ok({ leaveWindowDays: 60, leaveWindowMaxDays: 60 })).toBe(true);
    expect(ok({ leaveWindowDays: 61 })).toBe(false);
    expect(ok({ compOffWithinDays: 365 })).toBe(true);
    expect(ok({ compOffWithinDays: 366 })).toBe(false);
    expect(ok({ compOffWithinDays: 0 })).toBe(false);
    expect(ok({ hodApprovalDays: 30 })).toBe(true);
    expect(ok({ hodApprovalDays: 31 })).toBe(false);
    expect(ok({ hodApprovalDays: 0 })).toBe(false);
  });

  it("refuses each pair that is out of order, with the message on the field", () => {
    const result = (patch) => hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, ...patch });
    expect(messageOf(result({ graceMonthMinutes: 20, graceDayMaxMinutes: 30 }), "graceDayMaxMinutes")).toBe("The daily grace cannot be more than the monthly grace.");
    expect(result({ graceMonthMinutes: 30, graceDayMaxMinutes: 30 }).success).toBe(true);
    expect(messageOf(result({ oneHourPerYear: 6, oneHourPerMonth: 7 }), "oneHourPerMonth")).toBe("The monthly limit cannot be more than the yearly limit.");
    expect(result({ oneHourPerYear: 6, oneHourPerMonth: 6 }).success).toBe(true);
    expect(messageOf(result({ regularizeLevel1Max: 6, regularizeLevel2Max: 6 }), "regularizeLevel2Max")).toBe("The second level must allow more than the first level.");
    expect(messageOf(result({ regularizeLevel1Max: 7, regularizeLevel2Max: 6 }), "regularizeLevel2Max")).toBe("The second level must allow more than the first level.");
    expect(messageOf(result({ leaveWindowDays: 3, leaveWindowMaxDays: 4 }), "leaveWindowMaxDays")).toBe("The most leave in the window cannot be more than the window itself.");
    expect(result({ leaveWindowDays: 4, leaveWindowMaxDays: 4 }).success).toBe(true);
  });

  it("takes the attendance lock time only as HH:MM on a 24 hour clock", () => {
    for (const ok of ["00:00", "18:00", "23:59"]) expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, attendanceLockTime: ok }).success).toBe(true);
    for (const bad of ["24:00", "6:00", "18:60", "", "1800"]) expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, attendanceLockTime: bad }).success).toBe(false);
  });

  it("takes whole days inside each range, edges included", () => {
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, reengageMaxGapDays: 0 }).success).toBe(true);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, reengageMaxGapDays: 365 }).success).toBe(true);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, reengageMaxGapDays: 366 }).success).toBe(false);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, reengageMaxGapDays: -1 }).success).toBe(false);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, probationDays: 29 }).success).toBe(false);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, renewalReviewDays: 6 }).success).toBe(false);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, renewalReviewDays: 180 }).success).toBe(true);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, probationExtensionMaxDays: 120.5 }).success).toBe(false);
  });

  it("asks for a number when one is missing", () => {
    expect(messageOf(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, probationDays: undefined }), "probationDays")).toBe("Enter the number of days.");
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, probationDays: "180" }).success).toBe(false);
  });

  it("does not let the total be shorter than the probation itself", () => {
    expect(messageOf(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, probationDays: 200, probationTotalMaxDays: 150 }), "probationTotalMaxDays")).toBe("The total cannot be shorter than the probation itself.");
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, probationDays: 200, probationTotalMaxDays: 200 }).success).toBe(true);
  });

  it("takes the auto-confirm wait from 0 to 60 days", () => {
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, probationAutoConfirmDays: 0 }).success).toBe(true);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, probationAutoConfirmDays: 60 }).success).toBe(true);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, probationAutoConfirmDays: 61 }).success).toBe(false);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, probationAutoConfirmDays: -1 }).success).toBe(false);
  });

  it("takes the run time only as HH:MM on a 24 hour clock", () => {
    for (const ok of ["00:00", "00:30", "23:59"]) expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, workerTime: ok }).success).toBe(true);
    for (const bad of ["24:00", "7:5", "12:60", "", "0030"]) expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, workerTime: bad }).success).toBe(false);
  });

  it("needs real booleans for the switches", () => {
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, autoRenewEnabled: true }).success).toBe(true);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, autoRenewEnabled: "1" }).success).toBe(false);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, autoCloseTraineeEnabled: undefined }).success).toBe(false);
  });
});

describe("hrPolicySchema joining-date window", () => {
  const parse = (patch) => hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, ...patch });

  it("takes the back-date limit from 0 to 183 days and refuses more with the 6-month message", () => {
    expect(parse({ joiningBackdateMaxDays: 0 }).success).toBe(true);
    expect(parse({ joiningBackdateMaxDays: 183 }).success).toBe(true);
    const over = parse({ joiningBackdateMaxDays: 184 });
    expect(over.success).toBe(false);
    expect(over.error.issues.find((i) => i.path[0] === "joiningBackdateMaxDays")?.message).toBe("Joining date back date not more than 6 months.");
    expect(parse({ joiningBackdateMaxDays: -1 }).success).toBe(false);
  });

  it("takes the future limit from 0 to 365 days", () => {
    expect(parse({ joiningFutureMaxDays: 0 }).success).toBe(true);
    expect(parse({ joiningFutureMaxDays: 365 }).success).toBe(true);
    expect(parse({ joiningFutureMaxDays: 366 }).success).toBe(false);
  });
});

describe("regularizeMonthMax (free regularizations a month)", () => {
  it("defaults to 1 when it is missing and accepts 1 to 31 only", () => {
    const { regularizeMonthMax, ...rest } = POLICY_DEFAULTS;
    expect(hrPolicySchema.parse(rest).regularizeMonthMax).toBe(1);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, regularizeMonthMax: 31 }).success).toBe(true);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, regularizeMonthMax: 32 }).success).toBe(false);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, regularizeMonthMax: 0 }).success).toBe(false);
    expect(hrPolicySchema.safeParse({ ...POLICY_DEFAULTS, regularizeMonthMax: 1.5 }).success).toBe(false);
  });
});
