import { describe, expect, it } from "vitest";
import { abnormalVitals, ageBand, allergyBrief, allergySummary, bmi, eddFromLmp, gestationalAge, pregnancyEligible, vitalFlag, vitalRange } from "../rules/assessment-rules.js";

describe("bmi", () => {
  it("is weight / height squared, one decimal", () => {
    expect(bmi("62", "165")).toBe(22.8);
  });
  it("is null until both are entered", () => {
    expect(bmi("", "165")).toBeNull();
    expect(bmi("62", "")).toBeNull();
    expect(bmi("0", "165")).toBeNull();
  });
});

describe("vitalFlag", () => {
  it("flags values outside the adult range", () => {
    expect(vitalFlag("temperatureC", "39", "adult")).toBe("HIGH");
    expect(vitalFlag("spo2", "90", "adult")).toBe("LOW");
    expect(vitalFlag("pulse", "82", "adult")).toBeNull();
  });
  it("uses the child band where it differs", () => {
    expect(vitalFlag("pulse", "110", "adult")).toBe("HIGH");
    expect(vitalFlag("pulse", "110", "child")).toBeNull();
  });
  it("does not flag a blank value or a BMI of a child", () => {
    expect(vitalFlag("pulse", "", "adult")).toBeNull();
    expect(vitalFlag("bmi", 30, "child")).toBeNull();
  });
});

describe("abnormalVitals", () => {
  it("lists every abnormal observation including BMI", () => {
    const list = abnormalVitals({ temperatureC: "39.2", pulse: "82", spo2: "98", weightKg: "95", heightCm: "165" }, "adult");
    expect(list).toEqual([{ key: "temperatureC", flag: "HIGH" }, { key: "bmi", flag: "HIGH" }]);
  });
});

describe("ageBand", () => {
  it("treats under 12 as a child and an unknown age as an adult", () => {
    expect(ageBand(5)).toBe("child");
    expect(ageBand(12)).toBe("adult");
    expect(ageBand(null)).toBe("adult");
  });
});

describe("allergySummary", () => {
  it("never reads UNKNOWN as no known allergies", () => {
    expect(allergySummary({ allergyDrug: "UNKNOWN", allergyFood: "UNKNOWN", allergyOther: "UNKNOWN" })).toBe("NOT_VERIFIED");
    expect(allergySummary({ allergyDrug: "NO", allergyFood: "NO", allergyOther: "UNKNOWN" })).toBe("NOT_VERIFIED");
  });
  it("is NONE only when all three are NO, and PRESENT when any is YES", () => {
    expect(allergySummary({ allergyDrug: "NO", allergyFood: "NO", allergyOther: "NO" })).toBe("NONE");
    expect(allergySummary({ allergyDrug: "YES", allergyFood: "UNKNOWN", allergyOther: "NO" })).toBe("PRESENT");
  });
});

describe("vitalRange", () => {
  it("gives the normal range of the band, falling back to the adult one", () => {
    expect(vitalRange("pulse", "adult")).toEqual({ low: 60, high: 100 });
    expect(vitalRange("pulse", "child")).toEqual({ low: 70, high: 120 });
    expect(vitalRange("temperatureC", "child")).toEqual({ low: 35.5, high: 37.5 });
    expect(vitalRange("unknown")).toBeNull();
  });
});

describe("allergyBrief", () => {
  it("lists the allergens of every YES answer with the reaction and severity", () => {
    const b = allergyBrief({ allergyDrug: "YES", allergyDrugDetails: "Penicillin", allergyFood: "NO", allergyOther: "UNKNOWN", allergyReaction: "Rash", allergySeverity: "SEVERE" });
    expect(b).toEqual({ state: "PRESENT", lines: ["Medicine: Penicillin"], reaction: "Rash · severe severity" });
  });
  it("is NOT_VERIFIED for an empty assessment", () => {
    expect(allergyBrief({}).state).toBe("NOT_VERIFIED");
  });
});

describe("pregnancy rules", () => {
  it("calculates the EDD as LMP + 280 days", () => {
    expect(eddFromLmp("2026-01-01")).toBe("2026-10-08");
    expect(eddFromLmp("")).toBeNull();
  });
  it("calculates the gestational age in weeks and days", () => {
    expect(gestationalAge("2026-10-01", "2026-12-01")).toEqual({ weeks: 8, days: 5 });
    expect(gestationalAge("2026-12-02", "2026-12-01")).toBeNull();
    expect(gestationalAge("2025-01-01", "2026-12-01")).toBeNull();
  });
  it("shows the section for female patients only", () => {
    expect(pregnancyEligible({ gender: "FEMALE" })).toBe(true);
    expect(pregnancyEligible({ gender: "MALE" })).toBe(false);
    expect(pregnancyEligible({ gender: "OTHER" })).toBe(false);
    expect(pregnancyEligible({ gender: null })).toBe(false);
  });
});
