import { describe, expect, it } from "vitest";
import { datesBetween, monthEnd, monthOf, monthsTouched, previousMonthStart, weekdayOf } from "../rules/calendar";

describe("roster calendar helpers", () => {
  it("monthOf gives the 1st of the month", () => {
    expect(monthOf("2027-03-17")).toBe("2027-03-01");
  });

  it("monthEnd gives the last day, incl. leap February and December", () => {
    expect(monthEnd("2027-02-01")).toBe("2027-02-28");
    expect(monthEnd("2028-02-10")).toBe("2028-02-29");
    expect(monthEnd("2027-12-01")).toBe("2027-12-31");
    expect(monthEnd("2027-04-30")).toBe("2027-04-30");
  });

  it("previousMonthStart steps back across a year", () => {
    expect(previousMonthStart("2027-03-01")).toBe("2027-02-01");
    expect(previousMonthStart("2028-01-01")).toBe("2027-12-01");
    expect(previousMonthStart("2028-01-19")).toBe("2027-12-01");
  });

  it("monthsTouched lists each month of a range, across a year end", () => {
    expect(monthsTouched("2027-12-20", "2028-01-10")).toEqual(["2027-12-01", "2028-01-01"]);
    expect(monthsTouched("2027-03-05", "2027-03-05")).toEqual(["2027-03-01"]);
    expect(monthsTouched("2027-01-31", "2027-03-01")).toEqual(["2027-01-01", "2027-02-01", "2027-03-01"]);
  });

  it("datesBetween is inclusive, and empty when the range is backwards", () => {
    expect(datesBetween("2027-02-27", "2027-03-02")).toEqual(["2027-02-27", "2027-02-28", "2027-03-01", "2027-03-02"]);
    expect(datesBetween("2027-03-05", "2027-03-05")).toEqual(["2027-03-05"]);
    expect(datesBetween("2027-03-05", "2027-03-04")).toEqual([]);
  });

  it("weekdayOf returns 0 for Sunday", () => {
    expect(weekdayOf("2027-03-07")).toBe(0);
    expect(weekdayOf("2027-03-01")).toBe(1);
  });
});
