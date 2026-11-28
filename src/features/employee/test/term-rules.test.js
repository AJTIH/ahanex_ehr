import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  campusToday,
  canAddPostRetirementTerm,
  canExtendProbation,
  closeReasonFor,
  dayBefore,
  daysBetween,
  isInRenewalWindow,
  needsProbation,
  nextStageOptions,
  postRetirementMonthsUsed,
  probationSchedule,
  renewalDaysLeft,
  sameEmploymentAfterTraining,
  termEnd,
} from "@/features/employee/rules/termRules";

describe("date maths", () => {
  it("adds months and clamps to the last day of the month (month ends and leap years)", () => {
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonths("2027-08-31", 6)).toBe("2028-02-29");
    expect(addMonths("2028-02-29", 12)).toBe("2029-02-28");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
    expect(addMonths("2026-03-15", -3)).toBe("2025-12-15");
  });

  it("ends a term the day before the same date one term later", () => {
    expect(termEnd("2026-06-01", 12)).toBe("2027-05-31");
    expect(termEnd("2026-01-31", 6)).toBe("2026-07-30");
    expect(termEnd("2028-02-29", 12)).toBe("2029-02-27");
    expect(termEnd("2026-06-01", null)).toBeNull();
    expect(termEnd("2026-06-01", undefined)).toBeNull();
  });

  it("counts calendar days, whatever the time zone", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(dayBefore("2026-03-01")).toBe("2026-02-28");
    expect(dayBefore("2028-03-01")).toBe("2028-02-29");
    expect(daysBetween("2026-05-31", "2026-06-30")).toBe(30);
    expect(daysBetween("2026-06-30", "2026-05-31")).toBe(-30);
    expect(daysBetween("2026-10-24", "2026-10-25")).toBe(1); // the day the clocks change elsewhere is still one day
  });

  it("reads today at the campus (Asia/Kolkata, UTC+5:30)", () => {
    expect(campusToday(new Date("2026-06-01T20:00:00Z"))).toBe("2026-06-02");
    expect(campusToday(new Date("2026-06-01T18:29:00Z"))).toBe("2026-06-01");
  });
});

describe("what can follow a term", () => {
  it("offers renew and convert only where the policy allows", () => {
    expect(nextStageOptions("CONTRACT")).toEqual({ renew: "CONTRACT", convert: "PERMANENT", close: true });
    expect(nextStageOptions("POST_RETIREMENT")).toEqual({ renew: "POST_RETIREMENT", convert: null, close: true });
    for (const stage of ["NATS", "TRAINEE", "PERMANENT", "UNKNOWN"]) expect(nextStageOptions(stage)).toEqual({ renew: null, convert: null, close: false });
  });

  it("names why the old term closed", () => {
    expect(closeReasonFor("CONTRACT", "CONTRACT")).toBe("RENEWED");
    expect(closeReasonFor("CONTRACT", "PERMANENT")).toBe("CONVERTED");
  });
});

describe("post-retirement contracts", () => {
  it("sums only the terms it is given", () => {
    expect(postRetirementMonthsUsed([])).toBe(0);
    expect(postRetirementMonthsUsed([{ termMonths: 6 }, { termMonths: 6 }, { termMonths: 6 }])).toBe(18);
  });

  it("allows the 6th six-month term (36 months) and refuses the 7th with the consultancy message", () => {
    expect(canAddPostRetirementTerm(30, 6, 36)).toEqual({ ok: true });
    const seventh = canAddPostRetirementTerm(36, 6, 36);
    expect(seventh.ok).toBe(false);
    expect(seventh.reason).toContain("consultancy");
    expect(canAddPostRetirementTerm(0, 6, null)).toEqual({ ok: true });
  });
});

