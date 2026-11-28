import { describe, expect, it } from "vitest";
import { DEFAULT_RULE_VALUES } from "../constants/attendance-rule-constants";
import { buildExamples, clockText, tryOwn } from "../rules/rule-examples";
import { clockOn } from "../rules/day-status";

const RULES = { ...DEFAULT_RULE_VALUES };
const byKey = (examples, key) => examples.find((e) => e.key === key);

describe("clockText", () => {
  it("writes an instant as India clock time", () => {
    expect(clockText(clockOn("2027-03-03", "09:10"))).toBe("09:10");
    expect(clockText(clockOn("2027-03-03", "00:05"))).toBe("00:05");
    expect(clockText(clockOn("2027-03-03", "23:59"))).toBe("23:59");
  });
});

describe("buildExamples with the policy's default rules", () => {
  const examples = buildExamples(RULES);

  it("gives the eight examples, in order, with the statuses the policy implies", () => {
    expect(examples.map((e) => [e.key, e.result.status])).toEqual([
      ["within-grace", "PRESENT_LATE_GRACE"],
      ["over-day-limit", "LATE_NO_REASON"],
      ["over-month-limit", "LATE_NO_REASON"],
      ["early-going", "EARLY_GOING"],
      ["double-tap", "PRESENT"],
      ["missed-punch", "MISSED_PUNCH"],
      ["absent", "ABSENT"],
      ["week-off", "WEEK_OFF"],
    ]);
  });

  it("writes the sentences of the design, with the real numbers", () => {
    expect(byKey(examples, "within-grace")).toMatchObject({ inText: "09:10", outText: "17:05", graceBefore: 60, text: "Present. Late 10 min, within grace (grace used 70 of 90 this month)." });
    expect(byKey(examples, "over-day-limit").text).toBe("Late without valid reason: 35 min is over the 30-minute daily limit. Half-day deduction.");
    expect(byKey(examples, "over-month-limit").text).toBe("Late without valid reason: 20 min would take the month's grace to 91 of 90. Half-day deduction.");
    expect(byKey(examples, "early-going").text).toBe("Early going 20 min. Half-day deduction.");
    expect(byKey(examples, "missed-punch").text).toBe("Missed punch: only one punch was recorded. Unauthorised absence unless regularised within 2 days.");
    expect(byKey(examples, "absent").text).toBe("Absent: a duty day with no punch.");
    expect(byKey(examples, "week-off")).toMatchObject({ shiftText: "Week off", text: "Week off." });
  });

  it("the double tap shows both taps, which one cluster joins, and the day is present", () => {
    const tap = byKey(examples, "double-tap");
    expect(tap.inText).toBe("08:58, 09:01");
    expect(tap.outText).toBe("17:02");
    expect(tap.result).toMatchObject({ status: "PRESENT", clusterCount: 2, punchCount: 3 });
  });

  it("every example has a title and a shift text", () => {
    for (const e of examples) {
      expect(e.title.length).toBeGreaterThan(3);
      expect(e.shiftText.length).toBeGreaterThan(3);
    }
  });
});

