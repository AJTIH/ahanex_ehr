import { describe, expect, it } from "vitest";
import { classifyDays, datesBetween, daysBetween, isOffDay } from "@/features/leave-application/rules/leave-days";

// 2027-03-15 is a Monday; 13 and 14 are the Saturday and Sunday before it.
const work = (from, to) => new Map(datesBetween(from, to).map((d) => [d, "WORK"]));

describe("dates", () => {
  it("counts days between dates and lists a range inclusive", () => {
    expect(daysBetween("2027-03-15", "2027-03-17")).toBe(2);
    expect(daysBetween("2027-03-17", "2027-03-15")).toBe(-2);
    expect(datesBetween("2027-02-27", "2027-03-02")).toEqual(["2027-02-27", "2027-02-28", "2027-03-01", "2027-03-02"]);
  });

  it("a holiday and a roster weekly off or other off are days off; a working day and a date with no entry are not", () => {
    const holidays = new Map([["2027-03-16", { id: 9, name: "Fest" }]]);
    const roster = new Map([["2027-03-13", "WEEKLY_OFF"], ["2027-03-14", "OTHER_OFF"], ["2027-03-15", "WORK"]]);
    expect([isOffDay("2027-03-16", holidays, roster), isOffDay("2027-03-13", holidays, roster), isOffDay("2027-03-14", holidays, roster)]).toEqual([true, true, true]);
    expect([isOffDay("2027-03-15", holidays, roster), isOffDay("2027-03-17", holidays, roster)]).toEqual([false, false]);
  });
});

describe("classifyDays", () => {
  it("makes a holiday inside the range a day that does not count, naming the holiday", () => {
    const days = classifyDays({ from: "2027-03-15", to: "2027-03-17", holidays: new Map([["2027-03-16", { id: 9, name: "Fest" }]]), roster: work("2027-03-15", "2027-03-17") });
    expect(days.map((d) => [d.date, d.kind, d.tenths])).toEqual([["2027-03-15", "LEAVE", 10], ["2027-03-16", "HOLIDAY", 0], ["2027-03-17", "LEAVE", 10]]);
    expect(days[1]).toMatchObject({ holidayId: 9, holidayName: "Fest" });
  });

  it("reads a weekly off and another off from the published roster", () => {
    const roster = new Map([["2027-03-13", "WEEKLY_OFF"], ["2027-03-14", "OTHER_OFF"], ["2027-03-15", "WORK"]]);
    const days = classifyDays({ from: "2027-03-13", to: "2027-03-15", holidays: new Map(), roster });
    expect(days.map((d) => [d.kind, d.tenths])).toEqual([["WEEKLY_OFF", 0], ["OFF", 0], ["LEAVE", 10]]);
  });

  it("counts a date with no published roster entry as leave and marks it not rostered", () => {
    const days = classifyDays({ from: "2027-03-15", to: "2027-03-15", holidays: new Map(), roster: new Map() });
    expect(days).toEqual([expect.objectContaining({ kind: "LEAVE", tenths: 10, unrostered: true })]);
  });

  it("makes a half day on one working day 5 tenths; on a weekly off it is nothing; over several days the session is ignored", () => {
    const roster = new Map([["2027-03-13", "WEEKLY_OFF"], ["2027-03-15", "WORK"], ["2027-03-16", "WORK"]]);
    expect(classifyDays({ from: "2027-03-15", to: "2027-03-15", session: "FIRST_HALF", holidays: new Map(), roster })[0]).toMatchObject({ kind: "HALF_LEAVE", tenths: 5 });
    expect(classifyDays({ from: "2027-03-13", to: "2027-03-13", session: "SECOND_HALF", holidays: new Map(), roster })[0]).toMatchObject({ kind: "WEEKLY_OFF", tenths: 0 });
    expect(classifyDays({ from: "2027-03-15", to: "2027-03-16", session: "FIRST_HALF", holidays: new Map(), roster }).map((d) => d.tenths)).toEqual([10, 10]);
  });
});
