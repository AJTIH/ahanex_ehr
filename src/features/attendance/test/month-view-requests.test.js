import { describe, expect, it } from "vitest";
import { DEFAULT_RULE_VALUES, statusCodeOf } from "@/features/attendance/constants/attendance-rule-constants";
import { clockOn, deriveDay } from "@/features/attendance/rules/day-status";
import { explainDay } from "@/features/attendance/rules/day-explain";
import { buildRows } from "@/features/attendance/rules/month-view";

// The sheet rows, codes and sentences for a missed-punch regularisation (MPP) and a one-hour permission (OHP).
const RULES = { ...DEFAULT_RULE_VALUES };
const NOW = clockOn("2027-03-20", "12:00");
const DAY = { kind: "WORK", code: "D1", name: "Day shift", startTime: "09:00", endTime: "17:00", crossesMidnight: false, inWindowStart: null, inWindowEnd: null, outWindowStart: null, outWindowEnd: null };
const p = (date, time) => ({ punchedAtMs: clockOn(date, time), deviceAlias: "Main gate", deviceArea: "Ground floor" });
const DAYS = ["2027-03-03", "2027-03-04", "2027-03-05", "2027-03-22"];
const build = (requests, { punches = [], now = NOW, days = DAYS } = {}) =>
  buildRows({ days, rosterDays: days.map((date) => ({ ...DAY, date })), holidays: [], punches, rules: RULES, nowMs: now, requests });
const rowOf = (result, date) => result.rows.find((r) => r.date === date);

describe("buildRows with a missed-punch regularisation", () => {
  const approved = { date: "2027-03-03", status: "APPROVED", missing: "OUT", claimedIn: null, claimedOut: "17:00" };

  it("an approved request shows MPP, with its words, its sentence and the time given", () => {
    const row = rowOf(build({ regularisations: [approved] }, { punches: [p("2027-03-03", "09:00")] }), "2027-03-03");
    expect(row).toMatchObject({ status: "REGULARISED", statusCode: "MPP", statusLabel: "Missed punch regularised", unauthorised: false, deductionDays: 0, waitingRegularisation: false, regulariseUntil: null });
    expect(row.sentence).toBe("Missed punch regularised: counted as a full day, with no deduction. Time given: out 17:00.");
  });

  it("a waiting request keeps the code A with a sentence, is not UA and cannot be asked again", () => {
    const waiting = { ...approved, status: "PENDING" };
    const row = rowOf(build({ regularisations: [waiting] }, { punches: [p("2027-03-03", "09:00")] }), "2027-03-03");
    expect(row).toMatchObject({ status: "MISSED_PUNCH", statusCode: "A", unauthorised: false, waitingRegularisation: true, regulariseUntil: null });
    expect(row.sentence).toBe("Missed punch: a regularisation request for this day is waiting for approval.");
  });

  it("a day that can still be asked for names its last day; one that is too late or not a missed punch does not", () => {
    const result = build({}, { punches: [p("2027-03-03", "09:00")], now: clockOn("2027-03-04", "12:00") });
    expect(rowOf(result, "2027-03-03")).toMatchObject({ status: "MISSED_PUNCH", statusCode: "A", regulariseUntil: "2027-03-05" });
    expect(rowOf(result, "2027-03-22")).toMatchObject({ regulariseUntil: null }); // upcoming
    const full = build({}, { punches: [p("2027-03-03", "09:00"), p("2027-03-03", "17:00")] });
    expect(rowOf(full, "2027-03-03").regulariseUntil).toBeNull(); // present
  });

  it("a day whose time to ask has passed offers no request: it is UA (or too late to put right), and the last day itself still offers it", () => {
    const days = ["2027-03-03", "2027-03-17", "2027-03-18", "2027-03-19"];
    const result = build({}, { punches: ["2027-03-03", "2027-03-17", "2027-03-18", "2027-03-19"].map((d) => p(d, "09:00")), days }); // today is 20 March; regularise within 2 days
    expect(rowOf(result, "2027-03-03").regulariseUntil).toBeNull(); // the 5th was the last day
    expect(rowOf(result, "2027-03-17").regulariseUntil).toBeNull(); // the 19th was the last day, and today is the 20th
    expect(rowOf(result, "2027-03-18").regulariseUntil).toBe("2027-03-20"); // today IS the last day: still allowed
    expect(rowOf(result, "2027-03-19").regulariseUntil).toBe("2027-03-21");
  });

  it("a request on a day that reads absent is MPP too", () => {
    expect(rowOf(build({ regularisations: [{ ...approved, date: "2027-03-04", missing: "BOTH", claimedIn: "09:00" }] }), "2027-03-04")).toMatchObject({ status: "REGULARISED", statusCode: "MPP" });
  });

  it("the month figures count the regularised day as present", () => {
    const { summary } = build({ regularisations: [approved] }, { punches: [p("2027-03-03", "09:00")] });
    expect(summary).toMatchObject({ regularised: 1, present: 1 });
  });
});

