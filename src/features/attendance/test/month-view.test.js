import { describe, expect, it } from "vitest";
import { DEFAULT_RULE_VALUES, HR_CODE_LABEL, statusCodeOf } from "@/features/attendance/constants/attendance-rule-constants";
import { buildRows, clockCell, currentMonthOf, istParts, monthBounds, planFor, planText, workedText } from "@/features/attendance/rules/month-view";
import { clockOn } from "@/features/attendance/rules/day-status";

const RULES = { ...DEFAULT_RULE_VALUES };
const NOW = clockOn("2027-04-15", "10:00"); // well after March 2027
const DAY = { kind: "WORK", code: "D1", name: "Day shift", startTime: "09:00", endTime: "17:00", crossesMidnight: false, inWindowStart: null, inWindowEnd: null, outWindowStart: null, outWindowEnd: null };
const NIGHT = { ...DAY, code: "N1", name: "Night shift", startTime: "18:00", endTime: "08:00", crossesMidnight: true };
const p = (date, time, extra = {}) => ({ punchedAtMs: clockOn(date, time), deviceAlias: "Main gate", deviceArea: "Ground floor", ...extra });

describe("monthBounds", () => {
  it("gives the first and last day and every date of the month", () => {
    const march = monthBounds("2027-03");
    expect(march).toMatchObject({ month: "2027-03", first: "2027-03-01", last: "2027-03-31" });
    expect(march.days).toHaveLength(31);
    expect(march.days[0]).toBe("2027-03-01");
    expect(march.days[30]).toBe("2027-03-31");
  });

  it("knows a leap February and a 30-day month", () => {
    expect(monthBounds("2028-02").days).toHaveLength(29);
    expect(monthBounds("2027-02").days).toHaveLength(28);
    expect(monthBounds("2027-04").last).toBe("2027-04-30");
  });

  it("returns null for anything that is not a month", () => {
    for (const bad of ["", "2027", "2027-13", "2027-00", "27-03", "2027-3", "2027-03-01", null, undefined]) expect(monthBounds(bad), String(bad)).toBeNull();
  });
});

describe("India time helpers", () => {
  it("splits an instant into its India date and clock (UTC+05:30)", () => {
    expect(istParts(Date.UTC(2027, 2, 3, 3, 30))).toEqual({ date: "2027-03-03", time: "09:00" });
    expect(istParts(Date.UTC(2027, 2, 3, 20, 0))).toEqual({ date: "2027-03-04", time: "01:30" });
  });

  it("the current month is the India month, also just after midnight India time on the 1st", () => {
    expect(currentMonthOf(Date.UTC(2027, 2, 31, 19, 0))).toBe("2027-04"); // 00:30 on 1 April in India
    expect(currentMonthOf(Date.UTC(2027, 2, 31, 18, 0))).toBe("2027-03");
  });

  it("clockCell adds next day / previous day when the instant is on another date than the row, and a dash for nothing", () => {
    expect(clockCell(clockOn("2027-03-04", "07:55"), "2027-03-03")).toBe("07:55 (next day)");
    expect(clockCell(clockOn("2027-03-02", "23:00"), "2027-03-03")).toBe("23:00 (previous day)");
    expect(clockCell(clockOn("2027-03-03", "09:00"), "2027-03-03")).toBe("09:00");
    expect(clockCell(null, "2027-03-03")).toBe("—");
  });

  it("workedText reads hours and minutes", () => {
    expect(workedText(475)).toBe("7h 55m");
    expect(workedText(480)).toBe("8h");
    expect(workedText(45)).toBe("45m");
    expect(workedText(0)).toBe("—");
  });
});

describe("planFor / planText", () => {
  it("a roster work day is the work plan, with its times", () => {
    expect(planFor({ ...DAY, date: "2027-03-03" }, null)).toMatchObject({ kind: "WORK", startTime: "09:00", endTime: "17:00" });
    expect(planText(planFor(DAY, null))).toBe("D1 — Day shift 09:00–17:00");
  });

  it("a roster week off or other off is that kind, and wins over a holiday", () => {
    expect(planFor({ kind: "WEEKLY_OFF", code: "WO", name: "Weekly off" }, "Onam")).toMatchObject({ kind: "WEEKLY_OFF" });
    expect(planText(planFor({ kind: "OTHER_OFF", code: "NO", name: "Night off" }, null))).toBe("NO — Night / other off");
  });

  it("with no roster entry a holiday reads as a holiday, and otherwise the day is not planned", () => {
    expect(planFor(undefined, "Onam")).toEqual({ kind: "HOLIDAY", name: "Onam" });
    expect(planText(planFor(undefined, "Onam"))).toBe("Holiday: Onam");
    expect(planFor(undefined, undefined)).toEqual({ kind: "NONE" });
    expect(planText(planFor(undefined, undefined))).toBe("No duty planned");
  });

  it("a roster work day on a holiday is still a work day", () => {
    expect(planFor(DAY, "Onam").kind).toBe("WORK");
  });
});

