import { describe, expect, it } from "vitest";
import { DEFAULT_RULE_VALUES } from "../constants/attendance-rule-constants";
import { clockOn, deriveDay, deriveMonth } from "../rules/day-status";

// The two requests of release AR1 as inputs of the day engine: a missed-punch regularisation (approved = MPP, waiting = a note and never UA) and a one-hour
// permission (approved: leaving in the last hour is not early going). A day with no request reads exactly as before (the other test files).
const DATE = "2027-03-03";
const LATER = clockOn("2027-03-06", "00:00"); // "now" is three days after: every day below is over
const RULES = { ...DEFAULT_RULE_VALUES };
const DAY_SHIFT = { kind: "WORK", startTime: "09:00", endTime: "17:00" };
const NIGHT_SHIFT = { kind: "WORK", startTime: "18:00", endTime: "08:00", crossesMidnight: true };
const at = (time, date = DATE) => clockOn(date, time);
const day = (over = {}) => deriveDay({ date: DATE, plan: DAY_SHIFT, punches: [], rules: RULES, graceUsedBefore: 0, nowMs: LATER, ...over });

describe("a missed-punch regularisation", () => {
  const APPROVED = { status: "APPROVED", missing: "OUT", claimedIn: null, claimedOut: "17:00" };
  const PENDING = { ...APPROVED, status: "PENDING" };

  it("an approved one makes a missed-punch day REGULARISED: present, no deduction, never unauthorised", () => {
    const result = day({ punches: [at("09:00")], regularisation: APPROVED });
    expect(result).toMatchObject({ status: "REGULARISED", deductionDays: 0, lateMinutes: 0, earlyMinutes: 0, unauthorised: false, waitingRegularisation: false, regularisation: APPROVED });
  });

  it("an approved one makes an absent day (both punches forgotten) REGULARISED too", () => {
    expect(day({ regularisation: { ...APPROVED, missing: "BOTH", claimedIn: "09:00" } })).toMatchObject({ status: "REGULARISED", unauthorised: false });
  });

  it("it clears a late arrival that was only on the single punch (no late deduction on a regularised day)", () => {
    expect(day({ punches: [at("10:10")], regularisation: APPROVED })).toMatchObject({ status: "REGULARISED", lateMinutes: 0, graceUsed: 0, deductionDays: 0 });
  });

  it("a waiting one keeps the day as it reads, says so, and stops it being unauthorised", () => {
    const missed = day({ punches: [at("09:00")], regularisation: PENDING });
    expect(missed).toMatchObject({ status: "MISSED_PUNCH", waitingRegularisation: true, unauthorised: false, regularisation: PENDING });
    expect(day({ regularisation: PENDING })).toMatchObject({ status: "ABSENT", waitingRegularisation: true, unauthorised: false });
  });

  it("without a request the same old day is unauthorised, so the request really is what changes it", () => {
    expect(day({ punches: [at("09:00")] })).toMatchObject({ status: "MISSED_PUNCH", unauthorised: true, waitingRegularisation: false, regularisation: null });
  });

  it("is ignored on a day that reads present, in progress or upcoming", () => {
    expect(day({ punches: [at("09:00"), at("17:00")], regularisation: APPROVED })).toMatchObject({ status: "PRESENT", regularisation: null });
    expect(day({ punches: [at("09:00")], regularisation: APPROVED, nowMs: at("12:00") }).status).toBe("IN_PROGRESS");
    expect(day({ regularisation: APPROVED, nowMs: clockOn("2027-03-02", "12:00") }).status).toBe("FUTURE");
  });

  it("a full day of approved leave wins over a regularisation, and half-day leave is not overridden", () => {
    expect(day({ leave: { tenths: 10, name: "Casual", code: "CL" }, regularisation: APPROVED }).status).toBe("ON_LEAVE");
    expect(day({ leave: { tenths: 5, name: "Casual", halfCode: "HCL", halfNoPunchCode: "HDCL" }, regularisation: APPROVED }).status).toBe("HALF_LEAVE_NO_PUNCH");
  });

  it("a missed punch that the rule only flags can still be regularised", () => {
    expect(day({ punches: [at("09:00")], regularisation: APPROVED, rules: { ...RULES, missedPunchTreatment: "FLAG_ONLY" } }).status).toBe("REGULARISED");
  });

  it("a waiting leave application and a waiting regularisation each stop UA", () => {
    expect(day({ waitingLeave: true }).unauthorised).toBe(false);
    expect(day({ regularisation: PENDING }).unauthorised).toBe(false);
  });
});