describe("buildRows with a one-hour permission", () => {
  const permission = { date: "2027-03-03", status: "APPROVED", minutes: 60, permittedFrom: "16:00", permittedTo: "17:00" };
  const punches = [p("2027-03-03", "09:00"), p("2027-03-03", "16:30")];

  it("leaving in the permitted hour shows OHP, 'Present, one-hour permission' and a sentence naming the hour", () => {
    const row = rowOf(build({ permissions: [permission] }, { punches }), "2027-03-03");
    expect(row).toMatchObject({ status: "PRESENT", statusCode: "OHP", statusLabel: "Present, one-hour permission", earlyGoing: false, deductionDays: 0, permissionUsed: true });
    expect(row.sentence).toBe("Present. Left in the permitted hour with a one-hour permission (16:00 to 17:00).");
    expect(row.permission).toMatchObject({ status: "APPROVED", permittedFrom: "16:00" });
  });

  it("the same day without a permission is an early going; with the permission waiting it still is", () => {
    expect(rowOf(build({}, { punches }), "2027-03-03")).toMatchObject({ status: "EARLY_GOING", statusCode: "EGHD" });
    expect(rowOf(build({ permissions: [{ ...permission, status: "PENDING" }] }, { punches }), "2027-03-03")).toMatchObject({ status: "EARLY_GOING", permissionUsed: false });
  });

  it("an approved permission that was not used reads P", () => {
    const row = rowOf(build({ permissions: [permission] }, { punches: [p("2027-03-03", "09:00"), p("2027-03-03", "17:00")] }), "2027-03-03");
    expect(row).toMatchObject({ statusCode: "P", permissionUsed: false });
  });

  it("the month figures count a used permission", () => {
    expect(build({ permissions: [permission] }, { punches }).summary.oneHour).toBe(1);
  });

  it("a working day today or later with no permission and no leave is open for a request; a past day, a day with a permission or with leave is not", () => {
    const result = build({ permissions: [permission] }, { punches });
    expect(rowOf(result, "2027-03-22").oneHourOpen).toBe(true);
    expect(rowOf(result, "2027-03-03").oneHourOpen).toBe(false); // in the past
    const taken = build({ permissions: [{ ...permission, date: "2027-03-22" }] });
    expect(rowOf(taken, "2027-03-22").oneHourOpen).toBe(false);
    const onLeave = buildRows({ days: DAYS, rosterDays: DAYS.map((date) => ({ ...DAY, date })), holidays: [], punches: [], rules: RULES, nowMs: NOW, leaveDays: [{ date: "2027-03-22", tenths: 10, status: "APPROVED", typeCode: "CL", typeName: "Casual", attendanceCode: "CL" }] });
    expect(rowOf(onLeave, "2027-03-22").oneHourOpen).toBe(false);
  });

  it("an off day is never open for a one-hour permission", () => {
    const rows = buildRows({ days: ["2027-03-22"], rosterDays: [{ date: "2027-03-22", kind: "WEEKLY_OFF", code: "WO", name: "Weekly off" }], holidays: [], punches: [], rules: RULES, nowMs: NOW });
    expect(rows.rows[0].oneHourOpen).toBe(false);
  });
});

describe("rows without any request read as before", () => {
  it("have no request fields set and the usual codes", () => {
    const result = build(undefined, { punches: [p("2027-03-03", "09:00"), p("2027-03-03", "17:00")] });
    expect(rowOf(result, "2027-03-03")).toMatchObject({ statusCode: "P", regularisation: null, waitingRegularisation: false, permission: null, permissionUsed: false });
    expect(result.summary).toMatchObject({ regularised: 0, oneHour: 0 });
  });
});

describe("statusCodeOf and explainDay for the two requests", () => {
  it("REGULARISED is MPP and a present day with a used permission is OHP, also when late within grace; nothing else changes", () => {
    expect(statusCodeOf("REGULARISED")).toBe("MPP");
    expect(statusCodeOf("PRESENT", { permissionUsed: true })).toBe("OHP");
    expect(statusCodeOf("PRESENT_LATE_GRACE", { permissionUsed: true })).toBe("OHP");
    expect(statusCodeOf("PRESENT")).toBe("P");
    expect(statusCodeOf("LATE_NO_REASON", { permissionUsed: true })).toBe("LC");
    expect(statusCodeOf("EARLY_GOING", { permissionUsed: true })).toBe("EGHD");
  });

  it("the waiting sentences name the request, for an absent day and a missed punch", () => {
    const waiting = { status: "PENDING", missing: "OUT", claimedOut: "17:00" };
    const absent = deriveDay({ date: "2027-03-03", plan: { kind: "WORK", startTime: "09:00", endTime: "17:00" }, punches: [], rules: RULES, nowMs: NOW, regularisation: waiting });
    expect(explainDay(absent, RULES)).toBe("Absent so far: a regularisation request for this day is waiting for approval.");
  });

  it("the regularised sentence leaves out the time when none was given", () => {
    const result = { status: "REGULARISED", regularisation: { status: "APPROVED", missing: "OUT" } };
    expect(explainDay(result, RULES)).toBe("Missed punch regularised: counted as a full day, with no deduction.");
    expect(explainDay({ status: "REGULARISED", regularisation: { claimedIn: "09:05:00", claimedOut: "17:00" } }, RULES)).toContain("Time given: in 09:05, out 17:00.");
  });
});