describe("buildRows", () => {
  const run = (over = {}) =>
    buildRows({
      days: ["2027-03-03", "2027-03-04", "2027-03-05"],
      rosterDays: [{ ...DAY, date: "2027-03-03" }, { ...DAY, date: "2027-03-04" }, { kind: "WEEKLY_OFF", code: "WO", name: "Weekly off", date: "2027-03-05" }],
      holidays: [],
      punches: [p("2027-03-03", "09:12"), p("2027-03-03", "17:02"), p("2027-03-04", "09:00")],
      rules: RULES,
      nowMs: NOW,
      ...over,
    });

  it("gives one row per day with the plan, the in and out, the worked time, the status and the sentence", () => {
    const { rows } = run();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      date: "2027-03-03",
      planText: "D1 — Day shift 09:00–17:00",
      shiftInText: "09:00",
      shiftOutText: "17:00",
      statusCode: "P",
      lateWithoutReason: false,
      earlyGoing: false,
      graceUsed: 12,
      inText: "09:12",
      outText: "17:02",
      workedText: "7h 50m",
      status: "PRESENT_LATE_GRACE",
      statusLabel: "Present, late within grace",
      sentence: "Present. Late 12 min, within grace (grace used 12 of 90 this month).",
      lateMinutes: 12,
    });
    expect(rows[1]).toMatchObject({ status: "MISSED_PUNCH", inText: "09:00", outText: "—", workedText: "—" });
    expect(rows[2]).toMatchObject({ status: "WEEK_OFF", statusCode: "WOFF", planKind: "WEEKLY_OFF", sentence: "Week off.", shiftInText: "—", shiftOutText: "—" });
  });

  it("carries the grace from day to day into the sentence and the summary", () => {
    const days = ["2027-03-01", "2027-03-02"];
    const { rows, summary } = buildRows({
      days,
      rosterDays: days.map((date) => ({ ...DAY, date })),
      holidays: [],
      punches: days.flatMap((d) => [p(d, "09:25"), p(d, "17:00")]),
      rules: RULES,
      nowMs: NOW,
    });
    expect(rows[1].sentence).toContain("grace used 50 of 90");
    expect(summary).toMatchObject({ lateWithinGrace: 2, graceUsed: 50, graceMonthLimit: 90, graceDayLimit: 30 });
  });

  it("counts the summary: present, missed punch, absent", () => {
    const { summary } = run({ days: ["2027-03-03", "2027-03-04", "2027-03-05", "2027-03-06"], rosterDays: [{ ...DAY, date: "2027-03-03" }, { ...DAY, date: "2027-03-04" }, { ...DAY, date: "2027-03-06" }] });
    expect(summary).toMatchObject({ present: 1, missedPunch: 1, absent: 1, lateWithinGrace: 1, graceUsed: 12 });
  });

  it("a night shift: the out is on the next date and says so, and the next morning's day shift is not spoiled", () => {
    const { rows } = buildRows({
      days: ["2027-03-03", "2027-03-04"],
      rosterDays: [{ ...NIGHT, date: "2027-03-03" }, { ...DAY, date: "2027-03-04" }],
      holidays: [],
      punches: [p("2027-03-03", "18:05"), p("2027-03-04", "07:55"), p("2027-03-04", "09:00"), p("2027-03-04", "17:00")],
      rules: RULES,
      nowMs: NOW,
    });
    expect(rows[0]).toMatchObject({ shiftInText: "18:00", shiftOutText: "08:00 (next day)", inText: "18:05", outText: "07:55 (next day)", status: "EARLY_GOING", statusCode: "EGHD", earlyGoing: true });
    expect(rows[1]).toMatchObject({ inText: "09:00", outText: "17:00", status: "PRESENT" });
    expect(rows[0].punches.map((x) => x.timeText)).toEqual(["18:05", "07:55 (next day)"]);
  });

  it("lists each day's punches with the device, and says when a device has no name", () => {
    const { rows } = run({ punches: [p("2027-03-03", "09:00"), p("2027-03-03", "17:00", { deviceAlias: null, deviceArea: null })] });
    expect(rows[0].punches).toEqual([
      { timeText: "09:00", deviceText: "Main gate · Ground floor" },
      { timeText: "17:00", deviceText: "Device not named" },
    ]);
    expect(rows[1].punches).toEqual([]);
  });

  it("colours Sundays, second Saturdays and holidays like the duty roster", () => {
    const days = ["2027-03-03", "2027-03-07", "2027-03-10", "2027-03-13"]; // Wed, Sun, Wed (holiday), second Sat (the rows come back in date order)
    const { rows } = buildRows({ days, rosterDays: [], holidays: [{ date: "2027-03-10", name: "Holiday X" }], punches: [], rules: RULES, nowMs: NOW });
    expect(rows.map((r) => r.tone)).toEqual([null, "weekoff", "holiday", "weekoff"]);
    expect(rows[1].weekOffLabel).toBe("Sunday");
    expect(rows[3].weekOffLabel).toBe("Second Saturday");
    expect(rows[2]).toMatchObject({ status: "HOLIDAY", holiday: "Holiday X", planText: "Holiday: Holiday X" });
  });

  it("future days are upcoming and today is in progress while the shift is on", () => {
    const now = clockOn("2027-03-10", "11:00");
    const days = ["2027-03-09", "2027-03-10", "2027-03-11"];
    const { rows } = buildRows({ days, rosterDays: days.map((date) => ({ ...DAY, date })), holidays: [], punches: [p("2027-03-10", "09:00")], rules: RULES, nowMs: now });
    expect(rows.map((r) => r.status)).toEqual(["ABSENT", "IN_PROGRESS", "FUTURE"]);
  });

  it("an unrostered day in the past with no punch reads as not rostered", () => {
    const { rows } = buildRows({ days: ["2027-03-03"], rosterDays: [], holidays: [], punches: [], rules: RULES, nowMs: NOW });
    expect(rows[0]).toMatchObject({ status: "NOT_ROSTERED", planText: "No duty planned" });
  });
});

