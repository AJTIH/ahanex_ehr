import { describe, expect, it } from "vitest";
import { endedMonths, isRunnableMonth, monthBoundsOf, monthLabel } from "@/features/payroll/rules/month";

describe("payroll month rules", () => {
  it("runs only a month that has ended", () => {
    expect(isRunnableMonth("2026-10", "2026-11")).toBe(true);
    expect(isRunnableMonth("2026-11", "2026-11")).toBe(false);
    expect(isRunnableMonth("2026-12", "2026-11")).toBe(false);
    expect(isRunnableMonth("nonsense", "2026-11")).toBe(false);
  });

  it("gives the bounds of a month", () => {
    const bounds = monthBoundsOf("2026-02");
    expect(bounds).toMatchObject({ month: "2026-02", first: "2026-02-01", last: "2026-02-28" });
    expect(bounds.days).toHaveLength(28);
    expect(monthBoundsOf("2026-13")).toBeNull();
  });

  it("lists the ended months newest first, across a year end, never the current month", () => {
    expect(endedMonths("2026-02", 3)).toEqual(["2026-01", "2025-12", "2025-11"]);
    expect(endedMonths("2026-11")).toHaveLength(24);
    expect(endedMonths("2026-11")).not.toContain("2026-11");
    expect(endedMonths("nonsense")).toEqual([]);
  });

  it("names a month for display", () => {
    expect(monthLabel("2026-03")).toBe("March 2026");
    expect(monthLabel("bad")).toBe("bad");
  });
});
