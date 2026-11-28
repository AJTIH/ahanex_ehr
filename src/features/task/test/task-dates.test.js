import { describe, expect, it } from "vitest";
import { addDays, diffDays, dueLabel, dueTone, formatDay, formatRange, minutesLabel, monthGrid, startOfWeek } from "../lib/task-dates";

const TODAY = "2026-11-10"; // a Tuesday

describe("task date helpers", () => {
  it("adds days across a month boundary and measures the difference back", () => {
    expect(addDays("2026-11-28", 5)).toBe("2026-12-03");
    expect(diffDays("2026-11-10", "2026-12-03")).toBe(23);
    expect(diffDays("2026-11-10", "2026-11-08")).toBe(-2);
  });

  it("formats a day and a range", () => {
    expect(formatDay("2026-11-02")).toBe("2 Nov");
    expect(formatRange("2026-11-16", "2026-11-20")).toBe("16 Nov – 20 Nov");
    expect(formatRange("2026-11-16", "2026-11-16")).toBe("16 Nov");
  });

  it("labels a due date relative to today", () => {
    expect(dueLabel("2026-11-10", TODAY)).toBe("Today");
    expect(dueLabel("2026-11-11", TODAY)).toBe("Tomorrow");
    expect(dueLabel("2026-11-09", TODAY)).toBe("Yesterday");
    expect(dueLabel("2026-11-13", TODAY)).toBe("Fri");
    expect(dueLabel("2026-11-27", TODAY)).toBe("27 Nov");
    expect(dueLabel(null, TODAY)).toBe("No date");
  });

  it("picks the due tone, and never marks a finished task overdue", () => {
    expect(dueTone("2026-11-08", TODAY)).toBe("overdue");
    expect(dueTone("2026-11-08", TODAY, true)).toBe("later");
    expect(dueTone("2026-11-10", TODAY)).toBe("today");
    expect(dueTone("2026-11-12", TODAY)).toBe("soon");
    expect(dueTone("2026-11-30", TODAY)).toBe("later");
  });

  it("builds a Monday-first month grid that covers the whole month", () => {
    const weeks = monthGrid(2026, 10); // November 2026 starts on a Sunday
    expect(weeks[0][0]).toBe("2026-10-26");
    expect(weeks[0][6]).toBe("2026-11-01");
    expect(weeks.flat()).toContain("2026-11-30");
    expect(weeks.every((week) => week.length === 7)).toBe(true);
  });

  it("finds the Monday of a week", () => {
    expect(startOfWeek("2026-11-12")).toBe("2026-11-09");
    expect(startOfWeek("2026-11-15")).toBe("2026-11-09");
  });

  it("formats minutes as hours and minutes", () => {
    expect(minutesLabel(0)).toBe("");
    expect(minutesLabel(45)).toBe("45m");
    expect(minutesLabel(60)).toBe("1h 00m");
    expect(minutesLabel(135)).toBe("2h 15m");
  });
});
