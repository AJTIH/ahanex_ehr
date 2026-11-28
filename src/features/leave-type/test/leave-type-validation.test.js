import { describe, expect, it } from "vitest";
import { entitlementRowSchema, isEmptyEntitlement, leaveTypeSchema, saveEntitlementsSchema, updateLeaveTypeSchema } from "@/features/leave-type/validations/leave-type-validation";
import { REQUEST_TYPES } from "@/features/leave-type/constants/request-types";

const type = { code: "cl", name: "Casual", isPaid: true, halfDayAllowed: true, countsForWeeklyOff: true, doctorsOnly: false, genderRestriction: "ANY" };
const row = { employmentCategoryId: 3, daysPerYear: 12, creditMode: "MONTHLY", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: true, excludesEsi: false, note: "" };

describe("the day-limit flags", () => {
  it("default to false and are kept when sent true, on create and on update", () => {
    expect(leaveTypeSchema.parse(type)).toMatchObject({ exemptFromDayLimits: false, requiresDirector: false });
    expect(leaveTypeSchema.parse({ ...type, exemptFromDayLimits: true, requiresDirector: true })).toMatchObject({ exemptFromDayLimits: true, requiresDirector: true });
    expect(updateLeaveTypeSchema.parse({ name: "Casual", isPaid: true, halfDayAllowed: true, countsForWeeklyOff: true, doctorsOnly: false, genderRestriction: "ANY", requiresDirector: true, isActive: true })).toMatchObject({ requiresDirector: true, exemptFromDayLimits: false });
  });
});

describe("the attendance sheet codes", () => {
  it("default to none, are upper-cased and trimmed, and an empty box means none", () => {
    expect(leaveTypeSchema.parse(type)).toMatchObject({ attendanceCode: null, halfDayCode: null, halfDayNoPunchCode: null });
    expect(leaveTypeSchema.parse({ ...type, attendanceCode: " cl ", halfDayCode: "hcl", halfDayNoPunchCode: "hd-cl" })).toMatchObject({ attendanceCode: "CL", halfDayCode: "HCL", halfDayNoPunchCode: "HD-CL" });
    expect(leaveTypeSchema.parse({ ...type, attendanceCode: "", halfDayCode: "   " })).toMatchObject({ attendanceCode: null, halfDayCode: null });
  });

  it("refuses more than 8 characters, a space inside and a letter with an accent", () => {
    for (const bad of ["ABCDEFGHI", "C L", "\u00c9L"]) expect(leaveTypeSchema.safeParse({ ...type, attendanceCode: bad }).success, bad).toBe(false);
  });

  it("are kept on update", () => {
    const parsed = updateLeaveTypeSchema.parse({ name: "Casual", isPaid: true, halfDayAllowed: true, countsForWeeklyOff: true, doctorsOnly: false, genderRestriction: "ANY", attendanceCode: "cl", isActive: true });
    expect(parsed.attendanceCode).toBe("CL");
  });
});

describe("leaveTypeSchema", () => {
  it("upper-cases the code and trims the name", () => {
    expect(leaveTypeSchema.parse({ ...type, name: "  Casual   leave " })).toMatchObject({ code: "CL", name: "Casual leave" });
  });

  it("refuses an 11-character code, an empty code and a code with a symbol", () => {
    expect(leaveTypeSchema.safeParse({ ...type, code: "ABCDEFGHIJK" }).success).toBe(false);
    expect(leaveTypeSchema.safeParse({ ...type, code: "ABCDEFGHIJ" }).success).toBe(true);
    expect(leaveTypeSchema.safeParse({ ...type, code: "" }).success).toBe(false);
    expect(leaveTypeSchema.safeParse({ ...type, code: "C-L" }).success).toBe(false);
  });

  it("refuses an empty name and one over 100 characters", () => {
    expect(leaveTypeSchema.safeParse({ ...type, name: "  " }).success).toBe(false);
    expect(leaveTypeSchema.safeParse({ ...type, name: "x".repeat(101) }).success).toBe(false);
  });

  it("accepts ANY, FEMALE and MALE and refuses any other gender restriction", () => {
    for (const value of ["ANY", "FEMALE", "MALE"]) expect(leaveTypeSchema.safeParse({ ...type, genderRestriction: value }).success).toBe(true);
    expect(leaveTypeSchema.safeParse({ ...type, genderRestriction: "OTHER" }).success).toBe(false);
  });

  it("needs the yes/no settings to be real booleans", () => {
    expect(leaveTypeSchema.safeParse({ ...type, doctorsOnly: "yes" }).success).toBe(false);
  });

  it("defaults the year basis to COMMON_DATE and accepts COMMON_DATE and SERVICE_YEAR", () => {
    expect(leaveTypeSchema.parse(type).yearBasis).toBe("COMMON_DATE");
    for (const value of ["COMMON_DATE", "SERVICE_YEAR"]) expect(leaveTypeSchema.parse({ ...type, yearBasis: value }).yearBasis).toBe(value);
  });

  it("refuses any other year basis", () => {
    for (const value of ["common_date", "FIXED", "", null, 1]) expect(leaveTypeSchema.safeParse({ ...type, yearBasis: value }).success).toBe(false);
  });
});

