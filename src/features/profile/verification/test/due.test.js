import { describe, expect, it } from "vitest";
import { dueDate, isOverdue } from "@/features/profile/verification/rules/due";

describe("dueDate", () => {
  it("adds the days to the joining date, across month and year ends", () => {
    expect(dueDate("2026-11-24", 7)).toBe("2026-12-01");
    expect(dueDate("2026-12-20", 30)).toBe("2027-01-19");
    expect(dueDate("2028-02-20", 10)).toBe("2028-03-01"); // leap year
  });

  it("has no due date without a joining date", () => {
    expect(dueDate(null, 7)).toBeNull();
    expect(dueDate("", 7)).toBeNull();
  });
});

describe("isOverdue", () => {
  it("is overdue only after the due day and only while not verified", () => {
    expect(isOverdue("2026-12-01", "2026-12-01", false)).toBe(false); // the due day itself is still on time
    expect(isOverdue("2026-12-01", "2026-12-02", false)).toBe(true);
    expect(isOverdue("2026-12-01", "2026-12-02", true)).toBe(false);
    expect(isOverdue(null, "2026-12-02", false)).toBe(false);
  });
});
