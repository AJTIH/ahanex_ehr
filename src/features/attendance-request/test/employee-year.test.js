import { describe, expect, it } from "vitest";
import { countFor, employeeYear, isWithin, sameMonth } from "@/features/attendance-request/rules/employee-year";

describe("employeeYear: the 12 months from the joining anniversary", () => {
  it("runs from the last anniversary on or before the date to the day before the next one", () => {
    expect(employeeYear("2025-08-15", "2027-11-10")).toEqual({ from: "2027-08-15", to: "2028-08-14" });
    expect(employeeYear("2025-08-15", "2027-03-01")).toEqual({ from: "2026-08-15", to: "2027-08-14" });
  });

  it("the anniversary day itself starts a new year and the day before ends the old one", () => {
    expect(employeeYear("2025-08-15", "2027-08-14")).toEqual({ from: "2026-08-15", to: "2027-08-14" });
    expect(employeeYear("2025-08-15", "2027-08-15")).toEqual({ from: "2027-08-15", to: "2028-08-14" });
  });

  it("the first year starts on the joining date; a date before it is placed in the first year", () => {
    expect(employeeYear("2025-08-15", "2025-08-15")).toEqual({ from: "2025-08-15", to: "2026-08-14" });
    expect(employeeYear("2025-08-15", "2025-01-01")).toEqual({ from: "2025-08-15", to: "2026-08-14" });
    expect(employeeYear("2025-08-15", "2026-08-14")).toEqual({ from: "2025-08-15", to: "2026-08-14" });
  });

  it("a 1 January joiner has the calendar year", () => {
    expect(employeeYear("2020-01-01", "2027-11-10")).toEqual({ from: "2027-01-01", to: "2027-12-31" });
  });

  it("a 29 February joiner's anniversary is 28 February in a common year and 29 February in a leap year", () => {
    expect(employeeYear("2024-02-29", "2027-02-28")).toEqual({ from: "2027-02-28", to: "2028-02-28" });
    expect(employeeYear("2024-02-29", "2027-02-27")).toEqual({ from: "2026-02-28", to: "2027-02-27" });
    expect(employeeYear("2024-02-29", "2028-03-01")).toEqual({ from: "2028-02-29", to: "2029-02-27" });
  });
});

describe("isWithin / sameMonth", () => {
  it("both ends of the period are inside", () => {
    const period = { from: "2027-08-15", to: "2028-08-14" };
    expect(isWithin("2027-08-15", period)).toBe(true);
    expect(isWithin("2028-08-14", period)).toBe(true);
    expect(isWithin("2027-08-14", period)).toBe(false);
    expect(isWithin("2028-08-15", period)).toBe(false);
  });

  it("compares the calendar month", () => {
    expect(sameMonth("2027-03-01", "2027-03-31")).toBe(true);
    expect(sameMonth("2027-03-31", "2027-04-01")).toBe(false);
    expect(sameMonth("2026-03-10", "2027-03-10")).toBe(false);
  });
});

describe("countFor: this request is the next one after the live requests", () => {
  const joinedOn = "2025-08-15";

  it("is the first with nothing live", () => {
    expect(countFor({ joinedOn, date: "2027-11-10", live: [] })).toMatchObject({ nth: 1, monthNth: 1, period: { from: "2027-08-15", to: "2028-08-14" } });
  });

  it("counts only the requests inside the employee year for the year, and the calendar month for the month", () => {
    const live = [{ date: "2027-08-10" }, { date: "2027-09-02" }, { date: "2027-11-03" }, { date: "2028-09-01" }];
    expect(countFor({ joinedOn, date: "2027-11-10", live })).toMatchObject({ nth: 3, monthNth: 2 }); // 09-02 and 11-03 are in the year; only 11-03 in November
  });

  it("a month that straddles two employee years counts the whole calendar month for the monthly limit", () => {
    const live = [{ date: "2027-08-10" }, { date: "2027-08-16" }]; // the 10th is the old year, the 16th the new one
    expect(countFor({ joinedOn, date: "2027-08-20", live })).toMatchObject({ nth: 2, monthNth: 3 });
  });
});
