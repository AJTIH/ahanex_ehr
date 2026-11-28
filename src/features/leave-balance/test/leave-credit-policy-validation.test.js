import { describe, expect, it } from "vitest";
import { leaveCreditPolicySchema } from "@/features/leave-balance/validations/leave-credit-policy-validation";

const VALID = { accrualStartDate: "2027-01-01", commonYearEnd: "12-31", categoryChangeYear: "RESTART", categoryChangeBalance: "HR_DECIDES", firstCredit: "JOINING_DAY" };
const parse = (patch) => leaveCreditPolicySchema.safeParse({ ...VALID, ...patch });
const failsOn = (patch, field) => {
  const result = parse(patch);
  expect(result.success).toBe(false);
  expect(result.error.issues.some((issue) => issue.path[0] === field)).toBe(true);
};

describe("leaveCreditPolicySchema", () => {
  it("accepts the defaults", () => {
    expect(parse({})).toMatchObject({ success: true, data: VALID });
  });

  it("accepts every enum value", () => {
    for (const categoryChangeYear of ["RESTART", "CONTINUE"]) expect(parse({ categoryChangeYear }).success).toBe(true);
    for (const categoryChangeBalance of ["HR_DECIDES", "CARRY_ALL", "LAPSE_ALL"]) expect(parse({ categoryChangeBalance }).success).toBe(true);
    for (const firstCredit of ["JOINING_DAY", "AFTER_FIRST_MONTH"]) expect(parse({ firstCredit }).success).toBe(true);
  });

  it("accepts a month-end such as 02-28, 03-31 and 12-31", () => {
    for (const commonYearEnd of ["02-28", "03-31", "12-31", "01-01"]) expect(parse({ commonYearEnd }).success).toBe(true);
  });

  it("refuses an impossible day or month for the common year end", () => {
    for (const commonYearEnd of ["02-30", "02-29", "13-01", "00-10", "04-31", "12-00", "1-1", "12/31", "2027-12-31", ""]) failsOn({ commonYearEnd }, "commonYearEnd");
  });

  it("refuses a non-string common year end", () => {
    failsOn({ commonYearEnd: 1231 }, "commonYearEnd");
    failsOn({ commonYearEnd: null }, "commonYearEnd");
  });

  it("accepts a real accrual start date inside 2000-01-01 to 2100-12-31", () => {
    for (const accrualStartDate of ["2000-01-01", "2027-01-01", "2028-02-29", "2100-12-31"]) expect(parse({ accrualStartDate }).success).toBe(true);
  });

  it("refuses a date that does not exist on the calendar", () => {
    for (const accrualStartDate of ["2027-02-30", "2027-02-29", "2027-13-01", "2027-00-10", "2027-04-31"]) failsOn({ accrualStartDate }, "accrualStartDate");
  });

  it("refuses a date outside the allowed range or in the wrong shape", () => {
    for (const accrualStartDate of ["1999-12-31", "2101-01-01", "27-01-01", "2027-1-1", "01-01-2027", "2027/01/01", "", "tomorrow"]) failsOn({ accrualStartDate }, "accrualStartDate");
  });

  it("refuses a missing or non-string accrual start date", () => {
    failsOn({ accrualStartDate: undefined }, "accrualStartDate");
    failsOn({ accrualStartDate: 20270101 }, "accrualStartDate");
  });

  it("refuses an unknown enum value", () => {
    failsOn({ categoryChangeYear: "RESET" }, "categoryChangeYear");
    failsOn({ categoryChangeBalance: "KEEP" }, "categoryChangeBalance");
    failsOn({ firstCredit: "NEVER" }, "firstCredit");
    failsOn({ firstCredit: "joining_day" }, "firstCredit");
    failsOn({ categoryChangeYear: undefined }, "categoryChangeYear");
  });

  it("drops fields that are not part of the policy", () => {
    const result = parse({ extra: "x" });
    expect(result.success).toBe(true);
    expect(result.data).toEqual(VALID);
  });
});
