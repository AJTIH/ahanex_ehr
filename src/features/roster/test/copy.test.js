import { describe, expect, it } from "vitest";
import { copySourceDate, planCopy } from "../rules/copy";
import { datesBetween, monthEnd, monthOf, previousMonthStart, weekdayOf } from "../rules/calendar";

describe("copySourceDate", () => {
  it.each([
    ["2027-03-01", "2027-02-01"], // 28 days back
    ["2027-03-28", "2027-02-28"],
    ["2027-03-29", "2027-02-01"], // 28 back is 2027-03-01 (same month), so 56 back
    ["2027-03-31", "2027-02-03"], // 28 back is 2027-03-03, 56 back is 2027-02-03
    ["2027-02-01", "2027-01-04"],
    ["2027-01-31", "2026-12-06"], // 28 back is 2027-01-03, 56 back is 2026-12-06
  ])("%s takes %s", (target, source) => {
    expect(copySourceDate(target)).toBe(source);
  });

  it("always lands in the previous month on the same weekday, for every day of 2027 and 2028 (incl. leap February)", () => {
    for (const date of datesBetween("2027-01-01", "2028-12-31")) {
      const source = copySourceDate(date);
      expect(monthOf(source), date).toBe(previousMonthStart(monthOf(date)));
      expect(weekdayOf(source), date).toBe(weekdayOf(date));
    }
  });
});

const MONTH = "2027-03-01";
const everyoneAssigned = () => true;
const base = (over = {}) => ({
  targetMonth: MONTH,
  employees: [{ employmentId: 1 }],
  sourceEntries: [],
  targetCells: [],
  allowedShiftIds: new Set([10, 11]),
  assignmentOn: everyoneAssigned,
  ...over,
});
// One source entry for every day of February 2027.
const february = (employmentId, shiftId) => datesBetween("2027-02-01", monthEnd("2027-02-01")).map((date) => ({ employmentId, date, shiftId }));

describe("planCopy", () => {
  it("fills the whole target month from a full source month and counts nothing skipped", () => {
    const { cells, skipped } = planCopy(base({ sourceEntries: february(1, 10) }));
    expect(cells).toHaveLength(31);
    expect(cells.every((c) => c.employmentId === 1 && c.shiftId === 10)).toBe(true);
    expect(skipped).toEqual({ alreadyFilled: 0, notInDepartment: 0, shiftNotAllowed: 0, noSource: 0 });
  });

  it("only produces dates of the target month", () => {
    const { cells } = planCopy(base({ sourceEntries: february(1, 10) }));
    expect(cells.every((c) => c.date.startsWith("2027-03-"))).toBe(true);
  });

  it("never overwrites a filled cell and counts it", () => {
    const { cells, skipped } = planCopy(base({ sourceEntries: february(1, 10), targetCells: [{ employmentId: 1, date: "2027-03-05" }] }));
    expect(cells.find((c) => c.date === "2027-03-05")).toBeUndefined();
    expect(skipped.alreadyFilled).toBe(1);
    expect(cells).toHaveLength(30);
  });

  it("skips days the employee is not in the department and counts them", () => {
    const { cells, skipped } = planCopy(base({ sourceEntries: february(1, 10), assignmentOn: (_id, date) => date >= "2027-03-16" }));
    expect(cells).toHaveLength(16);
    expect(skipped.notInDepartment).toBe(15);
  });

  it("skips a source shift that is no longer allowed and counts it", () => {
    const { cells, skipped } = planCopy(base({ sourceEntries: february(1, 99) }));
    expect(cells).toHaveLength(0);
    expect(skipped.shiftNotAllowed).toBe(31);
  });

  it("copes with an employee who has nothing in the source month (joined this month): no cells, no error", () => {
    const { cells, skipped } = planCopy(base({ employees: [{ employmentId: 1 }, { employmentId: 2 }], sourceEntries: february(1, 10) }));
    expect(cells.filter((c) => c.employmentId === 2)).toHaveLength(0);
    expect(skipped.noSource).toBe(31);
  });

  it("takes day 29-31 from two steps back (29 March copies 1 February)", () => {
    const { cells } = planCopy(base({ sourceEntries: [{ employmentId: 1, date: "2027-02-01", shiftId: 11 }] }));
    expect(cells.find((c) => c.date === "2027-03-29")).toMatchObject({ shiftId: 11 });
    expect(cells.find((c) => c.date === "2027-03-01")).toMatchObject({ shiftId: 11 }); // 28 back is also 2027-02-01
  });

  it("a second run over its own result fills nothing and reports the first run's cells as already filled", () => {
    const first = planCopy(base({ sourceEntries: february(1, 10) }));
    const second = planCopy(base({ sourceEntries: february(1, 10), targetCells: first.cells }));
    expect(second.cells).toHaveLength(0);
    expect(second.skipped.alreadyFilled).toBe(first.cells.length);
  });
});