describe("buildRows - flags for the sheet", () => {
  it("marks a late that counts (over the daily limit) as lateWithoutReason and an in-grace one as not", () => {
    const days = ["2027-03-03", "2027-03-04"];
    const { rows } = buildRows({ days, rosterDays: days.map((date) => ({ ...DAY, date })), holidays: [], punches: [p("2027-03-03", "09:40"), p("2027-03-03", "17:00"), p("2027-03-04", "09:10"), p("2027-03-04", "17:00")], rules: RULES, nowMs: NOW });
    expect(rows[0]).toMatchObject({ status: "LATE_NO_REASON", statusCode: "LC", lateWithoutReason: true, graceUsed: 0, lateMinutes: 40 });
    expect(rows[1]).toMatchObject({ status: "PRESENT_LATE_GRACE", lateWithoutReason: false, graceUsed: 10 });
  });

  it("gives every day status an HR code, and every code is one HR knows", () => {
    const statuses = ["PRESENT", "PRESENT_LATE_GRACE", "LATE_NO_REASON", "EARLY_GOING", "LATE_AND_EARLY", "MISSED_PUNCH", "ABSENT", "IN_PROGRESS", "WEEK_OFF", "OTHER_OFF", "WORKED_ON_OFF", "HOLIDAY", "NOT_ROSTERED", "NOT_JOINED", "RESIGNED", "FUTURE"];
    for (const status of statuses) {
      const code = statusCodeOf(status);
      expect(code, status).toBeTruthy();
      expect(HR_CODE_LABEL[code], status + " -> " + code).toBeTruthy();
    }
  });
});

