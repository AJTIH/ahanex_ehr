import { describe, expect, it } from "vitest";
import { holidaySchema, saveHolidayOrganizationsSchema, updateHolidaySchema } from "@/features/holiday/validations/holiday-validation";
import { campusYear, holidaysHref, weekdayOf, yearOptions } from "@/features/holiday/constants/holiday-constants";

const base = { holidayDate: "2026-01-26", name: "Republic Day", holidayType: "NATIONAL" };
const bad = (patch, schema = holidaySchema) => schema.safeParse({ ...base, ...patch });
const message = (result) => result.error.issues.map((i) => i.message).join(" | ");

describe("holidaySchema", () => {
  it("accepts a valid holiday, trims the name and collapses inner spaces", () => {
    expect(holidaySchema.parse({ ...base, name: "  Republic   Day " })).toEqual(base);
  });

  it("refuses a day that does not exist on the calendar", () => {
    expect(message(bad({ holidayDate: "2026-02-30" }))).toContain("does not exist");
    expect(bad({ holidayDate: "2026-04-31" }).success).toBe(false);
    expect(bad({ holidayDate: "2026-13-01" }).success).toBe(false);
    expect(bad({ holidayDate: "2026-00-10" }).success).toBe(false);
    expect(bad({ holidayDate: "2025-02-29" }).success).toBe(false); // not a leap year
  });

  it("accepts 29 February of a leap year", () => {
    expect(bad({ holidayDate: "2028-02-29" }).success).toBe(true);
  });

  it("keeps the date between 2000-01-01 and 2100-12-31, both ends included", () => {
    expect(bad({ holidayDate: "2000-01-01" }).success).toBe(true);
    expect(bad({ holidayDate: "2100-12-31" }).success).toBe(true);
    expect(message(bad({ holidayDate: "1999-12-31" }))).toContain("between 2000 and 2100");
    expect(message(bad({ holidayDate: "2101-01-01" }))).toContain("between 2000 and 2100");
  });

  it("refuses an empty date and bad date text", () => {
    expect(message(bad({ holidayDate: "" }))).toContain("Enter the date.");
    for (const holidayDate of ["26-01-2026", "2026/01/26", "2026-1-26", "tomorrow"]) expect(message(bad({ holidayDate }))).toContain("Enter a valid date.");
  });

  it("limits the name to 1 to 150 characters", () => {
    expect(bad({ name: "x".repeat(150) }).success).toBe(true);
    expect(bad({ name: "x".repeat(151) }).success).toBe(false);
    expect(message(bad({ name: "  " }))).toContain("Enter a name.");
  });

  it("refuses a type outside NATIONAL, FESTIVAL and SPECIAL", () => {
    for (const holidayType of ["NATIONAL", "FESTIVAL", "SPECIAL"]) expect(bad({ holidayType }).success).toBe(true);
    expect(message(bad({ holidayType: "OPTIONAL" }))).toContain("Choose the type of holiday.");
    expect(bad({ holidayType: undefined }).success).toBe(false);
  });
});

describe("updateHolidaySchema", () => {
  it("needs isActive and applies the same date rule", () => {
    expect(updateHolidaySchema.safeParse(base).success).toBe(false);
    expect(updateHolidaySchema.parse({ ...base, isActive: false })).toMatchObject({ isActive: false });
    expect(bad({ holidayDate: "2026-02-30", isActive: true }, updateHolidaySchema).success).toBe(false);
  });
});

describe("holiday constants", () => {
  it("names the weekday of a plain calendar day", () => {
    expect(weekdayOf("2026-01-26")).toBe("Monday");
    expect(weekdayOf("2026-12-25")).toBe("Friday");
    expect(weekdayOf("")).toBe("");
    expect(weekdayOf("nope")).toBe("");
  });

  it("takes the campus year in Asia/Kolkata, not the server's UTC year", () => {
    expect(campusYear(new Date("2026-12-31T20:00:00Z"))).toBe(2027); // 01:30 on 1 January in India
    expect(campusYear(new Date("2026-12-31T18:00:00Z"))).toBe(2026); // 23:30 on 31 December in India
  });

  it("offers a window of years around the campus year and always the chosen one", () => {
    const now = new Date("2026-06-01T00:00:00Z");
    expect(yearOptions(2026, now)).toEqual([2023, 2024, 2025, 2026, 2027, 2028]);
    expect(yearOptions(2040, now)).toContain(2040);
    expect(yearOptions(2040, now)).toEqual([...yearOptions(2040, now)].sort((a, b) => a - b));
  });
});

describe("saveHolidayOrganizationsSchema", () => {
  const ok = { organizationIds: [1, 2], expectedUpdatedAt: "2026-11-22T10:00:00.000Z" };
  const check = (patch) => saveHolidayOrganizationsSchema.safeParse({ ...ok, ...patch });

  it("accepts a set of institutions, an empty set (every institution) and exactly 50", () => {
    expect(check({}).success).toBe(true);
    expect(check({ organizationIds: [] }).success).toBe(true);
    expect(check({ organizationIds: Array.from({ length: 50 }, (_, i) => i + 1) }).success).toBe(true);
  });

  it("refuses more than 50, a repeat, a non-integer or non-positive id, and a missing token", () => {
    expect(message(check({ organizationIds: Array.from({ length: 51 }, (_, i) => i + 1) }))).toContain("at most 50");
    expect(message(check({ organizationIds: [1, 1] }))).toContain("only once");
    expect(check({ organizationIds: [1.5] }).success).toBe(false);
    expect(check({ organizationIds: [0] }).success).toBe(false);
    expect(check({ organizationIds: ["1"] }).success).toBe(false);
    expect(check({ expectedUpdatedAt: "" }).success).toBe(false);
  });
});

describe("holidaysHref", () => {
  it("builds the list address from the year and the optional institution", () => {
    expect(holidaysHref({ year: 2027 })).toBe("/settings/hrm/holidays?year=2027");
    expect(holidaysHref({ year: "2027", organizationId: "3" })).toBe("/settings/hrm/holidays?year=2027&organizationId=3");
    expect(holidaysHref()).toBe("/settings/hrm/holidays");
  });
});
