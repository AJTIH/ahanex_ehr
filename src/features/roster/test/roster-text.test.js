import { describe, expect, it } from "vitest";
import { TONE_CELL, TONE_HEAD, cellTipLines, dayTone, secondSaturday, weekOffLabel } from "../constants/roster-text";

const day = (over = {}) => ({ date: "2027-03-03", weekday: 3, holiday: null, ...over });
const SUNDAY = day({ date: "2027-03-07", weekday: 0 });
const SHIFT = { id: 7, code: "M", name: "Morning", kind: "WORK", startTime: "08:00", endTime: "14:00" };

// March 2027: Saturdays are the 6th, 13th, 20th and 27th, so the 13th is the second Saturday.
describe("second Saturday", () => {
  it("is the Saturday of the 8th to the 14th, and no other Saturday", () => {
    expect(secondSaturday(day({ date: "2027-03-06", weekday: 6 }))).toBe(false);
    expect(secondSaturday(day({ date: "2027-03-13", weekday: 6 }))).toBe(true);
    expect(secondSaturday(day({ date: "2027-03-20", weekday: 6 }))).toBe(false);
    expect(secondSaturday(day({ date: "2027-03-27", weekday: 6 }))).toBe(false);
  });

  it("a month that starts on a Saturday has its second Saturday on the 8th; a weekday on the 8th-14th is not one", () => {
    expect(secondSaturday(day({ date: "2026-08-08", weekday: 6 }))).toBe(true); // 1 Aug 2026 is a Saturday
    expect(secondSaturday(day({ date: "2027-03-10", weekday: 3 }))).toBe(false);
  });

  it("every month has exactly one second Saturday (2027 and 2028, incl. leap February)", () => {
    for (const year of [2027, 2028]) {
      for (let month = 1; month <= 12; month += 1) {
        const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
        let count = 0;
        for (let d = 1; d <= last; d += 1) {
          const date = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
          if (secondSaturday({ date, weekday })) count += 1;
        }
        expect(count, `${year}-${month}`).toBe(1);
      }
    }
  });
});

describe("dayTone", () => {
  it("a Sunday and the second Saturday are weekoff; an ordinary day and the other Saturdays have no tone", () => {
    expect(dayTone(SUNDAY)).toBe("weekoff");
    expect(dayTone(day({ date: "2027-03-13", weekday: 6 }))).toBe("weekoff");
    expect(dayTone(day({ date: "2027-03-06", weekday: 6 }))).toBeNull();
    expect(dayTone(day())).toBeNull();
  });

  it("a day in the holiday calendar is holiday, and wins over a Sunday or a second Saturday", () => {
    expect(dayTone(day({ holiday: "Festival" }))).toBe("holiday");
    expect(dayTone({ ...SUNDAY, holiday: "Festival" })).toBe("holiday");
    expect(dayTone(day({ date: "2027-03-13", weekday: 6, holiday: "Festival" }))).toBe("holiday");
  });

  it("the two tones have different colours, both from the theme tokens (no hard-coded colour)", () => {
    expect(TONE_HEAD.weekoff).toMatch(/destructive/);
    expect(TONE_CELL.weekoff).toMatch(/destructive/);
    expect(TONE_HEAD.holiday).toMatch(/warning/);
    expect(TONE_CELL.holiday).toMatch(/warning/);
    expect(TONE_HEAD.weekoff).not.toBe(TONE_HEAD.holiday);
    for (const text of [...Object.values(TONE_HEAD), ...Object.values(TONE_CELL)]) expect(text).not.toMatch(/#|rgb|\[/);
  });
});

describe("weekOffLabel", () => {
  it("names the Sunday and the second Saturday", () => {
    expect(weekOffLabel(SUNDAY)).toBe("Sunday");
    expect(weekOffLabel(day({ date: "2027-03-13", weekday: 6 }))).toBe("Second Saturday");
    expect(weekOffLabel(day())).toBeNull();
  });
});

describe("cellTipLines", () => {
  it("names the employee by Emp No, the day, and the duty with its name and times", () => {
    const lines = cellTipLines({ empNo: "1001", fullName: "Anu Thomas", day: day(), shift: SHIFT, code: "M", pending: false, reason: null });
    expect(lines).toEqual(["Emp No 1001 · Anu Thomas", "Wednesday, 3 Mar 2027", "M — Morning (08:00–14:00)"]);
  });

  it("adds Sunday, Second Saturday or the holiday name from the calendar to the day line", () => {
    const base = { empNo: "1", fullName: "A", shift: null, code: "", pending: false, reason: null };
    expect(cellTipLines({ ...base, day: SUNDAY })[1]).toBe("Sunday, 7 Mar 2027 · Sunday");
    expect(cellTipLines({ ...base, day: day({ date: "2027-03-13", weekday: 6 }) })[1]).toBe("Saturday, 13 Mar 2027 · Second Saturday");
    expect(cellTipLines({ ...base, day: day({ holiday: "Festival day" }) })[1]).toBe("Wednesday, 3 Mar 2027 · Holiday: Festival day");
    expect(cellTipLines({ ...base, day: { ...SUNDAY, holiday: "Festival day" } })[1]).toBe("Sunday, 7 Mar 2027 · Holiday: Festival day");
  });

  it("says when nothing is planned, when a change is unsaved, and when the cell was cleared", () => {
    const base = { empNo: "1", fullName: "A", day: day(), shift: null, reason: null };
    expect(cellTipLines({ ...base, code: "", pending: false })[2]).toBe("No duty planned");
    expect(cellTipLines({ ...base, shift: SHIFT, code: "M", pending: true })[2]).toBe("M — Morning (08:00–14:00) · unsaved");
    expect(cellTipLines({ ...base, code: "", pending: true })[2]).toBe("Cleared · unsaved");
  });

  it("shows only the code when the duty code is no longer approved, and appends the reason a cell cannot be edited", () => {
    const lines = cellTipLines({ empNo: "1", fullName: "A", day: day(), shift: null, code: "X", pending: false, reason: "This month is locked" });
    expect(lines).toEqual(["Emp No 1 · A", "Wednesday, 3 Mar 2027", "X", "This month is locked"]);
  });
});