describe("statusCodeOf - HR's letters", () => {
  it("maps what the engine decides onto HR's codes", () => {
    expect(statusCodeOf("PRESENT")).toBe("P");
    expect(statusCodeOf("PRESENT_LATE_GRACE")).toBe("P"); // within the grace is still present
    expect(statusCodeOf("LATE_NO_REASON")).toBe("LC");
    expect(statusCodeOf("LATE_AND_EARLY")).toBe("LC");
    expect(statusCodeOf("EARLY_GOING")).toBe("EGHD");
    expect(statusCodeOf("ABSENT")).toBe("A");
    expect(statusCodeOf("WEEK_OFF")).toBe("WOFF");
    expect(statusCodeOf("OTHER_OFF")).toBe("NOFF");
    expect(statusCodeOf("HOLIDAY")).toBe("H");
    expect(statusCodeOf("NOT_JOINED")).toBe("NJ");
    expect(statusCodeOf("RESIGNED")).toBe("RD");
  });

  it("a missed punch is A (an absence unless regularised), or MP when the rule only flags it", () => {
    expect(statusCodeOf("MISSED_PUNCH")).toBe("A");
    expect(statusCodeOf("MISSED_PUNCH", { missedPunchTreatment: "UNAUTHORIZED_ABSENCE" })).toBe("A");
    expect(statusCodeOf("MISSED_PUNCH", { missedPunchTreatment: "FLAG_ONLY" })).toBe("MP");
  });

  it("work on an off day keeps the off day's code, except on a holiday, which is HP", () => {
    expect(statusCodeOf("WORKED_ON_OFF", { planKind: "WEEKLY_OFF" })).toBe("WOFF");
    expect(statusCodeOf("WORKED_ON_OFF", { planKind: "OTHER_OFF" })).toBe("NOFF");
    expect(statusCodeOf("WORKED_ON_OFF", { planKind: "HOLIDAY" })).toBe("HP");
  });

  it("an unknown status has no code", () => {
    expect(statusCodeOf("SOMETHING_ELSE")).toBe("");
  });

  it("carries HR's full list of codes with their words", () => {
    const list = { A: "Absent without permission", P: "Present", LWP: "Approved leave without pay", NJ: "Not joined", RD: "Resigned", ESI: "ESI leave", HD: "Half day LOP", CHD: "Calculated half day", EGHD: "Early going half day", WOFF: "Weekly off", COFF: "Compensatory off", NOFF: "Night off", SL: "Sick leave", HSL: "Half day sick leave", CL: "Casual leave", HCL: "Half day casual leave", EL: "Earn leave", H: "Holiday", OHP: "One hour request present", ODP: "On duty present", MPP: "Miss punch request present", HP: "Holiday present", ML: "Maternity leave", LC: "Late coming", OBS: "On observation", HDCL: "Half day CL without punch", HDSL: "Half day SL without punch", DOFF: "Duty off" };
    for (const [code, words] of Object.entries(list)) expect(HR_CODE_LABEL[code], code).toBe(words);
  });
});

describe("buildRows - days outside the employment", () => {
  it("gives a row to each day before joining (NJ) and after leaving (RD), in date order, without counting them", () => {
    const { rows, summary } = buildRows({
      days: ["2027-03-03", "2027-03-04"],
      rosterDays: [{ ...DAY, date: "2027-03-03" }],
      holidays: [],
      punches: [p("2027-03-03", "09:00"), p("2027-03-03", "17:00")],
      rules: RULES,
      nowMs: NOW,
      outsideDays: [{ date: "2027-03-05", status: "RESIGNED" }, { date: "2027-03-02", status: "NOT_JOINED" }],
    });
    expect(rows.map((r) => [r.date, r.statusCode])).toEqual([["2027-03-02", "NJ"], ["2027-03-03", "P"], ["2027-03-04", "NR"], ["2027-03-05", "RD"]]);
    expect(rows[0]).toMatchObject({ status: "NOT_JOINED", planText: "Not joined", sentence: "Not joined yet.", punches: [] });
    expect(rows[3]).toMatchObject({ status: "RESIGNED", planText: "Resigned", sentence: "No longer employed." });
    expect(summary).toMatchObject({ present: 1, absent: 0 });
  });
});

