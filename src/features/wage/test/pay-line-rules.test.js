import { describe, expect, it } from "vitest";
import { fromCents, isCurrent, isUpcoming, latestLineIds, readEnd, summarize, toCents, wagesShare } from "@/features/wage/rules/payLineRules";

const TODAY = "2026-06-15";
const ACTIVE = { status: "ACTIVE", termEnd: null, leftOn: null };
const line = (patch = {}) => ({ id: 1, payHeadId: 5, headName: "Basic + DA", kind: "EARNING", isCodeWage: true, amount: "1000.00", effectiveFrom: "2026-01-01", effectiveTo: null, voidedAt: null, ...patch });

describe("toCents / fromCents", () => {
  it("reads whole and decimal rupees as exact cents", () => {
    expect(toCents("1500.10")).toBe(150010);
    expect(toCents("1500")).toBe(150000);
    expect(toCents("0.5")).toBe(50);
    expect(toCents(" 12.05 ")).toBe(1205);
  });

  it("refuses zero, negatives, three decimals, text, blanks, non-strings and more than 10 integer digits", () => {
    for (const bad of ["0", "0.00", "-5", "12.345", "abc", "", " ", "1e3", "12345678901", null, undefined, 15, "1,500"]) expect(toCents(bad), String(bad)).toBeNull();
    expect(toCents("9999999999.99")).toBe(999999999999);
  });

  it("writes cents back with two decimals and sums without float drift", () => {
    expect(fromCents(toCents("1500.10") + toCents("2000.20"))).toBe("3500.30");
    expect(fromCents(5)).toBe("0.05");
    expect(fromCents(0)).toBe("0.00");
    expect(fromCents(150000)).toBe("1500.00");
  });

  it("keeps the sign of a negative amount (a net salary whose recoveries exceed the gross)", () => {
    expect(fromCents(-5)).toBe("-0.05");
    expect(fromCents(-150000)).toBe("-1500.00");
    expect(fromCents(-150010)).toBe("-1500.10");
    expect(fromCents(150010 + 200020 - 25050)).toBe("3249.80"); // 1500.10 + 2000.20 - 250.50
  });
});

describe("which lines are in force", () => {
  it("a line open since yesterday is current; one starting tomorrow is upcoming only", () => {
    expect(isCurrent(line({ effectiveFrom: "2026-06-14" }), ACTIVE, TODAY)).toBe(true);
    const tomorrow = line({ effectiveFrom: "2026-06-16" });
    expect(isCurrent(tomorrow, ACTIVE, TODAY)).toBe(false);
    expect(isUpcoming(tomorrow, ACTIVE, TODAY)).toBe(true);
  });

  it("a line ended yesterday is history; one ending today is still current", () => {
    expect(isCurrent(line({ effectiveTo: "2026-06-14" }), ACTIVE, TODAY)).toBe(false);
    expect(isCurrent(line({ effectiveTo: "2026-06-15" }), ACTIVE, TODAY)).toBe(true);
  });

  it("a voided line is neither current nor upcoming", () => {
    expect(isCurrent(line({ voidedAt: "2026-06-01T00:00:00" }), ACTIVE, TODAY)).toBe(false);
    expect(isUpcoming(line({ effectiveFrom: "2026-07-01", voidedAt: "2026-06-01T00:00:00" }), ACTIVE, TODAY)).toBe(false);
  });

  it("the lines of a term that has ended are read as ending on its leaving day, or its term end for a closed term", () => {
    const left = { status: "LEFT", termEnd: null, leftOn: "2026-05-31" };
    expect(readEnd(line(), left)).toBe("2026-05-31");
    expect(isCurrent(line(), left, TODAY)).toBe(false);
    const closed = { status: "CLOSED", termEnd: "2026-03-31", leftOn: null };
    expect(readEnd(line(), closed)).toBe("2026-03-31");
    expect(readEnd(line({ effectiveTo: "2026-02-10" }), closed)).toBe("2026-02-10"); // an earlier end still wins
    expect(isUpcoming(line({ effectiveFrom: "2026-07-01" }), left, TODAY)).toBe(false); // a term that ended has no upcoming lines
  });
});