describe("sameEmploymentAfterTraining", () => {
  const base = { lastEndedOn: "2026-05-31", lastEndReason: "COMPLETED", lastStage: "TRAINEE", maxGapDays: 30 };

  it("keeps the Emp ID at a gap of 0, 1 and exactly 30 days, but not at 31", () => {
    for (const newStart of ["2026-05-31", "2026-06-01", "2026-06-30"]) expect(sameEmploymentAfterTraining({ ...base, newStart }), newStart).toBe(true);
    expect(sameEmploymentAfterTraining({ ...base, newStart: "2026-07-01" })).toBe(false);
  });

  it("follows the setting: a gap of 15 days makes 16 a new Emp ID", () => {
    expect(sameEmploymentAfterTraining({ ...base, newStart: "2026-06-15", maxGapDays: 15 })).toBe(true);
    expect(sameEmploymentAfterTraining({ ...base, newStart: "2026-06-16", maxGapDays: 15 })).toBe(false);
  });

  it("is always a new Emp ID unless a trainee or NATS apprentice finished normally", () => {
    expect(sameEmploymentAfterTraining({ ...base, newStart: "2026-06-05", lastEndReason: "RESIGNED" })).toBe(false);
    expect(sameEmploymentAfterTraining({ ...base, newStart: "2026-06-05", lastStage: "CONTRACT" })).toBe(false);
    expect(sameEmploymentAfterTraining({ ...base, newStart: "2026-06-05", lastStage: "NATS" })).toBe(true);
    expect(sameEmploymentAfterTraining({ ...base, newStart: "2026-06-05", lastEndedOn: null })).toBe(false);
  });

  it("treats a start before the earlier employment ended as a data error", () => {
    expect(() => sameEmploymentAfterTraining({ ...base, newStart: "2026-05-30" })).toThrow(RangeError);
  });
});

describe("needsProbation", () => {
  const withProbation = { hasProbation: true };
  it("is for new joiners, including a trainee or NATS apprentice engaged as Contract", () => {
    expect(needsProbation({ category: withProbation, previousStage: null })).toBe(true);
    expect(needsProbation({ category: withProbation, previousStage: undefined })).toBe(true);
    expect(needsProbation({ category: withProbation, previousStage: "TRAINEE" })).toBe(true);
    expect(needsProbation({ category: withProbation, previousStage: "NATS" })).toBe(true);
  });

  it("is not for someone moving on from a contract or post-retirement term, or in a category without probation", () => {
    expect(needsProbation({ category: withProbation, previousStage: "CONTRACT" })).toBe(false);
    expect(needsProbation({ category: withProbation, previousStage: "POST_RETIREMENT" })).toBe(false);
    expect(needsProbation({ category: { hasProbation: false }, previousStage: null })).toBe(false);
  });
});

describe("probation", () => {
  it("runs 180 days from the start day, with reviews on days 85-95 and 145-155", () => {
    expect(probationSchedule("2026-06-01", 180)).toEqual({
      endsOn: "2026-11-27",
      midReviewFrom: "2026-08-24",
      midReviewTo: "2026-09-03",
      finalReviewFrom: "2026-10-23",
      finalReviewTo: "2026-11-02",
    });
  });

  const base = { baseDays: 180, maxExtension: 60, maxTotal: 240 };
  it("accepts an extension of 60 days and refuses 61", () => {
    expect(canExtendProbation({ ...base, extensionDays: 0, addDays: 60 })).toEqual({ ok: true });
    expect(canExtendProbation({ ...base, extensionDays: 0, addDays: 61 }).ok).toBe(false);
  });

  it("counts earlier extensions: 30 + 30 is fine, 30 + 31 is not", () => {
    expect(canExtendProbation({ ...base, extensionDays: 30, addDays: 30 })).toEqual({ ok: true });
    const refused = canExtendProbation({ ...base, extensionDays: 30, addDays: 31 });
    expect(refused.ok).toBe(false);
    expect(refused.reason).toContain("60");
  });

  it("never lets the whole probation pass the total, even when the extension limit allows it", () => {
    const refused = canExtendProbation({ baseDays: 200, maxExtension: 60, maxTotal: 240, extensionDays: 0, addDays: 41 });
    expect(refused.ok).toBe(false);
    expect(refused.reason).toContain("240");
  });

  it("refuses zero, negative and fractional extensions", () => {
    for (const add of [0, -1, 1.5, NaN]) expect(canExtendProbation({ ...base, extensionDays: 0, addDays: add }).ok, String(add)).toBe(false);
  });
});

describe("the renewal window", () => {
  it("opens 60 days before the last day and stays open when overdue", () => {
    expect(renewalDaysLeft("2026-12-01", "2026-10-02")).toBe(60);
    expect(isInRenewalWindow("2026-12-01", "2026-10-02", 60)).toBe(true);
    expect(isInRenewalWindow("2026-12-01", "2026-10-01", 60)).toBe(false);
    expect(isInRenewalWindow("2026-12-01", "2026-12-01", 60)).toBe(true);
    expect(isInRenewalWindow("2026-12-01", "2027-01-15", 60)).toBe(true);
    expect(renewalDaysLeft("2026-12-01", "2027-01-15")).toBeLessThan(0);
  });

  it("never lists a term that has no end", () => {
    expect(isInRenewalWindow(null, "2026-10-02", 60)).toBe(false);
  });
});