describe("buildRows with leave", () => {
  const MARCH = ["2027-03-03", "2027-03-04", "2027-03-05"];
  const leaveRow = (date, patch = {}) => ({ date, tenths: 10, status: "APPROVED", typeCode: "CL", typeName: "Casual", attendanceCode: "CL", halfDayCode: "HCL", halfDayNoPunchCode: "HDCL", ...patch });
  const build = (leaveDays, extra = {}) =>
    buildRows({ days: MARCH, rosterDays: MARCH.map((date) => ({ ...DAY, date })), holidays: [], punches: [], rules: RULES, nowMs: NOW, leaveDays, ...extra });

  it("an approved day shows the leave type's code and name and counts in the Leave figure", () => {
    const { rows, summary } = build([leaveRow("2027-03-03")]);
    expect(rows[0]).toMatchObject({ status: "ON_LEAVE", statusCode: "CL", statusLabel: "Casual", leave: { name: "Casual", code: "CL", tenths: 10 }, sentence: "On Casual.", unauthorised: false, codeLabel: null });
    expect(summary).toMatchObject({ leaveTenths: 10, leaveDays: "1.0" });
  });

  it("a code the leave type has not been given falls back to the type's own code, and the legend gets the type's name for a code HR's list does not know", () => {
    const { rows } = build([leaveRow("2027-03-03", { typeCode: "CNFL", typeName: "Conference", attendanceCode: null, halfDayCode: null, halfDayNoPunchCode: null })]);
    expect(rows[0]).toMatchObject({ statusCode: "CNFL", codeLabel: "Conference" });
    const known = build([leaveRow("2027-03-03", { typeCode: "AL", typeName: "Annual", attendanceCode: "EL" })]).rows[0];
    expect(known).toMatchObject({ statusCode: "EL", codeLabel: null }); // EL is in HR's list
  });

  it("a half day falls back to the full-day code, and its no-punch half to the half-day code", () => {
    const half = build([leaveRow("2027-03-03", { tenths: 5, attendanceCode: "EL", halfDayCode: null, halfDayNoPunchCode: null, typeCode: "AL", typeName: "Annual" })]).rows[0];
    expect(half).toMatchObject({ status: "HALF_LEAVE_NO_PUNCH", statusCode: "EL" });
    const hcl = build([leaveRow("2027-03-03", { tenths: 5 })]).rows[0];
    expect(hcl).toMatchObject({ statusCode: "HDCL" });
  });

  it("a waiting application only notes the day: the code stays A (or UA when nothing is waiting), never leave", () => {
    const waiting = build([leaveRow("2027-03-04", { status: "PENDING" })]).rows[1];
    expect(waiting).toMatchObject({ status: "ABSENT", statusCode: "A", waitingLeave: true, unauthorised: false });
    const none = build([]).rows[1];
    expect(none).toMatchObject({ status: "ABSENT", statusCode: "UA", statusLabel: "Unauthorised absence", unauthorised: true, waitingLeave: false });
  });

  it("with no leave input the rows are the same as before (no leave, no wait)", () => {
    const { rows } = build([], { nowMs: clockOn("2027-03-04", "12:00") });
    expect(rows.every((r) => r.leave === null && r.waitingLeave === false)).toBe(true);
    expect(rows[0].statusCode).toBe("A");
  });

  it("counts unauthorised days apart from all the absences in the summary", () => {
    const { summary } = build([]);
    expect(summary).toMatchObject({ absent: 3, unauthorised: 3, missedUnauthorised: 0, leaveTenths: 0, leaveDays: "0.0" });
  });

  it("an unauthorised missed punch is counted apart from the unauthorised absent days", () => {
    const { rows, summary } = build([], { punches: [p("2027-03-03", "09:00")] });
    expect(rows[0]).toMatchObject({ status: "MISSED_PUNCH", statusCode: "UA", statusLabel: "Unauthorised absence" });
    expect(summary).toMatchObject({ absent: 2, unauthorised: 2, missedUnauthorised: 1 });
  });

  it("a half-leave day that is not settled yet keeps the status's own words, a settled one says half day", () => {
    const half = leaveRow("2027-03-03", { tenths: 5 });
    const settled = build([half]).rows[0];
    expect(settled).toMatchObject({ status: "HALF_LEAVE_NO_PUNCH", statusLabel: "Casual (half day)" });
    const open = build([half], { nowMs: clockOn("2027-03-03", "12:00") }).rows[0];
    expect(open).toMatchObject({ status: "IN_PROGRESS", statusLabel: "In progress" });
  });

  it("statusCodeOf gives UA only to an absence marked unauthorised, and a leave status its leave code", () => {
    expect(statusCodeOf("ABSENT", { unauthorised: true })).toBe("UA");
    expect(statusCodeOf("ABSENT")).toBe("A");
    expect(statusCodeOf("MISSED_PUNCH", { unauthorised: true })).toBe("UA");
    expect(statusCodeOf("MISSED_PUNCH", { missedPunchTreatment: "FLAG_ONLY", unauthorised: true })).toBe("MP");
    expect(statusCodeOf("ON_LEAVE", { leaveCode: "SL" })).toBe("SL");
    expect(statusCodeOf("HALF_LEAVE", { leaveCode: "HSL" })).toBe("HSL");
    expect(HR_CODE_LABEL.UA).toBe("Unauthorised absence");
  });
});
