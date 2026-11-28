import { describe, expect, it } from "vitest";
import { DEFAULT_RULE_VALUES } from "../constants/attendance-rule-constants";
import { clockOn, deriveDay } from "../rules/day-status";
import { explainDay } from "../rules/day-explain";

const DATE = "2027-03-03";
const LATER = clockOn("2027-03-06", "00:00");
const RULES = { ...DEFAULT_RULE_VALUES };
const at = (time) => clockOn(DATE, time);
// These sentences are about the day's own result; the time to regularise (UA) has its own tests below, so it is switched off here.
const explain = ({ punches = [], plan = { kind: "WORK", startTime: "09:00", endTime: "17:00" }, rules = RULES, graceUsedBefore = 0, nowMs = LATER }) =>
  explainDay(deriveDay({ date: DATE, plan, punches, rules, graceUsedBefore, nowMs, markUnauthorised: false }), rules, { graceUsedBefore });

describe("explainDay", () => {
  it("present, and present with a late within grace (with the month's grace used so far)", () => {
    expect(explain({ punches: [at("09:00"), at("17:00")] })).toBe("Present.");
    expect(explain({ punches: [at("09:10"), at("17:05")], graceUsedBefore: 60 })).toBe("Present. Late 10 min, within grace (grace used 70 of 90 this month).");
  });

  it("late without valid reason because of the daily limit, because of the month, and because of both", () => {
    expect(explain({ punches: [at("09:35"), at("17:00")] })).toBe("Late without valid reason: 35 min is over the 30-minute daily limit. Half-day deduction.");
    expect(explain({ punches: [at("09:20"), at("17:00")], graceUsedBefore: 85 })).toBe("Late without valid reason: 20 min would take the month's grace to 105 of 90. Half-day deduction.");
    expect(explain({ punches: [at("09:40"), at("17:00")], graceUsedBefore: 80 })).toBe("Late without valid reason: 40 min is over the 30-minute daily limit and would take the month's grace to 120 of 90. Half-day deduction.");
  });

  it("an early going, with the deduction", () => {
    expect(explain({ punches: [at("09:00"), at("16:40")] })).toBe("Early going 20 min. Half-day deduction.");
  });

  it("late and early together: both clauses and two half-day deductions", () => {
    expect(explain({ punches: [at("09:35"), at("16:30")] })).toBe("Late without valid reason: 35 min is over the 30-minute daily limit. Early going 30 min. Two half-day deductions.");
  });

  it("a late within grace and an early going: the grace clause, the early clause, one deduction", () => {
    expect(explain({ punches: [at("09:10"), at("16:30")] })).toBe("Late 10 min, within grace (grace used 10 of 90 this month). Early going 30 min. Half-day deduction.");
  });

  it("a penalty of NONE leaves the deduction sentence out", () => {
    const rules = { ...RULES, latePenalty: "NONE", earlyPenalty: "NONE" };
    expect(explain({ punches: [at("09:35"), at("16:30")], rules })).toBe("Late without valid reason: 35 min is over the 30-minute daily limit. Early going 30 min.");
  });

  it("a missed punch: unauthorised absence unless regularised, with the days from the rule; or only flagged", () => {
    expect(explain({ punches: [at("09:00")] })).toBe("Missed punch: only one punch was recorded. Unauthorised absence unless regularised within 2 days.");
    expect(explain({ punches: [at("09:00")], rules: { ...RULES, regularizeWithinDays: 1 } })).toContain("within 1 day.");
    expect(explain({ punches: [at("09:00")], rules: { ...RULES, missedPunchTreatment: "FLAG_ONLY" } })).toBe("Missed punch: only one punch was recorded.");
  });

  it("absent, the off days, the holiday, no duty plan, upcoming and in progress", () => {
    expect(explain({})).toBe("Absent: a duty day with no punch.");
    expect(explain({ plan: { kind: "WEEKLY_OFF" } })).toBe("Week off.");
    expect(explain({ plan: { kind: "OTHER_OFF" } })).toBe("Day off.");
    expect(explain({ plan: { kind: "HOLIDAY" } })).toBe("Holiday.");
    expect(explain({ plan: { kind: "WEEKLY_OFF" }, punches: [at("10:00")] })).toBe("Punches on an off day.");
    expect(explain({ plan: { kind: "NONE" } })).toBe("Not rostered: no published duty plan for this day.");
    expect(explain({ nowMs: at("08:00") })).toBe("Upcoming.");
    expect(explain({ punches: [at("09:05")], nowMs: at("11:00") })).toBe("In progress: the shift is not over yet.");
  });

  it("copes with a rule that has no regularise days (an engine rules object)", () => {
    const { regularizeWithinDays, ...engineRules } = RULES;
    expect(regularizeWithinDays).toBe(2);
    expect(explain({ punches: [at("09:00")], rules: engineRules })).toContain("within 2 days");
  });
});

describe("explainDay: leave and unauthorised absence", () => {
  const leave = { tenths: 10, name: "Casual leave", code: "CL", halfCode: "HCL", halfNoPunchCode: "HDCL" };
  const run = (extra) => explainDay(deriveDay({ date: DATE, plan: { kind: "WORK", startTime: "09:00", endTime: "17:00" }, punches: [], rules: RULES, nowMs: LATER, ...extra }), RULES);

  it("says what kind of leave the day is", () => {
    expect(run({ leave })).toBe("On Casual leave.");
    expect(run({ leave: { ...leave, tenths: 5 }, punches: [at("10:00"), at("17:00")] })).toBe("Half day of Casual leave; the other half was worked.");
    expect(run({ leave: { ...leave, tenths: 5 } })).toBe("Half day of Casual leave and no punch for the other half.");
  });

  it("explains an unauthorised absence, an absence waiting for a leave decision, and an unauthorised missed punch", () => {
    expect(run({})).toBe("Unauthorised absence: no punch, no leave and nothing regularised in the time allowed.");
    expect(run({ waitingLeave: true })).toBe("Absent so far: a leave application for this day is waiting for approval.");
    expect(run({ punches: [at("09:00")] })).toBe("Missed punch: unauthorised absence, not regularised within 2 days.");
  });

  it("an absence that can still be put right keeps the old sentence", () => {
    expect(run({ nowMs: clockOn("2027-03-04", "12:00") })).toBe("Absent: a duty day with no punch.");
  });
});
