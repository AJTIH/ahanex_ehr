import { describe, expect, it } from "vitest";
import { addDays, addMonths, commonYearEndOn, compareIso, completedMonths } from "@/features/leave-balance/rules/dates";

describe("addDays", () => {
  it("moves across month, year and leap-day boundaries", () => {
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDays("2027-03-20", 0)).toBe("2027-03-20");
  });
});

describe("addMonths", () => {
  it("clamps to the last day of the target month", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
  });

  it("computes from the anchor, so the day never drifts", () => {
    expect(addMonths("2027-01-31", 2)).toBe("2027-03-31");
    expect(addMonths("2027-01-31", 3)).toBe("2027-04-30");
    expect(addMonths("2027-01-31", 4)).toBe("2027-05-31");
  });

  it("handles whole years, year roll-over and negative months", () => {
    expect(addMonths("2027-03-20", 12)).toBe("2028-03-20");
    expect(addMonths("2027-11-15", 3)).toBe("2028-02-15");
    expect(addMonths("2027-03-20", 0)).toBe("2027-03-20");
    expect(addMonths("2027-03-20", -1)).toBe("2027-02-20");
    expect(addMonths("2027-01-15", -2)).toBe("2026-11-15");
  });

  it("keeps a 29 February anchor on 29 February in leap years only", () => {
    expect(addMonths("2028-02-29", 12)).toBe("2029-02-28");
    expect(addMonths("2028-02-29", 48)).toBe("2032-02-29");
  });
});

describe("compareIso", () => {
  it("orders dates", () => {
    expect(compareIso("2027-01-01", "2027-01-02")).toBe(-1);
    expect(compareIso("2027-01-02", "2027-01-01")).toBe(1);
    expect(compareIso("2027-01-01", "2027-01-01")).toBe(0);
    expect(compareIso("2026-12-31", "2027-01-01")).toBe(-1);
  });
});

describe("completedMonths", () => {
  it("counts a month complete on its anniversary day", () => {
    expect(completedMonths("2027-03-20", "2028-03-19")).toBe(11);
    expect(completedMonths("2027-03-20", "2028-03-20")).toBe(12);
    expect(completedMonths("2027-03-20", "2027-04-19")).toBe(0);
    expect(completedMonths("2027-03-20", "2027-04-20")).toBe(1);
  });

  it("treats the clamped month end as the anniversary of a 29th-31st", () => {
    expect(completedMonths("2027-01-31", "2027-02-27")).toBe(0);
    expect(completedMonths("2027-01-31", "2027-02-28")).toBe(1);
    expect(completedMonths("2027-01-31", "2027-03-30")).toBe(1);
    expect(completedMonths("2027-01-31", "2027-03-31")).toBe(2);
  });

  it("is zero on the same day and never negative", () => {
    expect(completedMonths("2027-03-20", "2027-03-20")).toBe(0);
    expect(completedMonths("2027-03-20", "2027-03-19")).toBe(0);
    expect(completedMonths("2027-03-20", "2026-01-01")).toBe(0);
  });
});

describe("commonYearEndOn", () => {
  it("returns the year-end of the same year when it is still ahead", () => {
    expect(commonYearEndOn("2027-10-20", "12-31")).toBe("2027-12-31");
    expect(commonYearEndOn("2027-12-31", "12-31")).toBe("2027-12-31");
  });

  it("rolls to the next year when this year's year-end has passed", () => {
    expect(commonYearEndOn("2028-01-01", "12-31")).toBe("2028-12-31");
    expect(commonYearEndOn("2027-10-20", "03-31")).toBe("2028-03-31");
  });

  it("treats 02-28 as the last day of February", () => {
    expect(commonYearEndOn("2028-02-10", "02-28")).toBe("2028-02-29");
    expect(commonYearEndOn("2027-02-10", "02-28")).toBe("2027-02-28");
    expect(commonYearEndOn("2028-03-01", "02-28")).toBe("2029-02-28");
  });

  it("clamps a day past the end of a short month", () => {
    expect(commonYearEndOn("2027-04-01", "04-31")).toBe("2027-04-30");
  });
});