describe("a one-hour permission", () => {
  const APPROVED = { status: "APPROVED", minutes: 60, permittedFrom: "16:00", permittedTo: "17:00" };

  it("leaving in the permitted hour is not early going: no deduction, and the permission is used", () => {
    const result = day({ punches: [at("09:00"), at("16:30")], permission: APPROVED });
    expect(result).toMatchObject({ status: "PRESENT", earlyGoing: false, earlyMinutes: 0, deductionDays: 0, permissionUsed: true });
  });

  it("the same departure without a permission is early going", () => {
    expect(day({ punches: [at("09:00"), at("16:30")] })).toMatchObject({ status: "EARLY_GOING", earlyMinutes: 30, deductionDays: 0.5, permissionUsed: false });
  });

  it("leaving exactly at the start of the permitted hour is allowed; one minute earlier is early going for that minute only", () => {
    expect(day({ punches: [at("09:00"), at("16:00")], permission: APPROVED })).toMatchObject({ earlyGoing: false, earlyMinutes: 0, permissionUsed: true });
    expect(day({ punches: [at("09:00"), at("15:59")], permission: APPROVED })).toMatchObject({ status: "EARLY_GOING", earlyGoing: true, earlyMinutes: 1, permissionUsed: true });
  });

  it("staying the whole shift does not use the permission", () => {
    expect(day({ punches: [at("09:00"), at("17:00")], permission: APPROVED })).toMatchObject({ status: "PRESENT", permissionUsed: false });
  });

  it("with no in punch the permission does nothing: an absent day stays absent, a missed punch stays a missed punch", () => {
    expect(day({ permission: APPROVED })).toMatchObject({ status: "ABSENT", permissionUsed: false });
    expect(day({ punches: [at("16:30")], permission: APPROVED })).toMatchObject({ status: "MISSED_PUNCH", permissionUsed: false });
  });

  it("a waiting permission changes nothing", () => {
    expect(day({ punches: [at("09:00"), at("16:30")], permission: { ...APPROVED, status: "PENDING" } })).toMatchObject({ status: "EARLY_GOING", permissionUsed: false });
  });

  it("a late arrival is still judged as before: only the going is excused", () => {
    expect(day({ punches: [at("09:45"), at("16:30")], permission: APPROVED })).toMatchObject({ status: "LATE_NO_REASON", earlyGoing: false, deductionDays: 0.5, permissionUsed: true });
  });

  it("a night shift: leaving in the last hour before 08:00 is excused", () => {
    const night = deriveDay({
      date: DATE,
      plan: NIGHT_SHIFT,
      punches: [at("18:00"), clockOn(DATE, "07:20", 1)],
      rules: RULES,
      graceUsedBefore: 0,
      nowMs: LATER,
      permission: { ...APPROVED, permittedFrom: "07:00", permittedTo: "08:00" },
    });
    expect(night).toMatchObject({ status: "PRESENT", earlyGoing: false, permissionUsed: true });
  });

  it("is carried to the result for the sentence, only when approved", () => {
    expect(day({ punches: [at("09:00"), at("16:30")], permission: APPROVED }).permission).toEqual(APPROVED);
    expect(day({ punches: [at("09:00"), at("16:30")], permission: { ...APPROVED, status: "PENDING" } }).permission).toBeNull();
  });
});

describe("deriveMonth with the two requests", () => {
  const days = [
    { date: "2027-03-03", plan: DAY_SHIFT, punches: [at("09:00")], regularisation: { status: "APPROVED", missing: "OUT", claimedOut: "17:00" } },
    { date: "2027-03-04", plan: DAY_SHIFT, punches: [at("09:00", "2027-03-04"), at("16:30", "2027-03-04")], permission: { status: "APPROVED", minutes: 60 } },
    { date: "2027-03-05", plan: DAY_SHIFT, punches: [at("09:00", "2027-03-05")], regularisation: { status: "PENDING", missing: "OUT", claimedOut: "17:00" } },
    { date: "2027-03-08", plan: DAY_SHIFT, punches: [] },
  ];

  it("counts a regularised day as present and in its own figure, a used permission in its own figure, and a waiting request in neither", () => {
    const { summary, days: results } = deriveMonth({ days, rules: RULES, nowMs: clockOn("2027-03-20", "12:00") });
    expect(results.map((d) => d.status)).toEqual(["REGULARISED", "PRESENT", "MISSED_PUNCH", "ABSENT"]);
    expect(summary).toMatchObject({ present: 2, regularised: 1, oneHour: 1, missedPunch: 1, absent: 1, unauthorised: 1, missedUnauthorised: 0, deductionDays: 0 });
  });
});
