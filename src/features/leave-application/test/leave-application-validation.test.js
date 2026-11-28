import { describe, expect, it } from "vitest";
import { applicationListSchema, applyLeaveSchema, cancelLeaveSchema } from "@/features/leave-application/validations/leave-application-validation";

const base = { leaveTypeId: 1, from: "2027-03-15", to: "2027-03-16", reason: "Family event" };

describe("applyLeaveSchema", () => {
  it("defaults the session to a full day and turns an empty sanction note into none", () => {
    expect(applyLeaveSchema.parse(base)).toMatchObject({ session: "FULL", leaveTypeId: 1 });
    expect(applyLeaveSchema.parse({ ...base, sanctionNote: "   " }).sanctionNote).toBeUndefined();
  });

  it("needs a real date, a reason of 3 to 500 characters, and a sanction note of 3 to 200 when one is given", () => {
    expect(applyLeaveSchema.safeParse({ ...base, from: "2027-02-30" }).success).toBe(false);
    expect(applyLeaveSchema.safeParse({ ...base, reason: "ab" }).success).toBe(false);
    expect(applyLeaveSchema.safeParse({ ...base, reason: "x".repeat(501) }).success).toBe(false);
    expect(applyLeaveSchema.safeParse({ ...base, sanctionNote: "ab" }).success).toBe(false);
    expect(applyLeaveSchema.safeParse({ ...base, sanctionNote: "Sr. Mary by phone" }).success).toBe(true);
    expect(applyLeaveSchema.safeParse({ ...base, sanctionNote: "y".repeat(201) }).success).toBe(false);
  });

  it("takes a half-day session only from the known list", () => {
    expect(applyLeaveSchema.safeParse({ ...base, session: "FIRST_HALF" }).success).toBe(true);
    expect(applyLeaveSchema.safeParse({ ...base, session: "EVENING" }).success).toBe(false);
  });
});

describe("cancelLeaveSchema", () => {
  it("keeps a reason up to 200 characters and treats a blank one as none", () => {
    expect(cancelLeaveSchema.parse({ reason: "  " }).reason).toBeUndefined();
    expect(cancelLeaveSchema.parse({ reason: "Called back" }).reason).toBe("Called back");
    expect(cancelLeaveSchema.safeParse({ reason: "z".repeat(201) }).success).toBe(false);
  });
});

describe("applicationListSchema (the follow-up filters)", () => {
  it("has no filter by default: children included, not overdue-only, page 1 of 25", () => {
    expect(applicationListSchema.parse({})).toMatchObject({ includeChildren: true, overdue: false, page: 1, pageSize: 25, q: "" });
    const parsed = applicationListSchema.parse({});
    expect(parsed.leaveTypeId).toBeUndefined();
    expect(parsed.month).toBeUndefined();
    expect(parsed.departmentId).toBeUndefined();
    expect(parsed.flag).toBeUndefined();
  });

  it("reads the filters from the address text and treats blanks as not chosen", () => {
    expect(applicationListSchema.parse({ leaveTypeId: "7", month: "11", departmentId: "3", flag: "LATE", overdue: "1", includeChildren: "0" })).toMatchObject({
      leaveTypeId: 7, month: 11, departmentId: 3, flag: "LATE", overdue: true, includeChildren: false,
    });
    expect(applicationListSchema.parse({ leaveTypeId: "", month: "", departmentId: "", flag: "" })).toMatchObject({ includeChildren: true });
    expect(applicationListSchema.parse({ leaveTypeId: "" }).leaveTypeId).toBeUndefined();
  });

  it("accepts overdue as 1, true or on and anything else as off", () => {
    for (const value of ["1", "true", "on", true]) expect(applicationListSchema.parse({ overdue: value }).overdue).toBe(true);
    for (const value of ["0", "no", "", undefined]) expect(applicationListSchema.parse({ overdue: value }).overdue).toBe(false);
  });

  it("refuses a month outside 1-12, an unknown flag and a department or type that is not a positive number", () => {
    expect(applicationListSchema.safeParse({ month: "0" }).success).toBe(false);
    expect(applicationListSchema.safeParse({ month: "13" }).success).toBe(false);
    expect(applicationListSchema.safeParse({ flag: "NOPE" }).success).toBe(false);
    expect(applicationListSchema.safeParse({ departmentId: "-2" }).success).toBe(false);
    expect(applicationListSchema.safeParse({ leaveTypeId: "abc" }).success).toBe(false);
  });
});

describe("applicationListSchema: All years and the notes that can be filtered", () => {
  it("allYears is off by default and on for 1, true or on", () => {
    expect(applicationListSchema.parse({}).allYears).toBe(false);
    for (const value of ["1", "true", "on", true]) expect(applicationListSchema.parse({ allYears: value }).allYears).toBe(true);
  });

  it("filters only by the notes the screen offers (a note that is not offered is refused)", () => {
    for (const flag of ["LATE", "PROVISIONAL", "ROSTER_MISSING", "OVER_DIRECTOR_DAYS", "OVER_WINDOW", "DIRECTOR_TYPE"]) expect(applicationListSchema.safeParse({ flag }).success, flag).toBe(true);
    expect(applicationListSchema.safeParse({ flag: "CERTIFICATE_REQUIRED" }).success).toBe(false);
  });
});
