import { describe, expect, it } from "vitest";
import { calculateQuantity, describeQuantity, dosesPerDay, durationDays, joinSteps, splitSteps, unitsPerDose } from "../rules/prescription-quantity";

describe("dosesPerDay", () => {
  it("reads the 1-0-1 pattern, codes and words", () => {
    expect(dosesPerDay("1-0-1 (twice a day)")).toBe(2);
    expect(dosesPerDay("1-1-1")).toBe(3);
    expect(dosesPerDay("1-1-1-1")).toBe(4);
    expect(dosesPerDay("TDS")).toBe(3);
    expect(dosesPerDay("Once a day")).toBe(1);
    expect(dosesPerDay("At bedtime")).toBe(1);
  });
  it("gives null for SOS, STAT and blanks", () => {
    expect(dosesPerDay("SOS (only if needed)")).toBeNull();
    expect(dosesPerDay("Immediately (once)")).toBe(1);
    expect(dosesPerDay("")).toBeNull();
  });
});

describe("fractions and the master", () => {
  it("reads halves in the 1/2-1/2-1/2 pattern", () => {
    expect(dosesPerDay("1/2-1/2-1/2")).toBe(1.5);
    expect(dosesPerDay("1-0-1/2")).toBe(1.5);
    expect(dosesPerDay("1/2-0-1/2")).toBe(1);
  });
  it("takes units a day from the master first", () => {
    const master = (name) => ({ "After food if needed": 1, "1/2-1/2-1/2": 1.5 })[name] ?? null;
    expect(calculateQuantity({ frequency: "After food if needed", duration: "5 days", dose: "" }, master)).toBe(5);
    expect(calculateQuantity({ frequency: "1/2-1/2-1/2", duration: "5 days", dose: "" }, master)).toBe(8); // 7.5 rounded up
    expect(calculateQuantity({ frequency: "After food if needed", duration: "5 days", dose: "" })).toBeNull();
  });
});

describe("describeQuantity", () => {
  it("shows the sum", () => {
    expect(describeQuantity({ frequency: "1-0-1", duration: "5 days", dose: "" })).toBe("2 per day × 5 days = 10");
  });
  it("shows a stepped sum and the rounding", () => {
    expect(describeQuantity({ frequency: "1-0-1 → 1-0-0", duration: "3 days → 5 days", dose: "" })).toBe("(2 per day × 3 days) + (1 per day × 5 days) = 11");
    expect(describeQuantity({ frequency: "1/2-1/2-1/2", duration: "5 days", dose: "" })).toBe("1.5 per day × 5 days = 7.5 → 8 (rounded up)");
  });
  it("is null when it cannot be worked out", () => {
    expect(describeQuantity({ frequency: "SOS", duration: "5 days", dose: "" })).toBeNull();
  });
});

describe("durationDays", () => {
  it("reads days, weeks, months and a bare number", () => {
    expect(durationDays("5 days")).toBe(5);
    expect(durationDays("2 weeks")).toBe(14);
    expect(durationDays("1 month")).toBe(30);
    expect(durationDays("7")).toBe(7);
  });
  it("gives null for text it cannot read", () => {
    expect(durationDays("till better")).toBeNull();
    expect(durationDays("0 days")).toBeNull();
  });
});

describe("calculateQuantity", () => {
  it("multiplies doses a day by days", () => {
    expect(calculateQuantity({ frequency: "1-0-1 (twice a day)", duration: "5 days", dose: "500 mg" })).toBe(10);
    expect(calculateQuantity({ frequency: "TDS", duration: "1 week", dose: "" })).toBe(21);
  });
  it("counts tablets per dose", () => {
    expect(unitsPerDose("2 tablets")).toBe(2);
    expect(calculateQuantity({ frequency: "BD", duration: "5 days", dose: "2 tablets" })).toBe(20);
  });
  it("halves the days for alternate days and rounds up", () => {
    expect(calculateQuantity({ frequency: "Alternate days", duration: "5 days", dose: "" })).toBe(3);
  });
  it("is null when the frequency or duration cannot be read", () => {
    expect(calculateQuantity({ frequency: "SOS (only if needed)", duration: "5 days", dose: "" })).toBeNull();
    expect(calculateQuantity({ frequency: "BD", duration: "", dose: "" })).toBeNull();
  });
});

describe("stepped lines", () => {
  it("adds up the steps: 1-0-1 for 3 days then 1-0-0 for 5 days = 6 + 5", () => {
    expect(calculateQuantity({ frequency: "1-0-1 → 1-0-0", duration: "3 days → 5 days", dose: "" })).toBe(11);
  });
  it("is null when one step cannot be read", () => {
    expect(calculateQuantity({ frequency: "1-0-1 → SOS", duration: "3 days → 5 days", dose: "" })).toBeNull();
  });
  it("joins and splits the steps", () => {
    expect(joinSteps(["1-0-1", "1-0-0"])).toBe("1-0-1 → 1-0-0");
    expect(splitSteps("1-0-1 → 1-0-0", "3 days → 5 days")).toEqual([
      { frequency: "1-0-1", duration: "3 days" },
      { frequency: "1-0-0", duration: "5 days" },
    ]);
    expect(splitSteps("BD", "5 days")).toEqual([{ frequency: "BD", duration: "5 days" }]);
  });
});