describe("buildExamples follows the rules on the form", () => {
  it("a daily limit of 45 moves the 'over the daily limit' example to 50 minutes", () => {
    const e = byKey(buildExamples({ ...RULES, lateGraceDayMinutes: 45 }), "over-day-limit");
    expect(e.text).toBe("Late without valid reason: 50 min is over the 45-minute daily limit. Half-day deduction.");
    expect(e.inText).toBe("09:50");
  });

  it("a monthly limit of 120 changes the month example's numbers", () => {
    expect(byKey(buildExamples({ ...RULES, lateGraceMonthMinutes: 120 }), "over-month-limit").text).toContain("121 of 120");
  });

  it("an early tolerance of 10 moves the early example to 30 minutes", () => {
    expect(byKey(buildExamples({ ...RULES, earlyToleranceMinutes: 10 }), "early-going").text).toBe("Early going 30 min. Half-day deduction.");
  });

  it("penalties of NONE leave every 'deduction' sentence out", () => {
    const text = buildExamples({ ...RULES, latePenalty: "NONE", earlyPenalty: "NONE" }).map((e) => e.text).join(" ");
    expect(text).not.toMatch(/deduction/i);
    expect(text).toContain("Late without valid reason");
  });

  it("a missed punch that is only flagged does not say unauthorised absence", () => {
    expect(byKey(buildExamples({ ...RULES, missedPunchTreatment: "FLAG_ONLY" }), "missed-punch").text).toBe("Missed punch: only one punch was recorded.");
  });

  it("a double-tap gap of 0 keeps the taps as separate punches, and still renders", () => {
    const tap = byKey(buildExamples({ ...RULES, doubleTapMinutes: 0 }), "double-tap");
    expect(tap.result.clusterCount).toBe(3);
    expect(tap.text.length).toBeGreaterThan(0);
  });

  it("a daily grace of 0 leaves out the examples that need some grace, and keeps the rest", () => {
    const keys = buildExamples({ ...RULES, lateGraceDayMinutes: 0, lateGraceMonthMinutes: 0 }).map((e) => e.key);
    expect(keys).not.toContain("within-grace");
    expect(keys).not.toContain("over-month-limit");
    expect(keys).toEqual(["over-day-limit", "early-going", "double-tap", "missed-punch", "absent", "week-off"]);
  });

  it.each([
    ["grace 0 / 0", { lateGraceDayMinutes: 0, lateGraceMonthMinutes: 0 }],
    ["day equal to month", { lateGraceDayMinutes: 90, lateGraceMonthMinutes: 90 }],
    ["the largest numbers", { lateGraceDayMinutes: 240, lateGraceMonthMinutes: 2400, earlyToleranceMinutes: 240, doubleTapMinutes: 30, windowBeforeMinutes: 720, windowAfterMinutes: 720 }],
    ["gap 1", { doubleTapMinutes: 1 }],
    ["blank-like numbers (NaN)", { lateGraceDayMinutes: Number.NaN, lateGraceMonthMinutes: Number.NaN, earlyToleranceMinutes: Number.NaN }],
  ])("never throws for %s, and every example has a sentence", (_label, patch) => {
    const examples = buildExamples({ ...RULES, ...patch });
    expect(examples.length).toBeGreaterThanOrEqual(5);
    for (const e of examples) expect(e.text.length).toBeGreaterThan(0);
  });
});

describe("tryOwn", () => {
  const base = { startTime: "09:00", endTime: "17:00", inTime: "09:10", outTime: "17:05", graceUsedBefore: 60 };

  it("runs the engine for the values typed", () => {
    const r = tryOwn(base, RULES);
    expect(r.result.status).toBe("PRESENT_LATE_GRACE");
    expect(r.text).toBe("Present. Late 10 min, within grace (grace used 70 of 90 this month).");
  });

  it("a blank out time is a missed punch, a blank in and out is absent", () => {
    expect(tryOwn({ ...base, outTime: "" }, RULES).result.status).toBe("MISSED_PUNCH");
    expect(tryOwn({ ...base, inTime: "", outTime: "" }, RULES).result.status).toBe("ABSENT");
  });

  it("explains an invalid time, a shift with the same start and end, and a bad grace number", () => {
    expect(tryOwn({ ...base, inTime: "25:00" }, RULES).error).toMatch(/in time/);
    expect(tryOwn({ ...base, outTime: "9.5" }, RULES).error).toMatch(/out time/);
    expect(tryOwn({ ...base, startTime: "" }, RULES).error).toMatch(/shift start and end/);
    expect(tryOwn({ ...base, endTime: "09:00" }, RULES).error).toMatch(/same/);
    expect(tryOwn({ ...base, graceUsedBefore: -1 }, RULES).error).toMatch(/whole minutes/);
    expect(tryOwn({ ...base, graceUsedBefore: 1.5 }, RULES).error).toMatch(/whole minutes/);
  });

  it("an out time before the in time on a day shift is an error", () => {
    expect(tryOwn({ ...base, inTime: "17:00", outTime: "09:00" }, RULES).error).toBe("The out time is before the in time.");
  });

  it("a night shift 18:00-08:00: in 18:05 and out 07:55 (the next morning) is an early going of 5 minutes", () => {
    const r = tryOwn({ startTime: "18:00", endTime: "08:00", inTime: "18:05", outTime: "07:55", graceUsedBefore: 0 }, RULES);
    expect(r.result).toMatchObject({ status: "EARLY_GOING", earlyMinutes: 5 });
  });

  it("a night shift read after midnight: an in time of 02:00 belongs to the next morning, so it is the only punch of that night: a missed punch", () => {
    const r = tryOwn({ startTime: "18:00", endTime: "08:00", inTime: "02:00", outTime: "", graceUsedBefore: 0 }, RULES);
    expect(r.result.status).toBe("MISSED_PUNCH");
  });
});
