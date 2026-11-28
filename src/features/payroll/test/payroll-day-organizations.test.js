import { describe, expect, it } from "vitest";
import { organizationOfDay, organizationRanges, organizationsOfDays } from "@/features/payroll/rules/day-organizations";

// The organization whose calendar governs each day of a payroll line (owner decision 2026-11-26: the calendar is per organization).
const HOSPITAL = 9;
const COLLEGE = 3;
const span = (assignmentId, organizationId, from, to) => ({ assignmentId, organizationId, from, to });
const october = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
// Rani: the Hospital until 11 Oct, the College from 12 Oct.
const RANI = [span(100, HOSPITAL, "2026-10-01", "2026-10-11"), span(101, COLLEGE, "2026-10-12", "2026-10-31")];

describe("organizationOfDay", () => {
  it("is the organization of the assignment in force that day, on both sides of the move", () => {
    expect(organizationOfDay(RANI, "2026-10-05")).toBe(HOSPITAL);
    expect(organizationOfDay(RANI, "2026-10-11")).toBe(HOSPITAL); // the last Hospital day
    expect(organizationOfDay(RANI, "2026-10-12")).toBe(COLLEGE); // the first College day
    expect(organizationOfDay(RANI, "2026-10-31")).toBe(COLLEGE);
  });

  it("is null for a day no assignment covers (and for no assignments at all)", () => {
    expect(organizationOfDay(RANI, "2026-09-30")).toBeNull();
    expect(organizationOfDay([span(100, HOSPITAL, "2026-10-01", "2026-10-09"), span(101, COLLEGE, "2026-10-12", "2026-10-31")], "2026-10-10")).toBeNull();
    expect(organizationOfDay([], "2026-10-05")).toBeNull();
    expect(organizationOfDay(undefined, "2026-10-05")).toBeNull();
  });

  it("when two assignments cover a day, the one that started last wins, then the higher id (the paying assignment's order)", () => {
    const overlapping = [span(100, HOSPITAL, "2026-10-01", "2026-10-31"), span(101, COLLEGE, "2026-10-10", "2026-10-31")];
    expect(organizationOfDay(overlapping, "2026-10-09")).toBe(HOSPITAL);
    expect(organizationOfDay(overlapping, "2026-10-10")).toBe(COLLEGE);
    expect(organizationOfDay(overlapping, "2026-10-31")).toBe(COLLEGE);
    // Same start day: the higher assignment id, whatever the order of the list.
    const sameStart = [span(205, COLLEGE, "2026-10-01", "2026-10-31"), span(204, HOSPITAL, "2026-10-01", "2026-10-31")];
    expect(organizationOfDay(sameStart, "2026-10-15")).toBe(COLLEGE);
    expect(organizationOfDay([...sameStart].reverse(), "2026-10-15")).toBe(COLLEGE);
  });
});

describe("organizationsOfDays", () => {
  it("maps each given day to its organization and leaves out a day no span covers", () => {
    const owners = organizationsOfDays(RANI, ["2026-10-05", "2026-10-12", "2026-11-02"]);
    expect([...owners]).toEqual([["2026-10-05", HOSPITAL], ["2026-10-12", COLLEGE]]);
  });

  it("a whole month in one organization has one owner for every day", () => {
    const owners = organizationsOfDays([span(100, COLLEGE, "2026-10-01", "2026-10-31")], october);
    expect(owners.size).toBe(31);
    expect(new Set(owners.values())).toEqual(new Set([COLLEGE]));
  });
});

describe("organizationRanges", () => {
  it("is one range per organization, from its first to its last day, ordered by first day", () => {
    expect(organizationRanges(organizationsOfDays(RANI, october))).toEqual([
      { organizationId: HOSPITAL, startedOn: "2026-10-01", endedOn: "2026-10-11" },
      { organizationId: COLLEGE, startedOn: "2026-10-12", endedOn: "2026-10-31" },
    ]);
  });

  it("a person who goes back to an organization has one range for it that also covers the days in between", () => {
    const there = [span(100, HOSPITAL, "2026-10-01", "2026-10-10"), span(101, COLLEGE, "2026-10-11", "2026-10-20"), span(102, HOSPITAL, "2026-10-21", "2026-10-31")];
    expect(organizationRanges(organizationsOfDays(there, october))).toEqual([
      { organizationId: HOSPITAL, startedOn: "2026-10-01", endedOn: "2026-10-31" },
      { organizationId: COLLEGE, startedOn: "2026-10-11", endedOn: "2026-10-20" },
    ]);
  });

  it("only the counted days make the range (a day no span covers is not in it) and no days give no ranges", () => {
    const owners = organizationsOfDays([span(100, COLLEGE, "2026-10-05", "2026-10-09")], october);
    expect(organizationRanges(owners)).toEqual([{ organizationId: COLLEGE, startedOn: "2026-10-05", endedOn: "2026-10-09" }]);
    expect(organizationRanges(new Map())).toEqual([]);
  });
});
