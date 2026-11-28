import { describe, expect, it } from "vitest";
import { checkAsOn, defaultAsOn, planOpeningRows } from "@/features/leave-balance/rules/opening-rows";

const CL = 1;
const AL = 2;
const base = {
  asOn: "2026-12-31",
  accrualStartDate: "2027-01-01",
  employees: new Map([[4516, { employmentId: 10, categoryId: 7 }], [4517, { employmentId: 11, categoryId: 7 }]]),
  allowed: new Map([[7, new Set([CL, AL])]]),
  limits: new Map([["7:2", 240]]),
  existing: new Set(),
};
const entry = (patch = {}) => ({ rowNo: 4, empNo: "4516", leaveTypeId: CL, leaveTypeCode: "CL", days: "5", ...patch });
const plan = (entries, patch = {}) => planOpeningRows({ ...base, ...patch, entries });

describe("the date of the balance", () => {
  it("defaults to the day before credits start", () => expect(defaultAsOn("2027-01-01")).toBe("2026-12-31"));
  it("must be a real date before the accrual start", () => {
    expect(checkAsOn("2026-12-31", "2027-01-01")).toBeNull();
    expect(checkAsOn("2027-01-01", "2027-01-01")).toMatch(/must be before 2027-01-01/);
    expect(checkAsOn("2026-02-30", "2027-01-01")).toMatch(/valid date/);
    expect(checkAsOn("tomorrow", "2027-01-01")).toMatch(/valid date/);
    expect(checkAsOn("1999-12-31", "2027-01-01")).toMatch(/between 2000 and 2100/);
  });
  it("makes every entry a BAD_DATE problem and saves nothing", () => {
    const result = plan([entry(), entry({ rowNo: 5, empNo: "4517" })], { asOn: "2027-01-01" });
    expect(result.valid).toEqual([]);
    expect(result.problems.map((p) => p.code)).toEqual(["BAD_DATE", "BAD_DATE"]);
  });
});

describe("days", () => {
  it("ignores a blank or zero entry", () => {
    expect(plan([entry({ days: "" }), entry({ days: "0" }), entry({ days: "0.0" }), entry({ days: "  " })])).toEqual({ valid: [], skipped: [], problems: [] });
  });
  it("refuses 2.55, -1, 1e3 and '5 days' and never rounds", () => {
    for (const days of ["2.55", "-1", "1e3", "5 days"]) {
      const result = plan([entry({ days })]);
      expect(result.valid, days).toEqual([]);
      expect(result.problems[0].code, days).toBe("BAD_DAYS");
    }
  });
  it("normalises to one decimal", () => {
    expect(plan([entry({ days: "5" })]).valid[0].days).toBe("5.0");
    expect(plan([entry({ days: "2.5" })]).valid[0].days).toBe("2.5");
  });
});

describe("employees and leave types", () => {
  it("trims the Emp No and finds the employment", () => {
    expect(plan([entry({ empNo: " 4516 " })]).valid[0]).toMatchObject({ empNo: 4516, employmentId: 10, leaveTypeId: CL, days: "5.0" });
  });
  it("reports an unknown or non-numeric Emp No and a blank Emp No with data", () => {
    const result = plan([entry({ empNo: "9999" }), entry({ rowNo: 5, empNo: "abc" }), entry({ rowNo: 6, empNo: "" })]);
    expect(result.problems.map((p) => [p.rowNo, p.code])).toEqual([[4, "UNKNOWN_EMP_NO"], [5, "UNKNOWN_EMP_NO"], [6, "UNKNOWN_EMP_NO"]]);
    expect(result.problems[0].message).toBe("Emp No 9999 was not found.");
  });
  it("refuses a leave type the category does not allow", () => {
    expect(plan([entry({ leaveTypeId: 99, leaveTypeCode: "XX" })]).problems[0].code).toBe("TYPE_NOT_ALLOWED");
  });
  it("keeps the first of a duplicate and reports the second", () => {
    const result = plan([entry(), entry({ rowNo: 5, days: "6" })]);
    expect(result.valid).toHaveLength(1);
    expect(result.problems).toEqual([expect.objectContaining({ rowNo: 5, code: "DUPLICATE" })]);
  });
});

describe("already recorded and the maximum", () => {
  it("skips a balance that is already recorded", () => {
    const result = plan([entry()], { existing: new Set(["10:1"]) });
    expect(result.valid).toEqual([]);
    expect(result.skipped).toEqual([{ rowNo: 4, empNo: 4516, leaveTypeId: CL, reason: "ALREADY_RECORDED" }]);
  });
  it("saves a balance above the maximum with a warning", () => {
    const result = plan([entry({ leaveTypeId: AL, leaveTypeCode: "AL", days: "30" })]);
    expect(result.valid[0]).toMatchObject({ days: "30.0", warning: "Above the maximum of 24.0 days." });
    expect(plan([entry({ leaveTypeId: AL, leaveTypeCode: "AL", days: "24" })]).valid[0].warning).toBeNull();
  });
});