describe("summarize", () => {
  const lines = [
    line({ id: 1, headName: "Basic + DA", amount: "1500.10" }),
    line({ id: 2, headName: "HRA", isCodeWage: false, amount: "2000.20" }),
    line({ id: 3, headName: "Hostel fee", kind: "DEDUCTION", isCodeWage: false, amount: "250.50" }),
    line({ id: 4, headName: "Old HRA", isCodeWage: false, amount: "999.00", effectiveTo: "2026-02-28" }),
    line({ id: 5, headName: "HRA", isCodeWage: false, amount: "2500.00", effectiveFrom: "2026-09-01" }),
    line({ id: 6, headName: "Typo", amount: "70000.00", voidedAt: "2026-02-01T00:00:00" }),
  ];

  it("totals only what is in force today, cent-exact", () => {
    const s = summarize(lines, ACTIVE, TODAY);
    expect(fromCents(s.grossCents)).toBe("3500.30");
    expect(fromCents(s.recoveriesCents)).toBe("250.50");
    expect(s.current.map((l) => l.id).sort()).toEqual([1, 2, 3]); // order within the list is by head name
    expect(s.upcoming.map((l) => l.id)).toEqual([5]);
  });

  it("keeps ended and voided lines in the history, newest first (same start day: the later row first)", () => {
    const s = summarize(lines, ACTIVE, TODAY);
    expect(s.history.map((l) => l.id)).toEqual([6, 4]);
  });

  it("no lines: both totals are 0.00 and there is nothing to list", () => {
    const s = summarize([], ACTIVE, TODAY);
    expect(fromCents(s.grossCents)).toBe("0.00");
    expect(fromCents(s.recoveriesCents)).toBe("0.00");
    expect([s.current, s.upcoming, s.history]).toEqual([[], [], []]);
  });

  it("for a left term nothing is current and every line is history", () => {
    const s = summarize(lines.slice(0, 3), { status: "LEFT", termEnd: null, leftOn: "2026-05-31" }, TODAY);
    expect(s.current).toEqual([]);
    expect(s.history).toHaveLength(3);
    expect(s.grossCents).toBe(0);
  });
});

describe("latestLineIds", () => {
  it("picks the latest not-voided line of each head, by start day and then id", () => {
    const lines = [
      line({ id: 1, payHeadId: 5, effectiveFrom: "2026-01-01", effectiveTo: "2026-02-28" }),
      line({ id: 2, payHeadId: 5, effectiveFrom: "2026-03-01" }),
      line({ id: 3, payHeadId: 5, effectiveFrom: "2026-04-01", voidedAt: "2026-04-02T00:00:00" }), // voided: never the latest
      line({ id: 4, payHeadId: 6, effectiveFrom: "2026-01-01" }),
      line({ id: 5, payHeadId: 6, effectiveFrom: "2026-01-01" }), // same start day: the later row wins
    ];
    expect([...latestLineIds(lines)].sort()).toEqual([2, 5]);
  });

  it("is empty for no lines and for lines that are all voided", () => {
    expect(latestLineIds([]).size).toBe(0);
    expect(latestLineIds([line({ voidedAt: "2026-01-02T00:00:00" })]).size).toBe(0);
  });
});

describe("wagesShare (Code on Wages 50% advisory)", () => {
  const basic = (amount) => line({ amount });
  const other = (amount) => line({ id: 9, headName: "HRA", isCodeWage: false, amount });

  it("is 60% and not below half for basic 6000 of gross 10000", () => {
    expect(wagesShare([basic("6000.00"), other("4000.00")])).toEqual({ percent: 60, belowHalf: false });
  });

  it("is 40% and below half for basic 4000 of gross 10000", () => {
    expect(wagesShare([basic("4000.00"), other("6000.00")])).toEqual({ percent: 40, belowHalf: true });
  });

  it("exactly half is not below half", () => {
    expect(wagesShare([basic("5000.00"), other("5000.00")])).toEqual({ percent: 50, belowHalf: false });
  });

  it("ignores deductions and is null when there is no gross", () => {
    expect(wagesShare([line({ kind: "DEDUCTION", amount: "500.00" })])).toBeNull();
    expect(wagesShare([])).toBeNull();
  });

  it("rounds to one decimal", () => {
    expect(wagesShare([basic("1.00"), other("2.00")])).toEqual({ percent: 33.3, belowHalf: true });
  });
});
