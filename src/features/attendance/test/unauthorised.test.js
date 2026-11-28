import { describe, expect, it } from "vitest";
import { firstOfNextMonth, isUnauthorised, regulariseDeadline } from "@/features/attendance/rules/unauthorised";

describe("the deadline to put an absence right", () => {
  it("is the day plus the allowed days, or the 1st of the next month when that comes first", () => {
    expect(regulariseDeadline("2027-03-10", 2)).toBe("2027-03-12");
    expect(regulariseDeadline("2027-03-31", 2)).toBe("2027-04-01");
    expect(regulariseDeadline("2027-03-30", 2)).toBe("2027-04-01");
    expect(regulariseDeadline("2027-12-30", 2)).toBe("2028-01-01");
    expect(regulariseDeadline("2027-03-10", 0)).toBe("2027-03-10");
  });

  it("knows the first of the next month across a year end and a short month", () => {
    expect(firstOfNextMonth("2027-12-20")).toBe("2028-01-01");
    expect(firstOfNextMonth("2028-02-29")).toBe("2028-03-01");
    expect(firstOfNextMonth("2027-01-05")).toBe("2027-02-01");
  });
});

describe("isUnauthorised", () => {
  it("is false on the deadline day and true the day after", () => {
    expect(isUnauthorised({ date: "2027-03-10", withinDays: 2, todayIst: "2027-03-12" })).toBe(false);
    expect(isUnauthorised({ date: "2027-03-10", withinDays: 2, todayIst: "2027-03-13" })).toBe(true);
    expect(isUnauthorised({ date: "2027-03-31", withinDays: 2, todayIst: "2027-04-01" })).toBe(false);
    expect(isUnauthorised({ date: "2027-03-31", withinDays: 2, todayIst: "2027-04-02" })).toBe(true);
  });

  it("is never true while a leave application for the day is waiting", () => {
    expect(isUnauthorised({ date: "2027-03-10", withinDays: 2, todayIst: "2027-09-01", waitingLeave: true })).toBe(false);
  });
});
