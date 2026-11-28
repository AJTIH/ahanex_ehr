import { describe, expect, it } from "vitest";
import { cancelPermissionSchema, myRequestsQuerySchema, oneHourSchema, regularizationSchema, requestIdSchema } from "@/features/attendance-request/validations/attendance-request-validation";

// Shape and range only; whether a request may be sent is the rules' and the services' business (their own tests).
const reg = (over = {}) => ({ date: "2027-03-19", missing: "OUT", claimedIn: "", claimedOut: "17:00", reason: "Forgot to punch out", ...over });
const messageOf = (schema, input) => {
  const result = schema.safeParse(input);
  return result.success ? null : result.error.issues[0].message;
};

describe("regularizationSchema", () => {
  it("accepts a whole request and turns an empty time into 'not given'", () => {
    expect(regularizationSchema.parse(reg())).toEqual({ date: "2027-03-19", missing: "OUT", claimedIn: undefined, claimedOut: "17:00", reason: "Forgot to punch out" });
    expect(regularizationSchema.parse(reg({ missing: "BOTH", claimedIn: "09:00", claimedOut: "17:30" }))).toMatchObject({ claimedIn: "09:00", claimedOut: "17:30" });
  });

  it("trims the reason and refuses one that is too short, empty or too long", () => {
    expect(regularizationSchema.parse(reg({ reason: "  Machine was off  " })).reason).toBe("Machine was off");
    expect(messageOf(regularizationSchema, reg({ reason: "ab" }))).toMatch(/at least 3 characters/);
    expect(messageOf(regularizationSchema, reg({ reason: "   " }))).toMatch(/Enter the reason/);
    expect(messageOf(regularizationSchema, reg({ reason: "x".repeat(501) }))).toMatch(/Keep the reason to/);
    expect(messageOf(regularizationSchema, reg({ reason: undefined }))).toMatch(/Enter the reason/);
  });

  it("refuses a day that is not a real date, or is outside 2000-2100", () => {
    for (const bad of ["2027-02-30", "2027-13-01", "19-03-2027", "2027/03/19", "tomorrow", "", "1999-12-31", "2101-01-01"]) {
      expect(regularizationSchema.safeParse(reg({ date: bad })).success, bad).toBe(false);
    }
    expect(regularizationSchema.safeParse(reg({ date: "2028-02-29" })).success).toBe(true); // a leap day
    expect(regularizationSchema.safeParse(reg({ date: undefined })).success).toBe(false);
  });

  it("refuses a missing-punch kind it does not know, and a time that is not HH:MM", () => {
    expect(messageOf(regularizationSchema, reg({ missing: "NONE" }))).toBe("Say which punch you missed.");
    expect(messageOf(regularizationSchema, reg({ missing: undefined }))).toBe("Say which punch you missed.");
    for (const bad of ["25:00", "9:00", "09:60", "0900", "09:00:00", "ab:cd"]) {
      expect(messageOf(regularizationSchema, reg({ claimedOut: bad })), bad).toMatch(/HH:MM/);
    }
    expect(regularizationSchema.safeParse(reg({ claimedOut: "00:00" })).success).toBe(true);
    expect(regularizationSchema.safeParse(reg({ claimedOut: "23:59" })).success).toBe(true);
  });

  it("does not let extra fields through: an employment id, an employee number or a status in the input is dropped", () => {
    const parsed = regularizationSchema.parse({ ...reg(), employmentId: 999, empNo: "E9", status: "APPROVED", appliedBy: 5 });
    expect(Object.keys(parsed).sort()).toEqual(["claimedIn", "claimedOut", "date", "missing", "reason"]);
  });
});

describe("oneHourSchema", () => {
  it("accepts a day and a reason, and drops everything else", () => {
    expect(oneHourSchema.parse({ date: "2027-03-22", reason: "Family matter", employmentId: 4 })).toEqual({ date: "2027-03-22", reason: "Family matter" });
  });

  it("refuses a bad day or a short reason", () => {
    expect(oneHourSchema.safeParse({ date: "2027-02-31", reason: "Family matter" }).success).toBe(false);
    expect(oneHourSchema.safeParse({ date: "2027-03-22", reason: "no" }).success).toBe(false);
    expect(oneHourSchema.safeParse({ reason: "Family matter" }).success).toBe(false);
  });
});

describe("requestIdSchema", () => {
  it("takes a whole positive number, also as text", () => {
    expect(requestIdSchema.parse(7)).toBe(7);
    expect(requestIdSchema.parse("12")).toBe(12);
  });

  it("refuses zero, negatives, fractions, text and nothing", () => {
    for (const bad of [0, -1, 1.5, "abc", "", null, undefined, NaN]) expect(requestIdSchema.safeParse(bad).success, String(bad)).toBe(false);
  });
});

describe("cancelPermissionSchema", () => {
  it("takes an optional reason, trimmed, empty meaning none", () => {
    expect(cancelPermissionSchema.parse({})).toEqual({});
    expect(cancelPermissionSchema.parse({ reason: "  Plans changed " })).toEqual({ reason: "Plans changed" });
    expect(cancelPermissionSchema.parse({ reason: "   " })).toEqual({ reason: undefined });
  });

  it("refuses a reason over 200 characters", () => {
    expect(messageOf(cancelPermissionSchema, { reason: "x".repeat(201) })).toMatch(/200 characters/);
  });
});

describe("myRequestsQuerySchema", () => {
  it("defaults to page 1 of each list and no year", () => {
    expect(myRequestsQuerySchema.parse({})).toEqual({ year: undefined, regularizationPage: 1, permissionPage: 1 });
    expect(myRequestsQuerySchema.parse({ year: "", regularizationPage: "", permissionPage: null })).toEqual({ year: undefined, regularizationPage: 1, permissionPage: 1 });
  });

  it("reads a year and pages given as text from the address", () => {
    expect(myRequestsQuerySchema.parse({ year: "2027", regularizationPage: "3", permissionPage: "2" })).toEqual({ year: 2027, regularizationPage: 3, permissionPage: 2 });
  });

  it("refuses a year outside 2000-2100 and a page below 1", () => {
    for (const bad of [{ year: "1999" }, { year: "2101" }, { year: "20x7" }, { regularizationPage: "0" }, { permissionPage: "-2" }, { regularizationPage: "1.5" }]) {
      expect(myRequestsQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});