describe("updateLeaveTypeSchema", () => {
  it("has no code (it never changes) and needs isActive", () => {
    const { code, ...rest } = type;
    expect(updateLeaveTypeSchema.safeParse({ ...rest, isActive: true }).success).toBe(true);
    expect(updateLeaveTypeSchema.parse({ ...rest, code: "ZZ", isActive: false })).not.toHaveProperty("code");
    expect(updateLeaveTypeSchema.safeParse(rest).success).toBe(false);
  });

  it("takes the year basis too: left out stays undefined (the stored value is kept), SERVICE_YEAR kept, anything else refused", () => {
    const { code, ...rest } = type;
    expect(updateLeaveTypeSchema.parse({ ...rest, isActive: true }).yearBasis).toBeUndefined();
    for (const value of ["common_date", "", null, 1]) expect(updateLeaveTypeSchema.safeParse({ ...rest, yearBasis: value, isActive: true }).success).toBe(false);
    expect(updateLeaveTypeSchema.parse({ ...rest, yearBasis: "SERVICE_YEAR", isActive: true }).yearBasis).toBe("SERVICE_YEAR");
    expect(updateLeaveTypeSchema.safeParse({ ...rest, yearBasis: "FIXED", isActive: true }).success).toBe(false);
  });
});

describe("entitlementRowSchema", () => {
  it("accepts the boundaries: 0 and 366 days, one decimal, PER_OCCASION", () => {
    expect(entitlementRowSchema.safeParse({ ...row, daysPerYear: 0 }).success).toBe(true);
    expect(entitlementRowSchema.safeParse({ ...row, daysPerYear: 366 }).success).toBe(true);
    expect(entitlementRowSchema.safeParse({ ...row, daysPerYear: 7.5 }).success).toBe(true);
    expect(entitlementRowSchema.safeParse({ ...row, daysPerYear: 180, creditMode: "PER_OCCASION" }).success).toBe(true);
  });

  it("refuses 366.5 days, a second decimal and negative days", () => {
    expect(entitlementRowSchema.safeParse({ ...row, daysPerYear: 366.5 }).success).toBe(false);
    expect(entitlementRowSchema.safeParse({ ...row, daysPerYear: 1.25 }).success).toBe(false);
    expect(entitlementRowSchema.safeParse({ ...row, daysPerYear: -1 }).success).toBe(false);
  });

  it("refuses a credit mode outside the list", () => {
    expect(entitlementRowSchema.safeParse({ ...row, creditMode: "WEEKLY" }).success).toBe(false);
  });

  it("limits the minimum service to 0..600 whole months", () => {
    expect(entitlementRowSchema.safeParse({ ...row, minServiceMonths: 600 }).success).toBe(true);
    expect(entitlementRowSchema.safeParse({ ...row, minServiceMonths: 601 }).success).toBe(false);
    expect(entitlementRowSchema.safeParse({ ...row, minServiceMonths: 1.5 }).success).toBe(false);
  });

  it("takes null (no cap) or 0..366 for the maximum balance", () => {
    expect(entitlementRowSchema.safeParse({ ...row, maxBalance: null }).success).toBe(true);
    expect(entitlementRowSchema.safeParse({ ...row, maxBalance: 24 }).success).toBe(true);
    expect(entitlementRowSchema.safeParse({ ...row, maxBalance: 367 }).success).toBe(false);
    expect(entitlementRowSchema.safeParse({ ...row, maxBalance: -1 }).success).toBe(false);
  });

  it("turns a blank note into null and refuses one over 200 characters", () => {
    expect(entitlementRowSchema.parse({ ...row, note: "   " }).note).toBeNull();
    expect(entitlementRowSchema.safeParse({ ...row, note: "x".repeat(201) }).success).toBe(false);
  });
});

describe("isEmptyEntitlement", () => {
  const empty = { ...row, daysPerYear: 0, creditMode: "NONE", lapsesAtYearEnd: false, note: null };
  it("is empty only when every field is empty", () => {
    expect(isEmptyEntitlement(empty)).toBe(true);
  });
  it("is kept when any single field says something", () => {
    expect(isEmptyEntitlement({ ...empty, maxBalance: 24 })).toBe(false);
    expect(isEmptyEntitlement({ ...empty, minServiceMonths: 6 })).toBe(false);
    expect(isEmptyEntitlement({ ...empty, lapsesAtYearEnd: true })).toBe(false);
    expect(isEmptyEntitlement({ ...empty, excludesEsi: true })).toBe(false);
    expect(isEmptyEntitlement({ ...empty, note: "Why" })).toBe(false);
    expect(isEmptyEntitlement({ ...empty, daysPerYear: 1 })).toBe(false);
    expect(isEmptyEntitlement({ ...empty, creditMode: "YEARLY" })).toBe(false);
  });
});

describe("saveEntitlementsSchema", () => {
  it("needs the token and refuses the same category twice", () => {
    expect(saveEntitlementsSchema.safeParse({ rows: [row], expectedUpdatedAt: "2026-11-22T10:00:00.000Z" }).success).toBe(true);
    expect(saveEntitlementsSchema.safeParse({ rows: [row], expectedUpdatedAt: "" }).success).toBe(false);
    expect(saveEntitlementsSchema.safeParse({ rows: [row, row], expectedUpdatedAt: "t" }).success).toBe(false);
  });
});

describe("REQUEST_TYPES", () => {
  it("has the six request kinds with labels", () => {
    expect(Object.keys(REQUEST_TYPES)).toEqual(["LEAVE", "HALF_DAY_LEAVE", "MISSED_PUNCH", "ONE_HOUR_PERMISSION", "ON_DUTY", "COMPENSATORY_OFF"]);
    expect(Object.values(REQUEST_TYPES).every((label) => typeof label === "string" && label.length > 0)).toBe(true);
  });
});
