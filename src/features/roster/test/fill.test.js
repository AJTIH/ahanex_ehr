import { describe, expect, it } from "vitest";
import { planFill } from "../rules/fill";

// March 2027: the 1st is a Monday, the 7th and the 14th are Sundays.
const dates = ["2027-03-05", "2027-03-06", "2027-03-07", "2027-03-08", "2027-03-14"];
const cellsFor = (...ids) => ids.flatMap((employmentId) => dates.map((date) => ({ employmentId, date })));
const empty = () => null;
const DUTY = 7;
const WEEK_OFF = 9;

describe("planFill", () => {
  it("sets the duty on every cell, including Sundays when the Sunday option is off", () => {
    const { changes, weekOffDays } = planFill({ cells: cellsFor(1), valueOf: empty, shiftId: DUTY });
    expect(changes).toHaveLength(5);
    expect(changes.every((c) => c.shiftId === DUTY)).toBe(true);
    expect(weekOffDays).toBe(0);
  });

  it("with Sunday as a week off, every Sunday gets the week-off code and the other days get the duty", () => {
    const { changes, weekOffDays } = planFill({ cells: cellsFor(1), valueOf: empty, shiftId: DUTY, weekOff: { enabled: true, shiftId: WEEK_OFF } });
    expect(changes.filter((c) => c.shiftId === WEEK_OFF).map((c) => c.date)).toEqual(["2027-03-07", "2027-03-14"]);
    expect(changes.filter((c) => c.shiftId === DUTY)).toHaveLength(3);
    expect(weekOffDays).toBe(2);
  });

  it("ignores the Sunday option when no week-off code is given (enabled without a code)", () => {
    const { changes } = planFill({ cells: cellsFor(1), valueOf: empty, shiftId: DUTY, weekOff: { enabled: true, shiftId: null } });
    expect(changes.every((c) => c.shiftId === DUTY)).toBe(true);
  });

  it("a night-off or week-off code can itself be the duty to fill", () => {
    const { changes } = planFill({ cells: cellsFor(1), valueOf: empty, shiftId: 11 });
    expect(changes.every((c) => c.shiftId === 11)).toBe(true);
  });

  it("replace = false leaves filled cells alone and counts them; replace = true overwrites them", () => {
    const valueOf = (_id, date) => (date === "2027-03-06" ? 8 : null);
    const keep = planFill({ cells: cellsFor(1), valueOf, shiftId: DUTY, replace: false });
    expect(keep.changes.map((c) => c.date)).not.toContain("2027-03-06");
    expect(keep.skippedFilled).toBe(1);
    const over = planFill({ cells: cellsFor(1), valueOf, shiftId: DUTY, replace: true });
    expect(over.changes.map((c) => c.date)).toContain("2027-03-06");
    expect(over.skippedFilled).toBe(0);
  });

  it("a cell that already holds the code it would get is not a change", () => {
    const valueOf = () => DUTY;
    const result = planFill({ cells: cellsFor(1), valueOf, shiftId: DUTY });
    expect(result.changes).toEqual([]);
    expect(result.unchanged).toBe(5);
  });

  it("a Sunday already holding the week-off code is unchanged, and one holding a duty is replaced by it", () => {
    const valueOf = (_id, date) => (date === "2027-03-07" ? WEEK_OFF : date === "2027-03-14" ? DUTY : null);
    const { changes, unchanged } = planFill({ cells: cellsFor(1), valueOf, shiftId: DUTY, weekOff: { enabled: true, shiftId: WEEK_OFF } });
    expect(unchanged).toBeGreaterThanOrEqual(1);
    expect(changes.find((c) => c.date === "2027-03-14")).toMatchObject({ shiftId: WEEK_OFF });
    expect(changes.find((c) => c.date === "2027-03-07")).toBeUndefined();
  });

  it("works for many employees and only touches the cells it is given (the caller removed the non-editable ones)", () => {
    const cells = cellsFor(1, 2, 3).filter((c) => !(c.employmentId === 2 && c.date === "2027-03-08"));
    const { changes } = planFill({ cells, valueOf: empty, shiftId: DUTY });
    expect(changes).toHaveLength(14);
    expect(changes.find((c) => c.employmentId === 2 && c.date === "2027-03-08")).toBeUndefined();
  });

  it("an empty cell list changes nothing and does not fail", () => {
    expect(planFill({ cells: [], valueOf: empty, shiftId: DUTY })).toEqual({ changes: [], weekOffDays: 0, skippedFilled: 0, unchanged: 0 });
  });
});
