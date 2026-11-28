import { describe, expect, it } from "vitest";
import { DEFAULT_RULE_VALUES, RULE_BOUNDS } from "../constants/attendance-rule-constants";
import { attendanceRuleSchema, rulesPageSchema, updateAttendanceRuleSchema } from "../validations/attendance-rule-validation";

const ok = (over = {}) => ({ code: "ward", name: "Ward staff", organizationId: 3, ...DEFAULT_RULE_VALUES, isActive: true, ...over });
const bad = (over) => attendanceRuleSchema.safeParse(ok(over));

describe("attendanceRuleSchema", () => {
  it("accepts a rule set, upper-casing and trimming the code", () => {
    const parsed = attendanceRuleSchema.parse(ok({ code: "  ward-1 ", name: "  Ward staff  " }));
    expect(parsed).toMatchObject({ code: "WARD-1", name: "Ward staff", organizationId: 3, lateGraceDayMinutes: 30, lateGraceMonthMinutes: 90 });
  });

  it("organization: a number, null for the default, blank text means the default", () => {
    expect(attendanceRuleSchema.parse(ok({ organizationId: null })).organizationId).toBeNull();
    expect(attendanceRuleSchema.parse(ok({ organizationId: "" })).organizationId).toBeNull();
    expect(attendanceRuleSchema.parse(ok({ organizationId: "4" })).organizationId).toBe(4);
    expect(bad({ organizationId: 0 }).success).toBe(false);
    expect(bad({ organizationId: "abc" }).success).toBe(false);
  });

  it("numbers may arrive as text from the form and become whole numbers", () => {
    const parsed = attendanceRuleSchema.parse(ok({ lateGraceDayMinutes: " 45 ", lateGraceMonthMinutes: "120", doubleTapMinutes: "0" }));
    expect(parsed).toMatchObject({ lateGraceDayMinutes: 45, lateGraceMonthMinutes: 120, doubleTapMinutes: 0 });
  });

  it.each([
    ["lateGraceDayMinutes", RULE_BOUNDS.graceDay, { lateGraceMonthMinutes: 2400 }],
    ["lateGraceMonthMinutes", RULE_BOUNDS.graceMonth, {}],
    ["earlyToleranceMinutes", RULE_BOUNDS.earlyTolerance, {}],
    ["doubleTapMinutes", RULE_BOUNDS.doubleTap, {}],
    ["windowBeforeMinutes", RULE_BOUNDS.windowBefore, {}],
    ["windowAfterMinutes", RULE_BOUNDS.windowAfter, {}],
    ["regularizeWithinDays", RULE_BOUNDS.regularizeDays, {}],
  ])("%s accepts its minimum and maximum and refuses one beyond", (field, [min, max], extra) => {
    expect(bad({ [field]: max, ...extra }).success, `max ${max}`).toBe(true);
    expect(bad({ [field]: min, ...(field === "lateGraceMonthMinutes" ? { lateGraceDayMinutes: min } : {}) }).success, `min ${min}`).toBe(true);
    expect(bad({ [field]: max + 1, ...extra }).success, `max + 1`).toBe(false);
    expect(bad({ [field]: min - 1 }).success, `min - 1`).toBe(false);
  });

  it("a blank number is an error, never 0", () => {
    for (const field of ["lateGraceDayMinutes", "lateGraceMonthMinutes", "earlyToleranceMinutes", "doubleTapMinutes", "windowBeforeMinutes", "windowAfterMinutes", "regularizeWithinDays"]) {
      const result = bad({ [field]: "" });
      expect(result.success, field).toBe(false);
      expect(result.error.issues.some((i) => i.path[0] === field && /Enter/.test(i.message)), field).toBe(true);
    }
    expect(bad({ lateGraceDayMinutes: "   " }).success).toBe(false);
  });

  it("refuses a fraction, text, NaN and a missing field", () => {
    expect(bad({ doubleTapMinutes: 2.5 }).success).toBe(false);
    expect(bad({ doubleTapMinutes: "five" }).success).toBe(false);
    expect(bad({ doubleTapMinutes: Number.NaN }).success).toBe(false);
    const { windowAfterMinutes, ...missing } = ok();
    expect(windowAfterMinutes).toBe(240);
    expect(attendanceRuleSchema.safeParse(missing).success).toBe(false);
  });

  it("the daily grace cannot be more than the monthly grace, but may equal it", () => {
    const result = bad({ lateGraceDayMinutes: 91, lateGraceMonthMinutes: 90 });
    expect(result.success).toBe(false);
    expect(result.error.issues[0]).toMatchObject({ path: ["lateGraceDayMinutes"], message: "The daily grace cannot be more than the monthly grace." });
    expect(bad({ lateGraceDayMinutes: 90, lateGraceMonthMinutes: 90 }).success).toBe(true);
    expect(bad({ lateGraceDayMinutes: 0, lateGraceMonthMinutes: 0 }).success).toBe(true);
  });

  it("the penalties and the missed-punch treatment are the known choices", () => {
    for (const latePenalty of ["NONE", "HALF_DAY"]) expect(bad({ latePenalty }).success).toBe(true);
    expect(bad({ latePenalty: "FULL_DAY" }).success).toBe(false);
    expect(bad({ earlyPenalty: "" }).success).toBe(false);
    expect(bad({ missedPunchTreatment: "FLAG_ONLY" }).success).toBe(true);
    expect(bad({ missedPunchTreatment: "IGNORE" }).success).toBe(false);
  });

  it("code and name rules", () => {
    expect(bad({ code: "" }).success).toBe(false);
    expect(bad({ code: "a".repeat(21) }).success).toBe(false);
    expect(bad({ code: "no spaces" }).success).toBe(false);
    expect(bad({ code: "bad;code" }).success).toBe(false);
    expect(bad({ name: "   " }).success).toBe(false);
    expect(bad({ name: "x".repeat(101) }).success).toBe(false);
  });

  it("needs a real active flag", () => {
    expect(bad({ isActive: "yes" }).success).toBe(false);
    expect(bad({ isActive: false }).success).toBe(true);
  });
});

describe("updateAttendanceRuleSchema", () => {
  const { code, ...rest } = ok();
  const update = (over = {}) => ({ ...rest, expectedUpdatedAt: "2026-11-25T10:00:00.000Z", ...over });

  it("does not take a code (it never changes) and needs the token the form loaded", () => {
    expect(code).toBe("ward");
    expect(updateAttendanceRuleSchema.safeParse(update()).success).toBe(true);
    expect(updateAttendanceRuleSchema.safeParse(update({ expectedUpdatedAt: "" })).success).toBe(false);
    const { expectedUpdatedAt, ...noToken } = update();
    expect(expectedUpdatedAt).toBeTruthy();
    expect(updateAttendanceRuleSchema.safeParse(noToken).success).toBe(false);
  });

  it("keeps the same number rules, incl. daily grace not above monthly", () => {
    expect(updateAttendanceRuleSchema.safeParse(update({ lateGraceDayMinutes: 100, lateGraceMonthMinutes: 90 })).success).toBe(false);
    expect(updateAttendanceRuleSchema.safeParse(update({ doubleTapMinutes: "" })).success).toBe(false);
  });
});

describe("rulesPageSchema", () => {
  it("defaults to the first page of 100 and bounds the size", () => {
    expect(rulesPageSchema.parse({})).toEqual({ page: 1, pageSize: 100 });
    expect(rulesPageSchema.safeParse({ pageSize: 201 }).success).toBe(false);
    expect(rulesPageSchema.safeParse({ page: 0 }).success).toBe(false);
  });
});
