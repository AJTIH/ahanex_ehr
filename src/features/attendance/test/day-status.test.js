import { describe, expect, it } from "vitest";
import { DEFAULT_RULE_VALUES } from "../constants/attendance-rule-constants";
import { clockOn, clusterPunches, deriveDay, deriveMonth, shiftTimes } from "../rules/day-status";

const DATE = "2027-03-03"; // a Wednesday
const NEXT = "2027-03-04";
const LATER = clockOn("2027-03-06", "00:00"); // "now" is three days after: every day below is over
const RULES = { ...DEFAULT_RULE_VALUES };
const DAY_SHIFT = { kind: "WORK", startTime: "09:00", endTime: "17:00" };
const NIGHT_SHIFT = { kind: "WORK", startTime: "18:00", endTime: "08:00", crossesMidnight: true };
const at = (time, date = DATE) => clockOn(date, time);
const sec = (time, seconds, date = DATE) => clockOn(date, time) + seconds * 1000;
const day = (over = {}) => deriveDay({ date: DATE, plan: DAY_SHIFT, punches: [], rules: RULES, graceUsedBefore: 0, nowMs: LATER, ...over });

describe("clockOn and shiftTimes", () => {
  it("reads a clock time as India local time: 09:00 there is 03:30 UTC", () => {
    expect(new Date(clockOn(DATE, "09:00")).toISOString()).toBe("2027-03-03T03:30:00.000Z");
    expect(new Date(clockOn(DATE, "00:00")).toISOString()).toBe("2027-03-02T18:30:00.000Z");
  });

  it("a day shift ends the same day; a night shift ends the next day; an end equal to the start is a 24-hour shift", () => {
    expect(shiftTimes(DATE, DAY_SHIFT).endMs - shiftTimes(DATE, DAY_SHIFT).startMs).toBe(8 * 3_600_000);
    expect(shiftTimes(DATE, NIGHT_SHIFT).endMs - shiftTimes(DATE, NIGHT_SHIFT).startMs).toBe(14 * 3_600_000);
    expect(shiftTimes(DATE, { startTime: "09:00", endTime: "09:00" }).endMs - at("09:00")).toBe(24 * 3_600_000);
    expect(shiftTimes(DATE, { startTime: "22:00", endTime: "06:00" }).endMs - at("22:00")).toBe(8 * 3_600_000); // ends before it starts: crosses midnight
  });
});

describe("clusterPunches", () => {
  it("joins punches within the gap of the previous punch, and counts them", () => {
    const clusters = clusterPunches([at("09:00"), at("09:03"), at("09:08"), at("12:00")], 5);
    expect(clusters).toEqual([{ firstMs: at("09:00"), lastMs: at("09:08"), count: 3 }, { firstMs: at("12:00"), lastMs: at("12:00"), count: 1 }]); // 09:08 is 5 min after 09:03
  });

  it("exactly the gap joins, one second more does not", () => {
    expect(clusterPunches([at("09:00"), at("09:05")], 5)).toHaveLength(1);
    expect(clusterPunches([at("09:00"), sec("09:05", 1)], 5)).toHaveLength(2);
  });

  it("a gap of 0 joins only identical instants; unsorted input is sorted; an empty list gives no cluster", () => {
    expect(clusterPunches([at("09:00"), at("09:00"), at("09:01")], 0)).toHaveLength(2);
    expect(clusterPunches([at("17:00"), at("09:00")], 5)[0].firstMs).toBe(at("09:00"));
    expect(clusterPunches([], 5)).toEqual([]);
  });
});

describe("deriveDay - present, late and grace (shift 09:00-17:00, grace 30 a day / 90 a month)", () => {
  it("on time, or early, with the full shift is PRESENT", () => {
    const r = day({ punches: [at("08:55"), at("17:00")] });
    expect(r).toMatchObject({ status: "PRESENT", lateMinutes: 0, earlyMinutes: 0, graceUsed: 0, deductionDays: 0, workedMinutes: 485 });
    expect(r.inMs).toBe(at("08:55"));
    expect(r.outMs).toBe(at("17:00"));
  });

  it("10 minutes late is within grace and uses 10 minutes of it", () => {
    expect(day({ punches: [at("09:10"), at("17:05")] })).toMatchObject({ status: "PRESENT_LATE_GRACE", lateMinutes: 10, graceUsed: 10, lateWithoutReason: false, deductionDays: 0 });
  });

  it("exactly 30 minutes late is still within grace; 31 is late without valid reason and uses no grace", () => {
    expect(day({ punches: [at("09:30"), at("17:00")] })).toMatchObject({ status: "PRESENT_LATE_GRACE", graceUsed: 30 });
    expect(day({ punches: [at("09:31"), at("17:00")] })).toMatchObject({ status: "LATE_NO_REASON", lateMinutes: 31, graceUsed: 0, lateReason: "DAY", deductionDays: 0.5 });
  });

  it("whole minutes only: 30 minutes 59 seconds late counts as 30", () => {
    expect(day({ punches: [sec("09:30", 59), at("17:00")] })).toMatchObject({ lateMinutes: 30, status: "PRESENT_LATE_GRACE" });
  });

  it("the month's grace: 60 used + 30 late = 90 is within; 61 used + 30 is over the month, so late without valid reason", () => {
    expect(day({ punches: [at("09:30"), at("17:00")], graceUsedBefore: 60 })).toMatchObject({ status: "PRESENT_LATE_GRACE", graceUsed: 30 });
    expect(day({ punches: [at("09:30"), at("17:00")], graceUsedBefore: 61 })).toMatchObject({ status: "LATE_NO_REASON", lateReason: "MONTH", graceUsed: 0 });
    expect(day({ punches: [at("09:10"), at("17:00")], graceUsedBefore: 85 })).toMatchObject({ status: "LATE_NO_REASON", lateReason: "MONTH", lateMinutes: 10 });
  });

  it("over both limits reports both", () => {
    expect(day({ punches: [at("09:40"), at("17:00")], graceUsedBefore: 80 }).lateReason).toBe("BOTH");
  });

  it("a penalty of NONE flags the late but deducts nothing", () => {
    expect(day({ punches: [at("09:45"), at("17:00")], rules: { ...RULES, latePenalty: "NONE" } })).toMatchObject({ status: "LATE_NO_REASON", deductionDays: 0 });
  });

  it("grace 0 makes any late (even one minute) late without valid reason", () => {
    const rules = { ...RULES, lateGraceDayMinutes: 0, lateGraceMonthMinutes: 0 };
    expect(day({ punches: [at("09:01"), at("17:00")], rules })).toMatchObject({ status: "LATE_NO_REASON" });
    expect(day({ punches: [at("09:00"), at("17:00")], rules }).status).toBe("PRESENT");
  });
});

describe("deriveDay - early going", () => {
  it("leaving 20 minutes early is an early going, half a day", () => {
    expect(day({ punches: [at("09:00"), at("16:40")] })).toMatchObject({ status: "EARLY_GOING", earlyMinutes: 20, earlyGoing: true, deductionDays: 0.5 });
  });

  it("whole minutes only: 30 seconds early is not an early going (tolerance 0)", () => {
    expect(day({ punches: [at("09:00"), sec("16:59", 30)] })).toMatchObject({ status: "PRESENT", earlyMinutes: 0 });
  });

  it("the tolerance: 10 minutes early is fine with a tolerance of 10, 15 is not", () => {
    const rules = { ...RULES, earlyToleranceMinutes: 10 };
    expect(day({ punches: [at("09:00"), at("16:50")], rules }).status).toBe("PRESENT");
    expect(day({ punches: [at("09:00"), at("16:45")], rules })).toMatchObject({ status: "EARLY_GOING", earlyMinutes: 15 });
  });

  it("late without valid reason and early together are LATE_AND_EARLY, one day of deduction", () => {
    expect(day({ punches: [at("09:35"), at("16:30")] })).toMatchObject({ status: "LATE_AND_EARLY", deductionDays: 1 });
  });

  it("late within grace and early is an EARLY_GOING day that still used its grace", () => {
    expect(day({ punches: [at("09:10"), at("16:30")] })).toMatchObject({ status: "EARLY_GOING", graceUsed: 10, deductionDays: 0.5 });
  });

  it("an early penalty of NONE flags the early going and deducts nothing", () => {
    expect(day({ punches: [at("09:00"), at("16:30")], rules: { ...RULES, earlyPenalty: "NONE" } })).toMatchObject({ status: "EARLY_GOING", deductionDays: 0 });
  });
});

describe("deriveDay - double taps (the design's four examples)", () => {
  it("1: 08:58:10 and 09:00:40 are one cluster, IN is 08:58:10, the 17:02 punch is the OUT: present", () => {
    const r = day({ punches: [sec("08:58", 10), sec("09:00", 40), at("17:02")] });
    expect(r.inMs).toBe(sec("08:58", 10));
    expect(r).toMatchObject({ status: "PRESENT", clusterCount: 2, punchCount: 3, lateMinutes: 0 });
  });

  it("2: 08:58 and 09:02 and nothing else is a missed punch", () => {
    expect(day({ punches: [at("08:58"), at("09:02")] })).toMatchObject({ status: "MISSED_PUNCH", clusterCount: 1 });
  });

  it("3: 16:58, 17:01 and 17:03 are one cluster, OUT is 17:03: no early going", () => {
    const r = day({ punches: [at("08:55"), at("16:58"), at("17:01"), at("17:03")] });
    expect(r.outMs).toBe(at("17:03"));
    expect(r).toMatchObject({ status: "PRESENT", earlyMinutes: 0 });
  });

  it("4: 09:00 and 09:07 are two clusters, 7 minutes worked, early going", () => {
    expect(day({ punches: [at("09:00"), at("09:07")] })).toMatchObject({ status: "EARLY_GOING", workedMinutes: 7, clusterCount: 2 });
  });

  it("three punches across the day (a lunch punch): IN is the earliest, OUT the latest", () => {
    const r = day({ punches: [at("09:00"), at("13:00"), at("17:00")] });
    expect(r).toMatchObject({ status: "PRESENT", clusterCount: 3 });
    expect(r.inMs).toBe(at("09:00"));
    expect(r.outMs).toBe(at("17:00"));
  });

  it("a gap of 0 turns a double tap into two punches: the second tap becomes the out", () => {
    expect(day({ punches: [at("09:00"), at("09:01")], rules: { ...RULES, doubleTapMinutes: 0 } }).status).toBe("EARLY_GOING");
  });
});

describe("deriveDay - missed, absent and today", () => {
  it("no punch on a past duty day is ABSENT; one punch is MISSED_PUNCH", () => {
    expect(day()).toMatchObject({ status: "ABSENT", punchCount: 0 });
    expect(day({ punches: [at("09:00")] })).toMatchObject({ status: "MISSED_PUNCH", inMs: at("09:00") });
    expect(day({ punches: [at("17:00")] }).status).toBe("MISSED_PUNCH");
  });

  it("one punch, and now is still inside the search window (shift end + 240 minutes): IN_PROGRESS, with the late minutes known", () => {
    const r = day({ punches: [at("09:20")], nowMs: at("17:30") });
    expect(r).toMatchObject({ status: "IN_PROGRESS", lateMinutes: 20 });
    expect(day({ punches: [at("09:20")], nowMs: at("21:00") }).status).toBe("IN_PROGRESS"); // exactly the end of the window
    expect(day({ punches: [at("09:20")], nowMs: at("21:01") }).status).toBe("MISSED_PUNCH");
  });

  it("no punch: before the shift FUTURE, during the window IN_PROGRESS, after it ABSENT", () => {
    expect(day({ nowMs: at("08:00") }).status).toBe("FUTURE");
    expect(day({ nowMs: at("11:00") }).status).toBe("IN_PROGRESS");
    expect(day({ nowMs: at("21:01") }).status).toBe("ABSENT");
  });

  it("a date after today is FUTURE whatever the plan", () => {
    expect(day({ nowMs: at("23:00", "2027-03-02") }).status).toBe("FUTURE");
    expect(day({ plan: { kind: "WEEKLY_OFF" }, nowMs: at("23:00", "2027-03-02") }).status).toBe("FUTURE");
  });

  it("a day whose shift has not ended is IN_PROGRESS even with a lunch punch, never an early going", () => {
    expect(day({ punches: [at("09:00"), at("13:00")], nowMs: at("13:05") }).status).toBe("IN_PROGRESS");
    expect(day({ punches: [at("09:00"), at("17:00")], nowMs: at("17:00") }).status).toBe("PRESENT");
  });
});

describe("deriveDay - the search window", () => {
  it("ignores punches before the window (120 minutes before the start) and after it (240 minutes after the end)", () => {
    expect(day({ punches: [sec("06:59", 59), at("17:00")] }).status).toBe("MISSED_PUNCH"); // 07:00 is the first moment of the window
    expect(day({ punches: [at("07:00"), at("17:00")] }).status).toBe("PRESENT");
    expect(day({ punches: [at("09:00"), sec("21:00", 1)] }).status).toBe("MISSED_PUNCH");
  });

  it("uses the shift's own punch windows instead of the rule's minutes when it has them", () => {
    const shift = { ...DAY_SHIFT, inWindowStart: "08:30", outWindowEnd: "18:00" };
    expect(day({ plan: shift, punches: [at("08:00"), at("17:00")] }).status).toBe("MISSED_PUNCH"); // 08:00 is before the in window
    expect(day({ plan: shift, punches: [at("08:45"), at("17:00")] }).status).toBe("PRESENT");
    expect(day({ plan: shift, punches: [at("09:00"), at("18:30")] }).status).toBe("MISSED_PUNCH"); // 18:30 is after the out window
  });
});

describe("deriveDay - night shift 18:00-08:00 across midnight", () => {
  const night = (over = {}) => day({ plan: NIGHT_SHIFT, ...over });

  it("in 18:05 on the 3rd and out 08:10 on the 4th is PRESENT, 5 minutes late within grace", () => {
    expect(night({ punches: [at("18:05"), at("08:10", NEXT)] })).toMatchObject({ status: "PRESENT_LATE_GRACE", lateMinutes: 5, workedMinutes: 845 });
  });

  it("out 07:55 on the 4th is an early going of 5 minutes", () => {
    expect(night({ punches: [at("18:00"), at("07:55", NEXT)] })).toMatchObject({ status: "EARLY_GOING", earlyMinutes: 5 });
  });

  it("one punch at 02:00 on the 4th is a missed punch, and no punch is absent", () => {
    expect(night({ punches: [at("02:00", NEXT)] }).status).toBe("MISSED_PUNCH");
    expect(night().status).toBe("ABSENT");
  });

  it("the day belongs to the date the shift starts: the morning punches of the 3rd are not that night's", () => {
    expect(night({ punches: [at("07:50"), at("18:00"), at("08:00", NEXT)] }).status).toBe("PRESENT"); // 07:50 on the 3rd is before the window (16:00)
  });

  it("while the night shift runs (23:00 on the 3rd) it is IN_PROGRESS", () => {
    expect(night({ punches: [at("18:02")], nowMs: at("23:00") }).status).toBe("IN_PROGRESS");
  });
});

describe("deriveDay - off days, holidays and days with no duty plan", () => {
  it("a weekly off, a day off and a holiday with no punch have their own status", () => {
    expect(day({ plan: { kind: "WEEKLY_OFF" } }).status).toBe("WEEK_OFF");
    expect(day({ plan: { kind: "OTHER_OFF" } }).status).toBe("OTHER_OFF");
    expect(day({ plan: { kind: "HOLIDAY", name: "Festival" } }).status).toBe("HOLIDAY");
  });

  it("punches on an off day or a holiday are WORKED_ON_OFF, with the first and last punch", () => {
    const r = day({ plan: { kind: "WEEKLY_OFF" }, punches: [at("10:00"), at("14:00")] });
    expect(r).toMatchObject({ status: "WORKED_ON_OFF", punchCount: 2 });
    expect(r.inMs).toBe(at("10:00"));
    expect(r.outMs).toBe(at("14:00"));
    expect(day({ plan: { kind: "HOLIDAY" }, punches: [at("10:00")] }).status).toBe("WORKED_ON_OFF");
  });

  it("an off day is never late or early, and never absent", () => {
    const r = day({ plan: { kind: "WEEKLY_OFF" } });
    expect(r).toMatchObject({ lateMinutes: 0, earlyMinutes: 0, deductionDays: 0 });
  });

  it("no duty plan is NOT_ROSTERED, and still shows the day's first and last punch", () => {
    expect(day({ plan: { kind: "NONE" } }).status).toBe("NOT_ROSTERED");
    const r = day({ plan: { kind: "NONE" }, punches: [at("09:05"), at("17:10")] });
    expect(r.status).toBe("NOT_ROSTERED");
    expect(r.inMs).toBe(at("09:05"));
    expect(r.outMs).toBe(at("17:10"));
  });

  it("only the punches of the India calendar day count on an off day: 23:59 the day before is not today's", () => {
    expect(day({ plan: { kind: "WEEKLY_OFF" }, punches: [at("23:59", "2027-03-02")] }).status).toBe("WEEK_OFF");
  });
});

describe("deriveMonth", () => {
  const worked = (date, inTime, outTime = "17:00") => ({ date, plan: DAY_SHIFT, punches: [clockOn(date, inTime), clockOn(date, outTime)] });

  it("carries the grace used from day to day in date order: 25 + 25 + 25 = 75, the fourth 25 would make 100, so it is late without valid reason", () => {
    const days = [worked("2027-03-04", "09:25"), worked("2027-03-01", "09:25"), worked("2027-03-02", "09:25"), worked("2027-03-03", "09:25")]; // out of order on purpose
    const { days: out, summary } = deriveMonth({ days, rules: RULES, nowMs: LATER });
    expect(out.map((d) => d.date)).toEqual(["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04"]);
    expect(out.map((d) => d.status)).toEqual(["PRESENT_LATE_GRACE", "PRESENT_LATE_GRACE", "PRESENT_LATE_GRACE", "LATE_NO_REASON"]);
    expect(summary).toMatchObject({ present: 4, lateWithinGrace: 3, lateWithoutReason: 1, graceUsed: 75, deductionDays: 0.5 }); // the 4th day did not raise the total
  });

  it("counts absences, missed punches, off days and work on an off day", () => {
    const days = [
      worked("2027-03-01", "09:00"),
      { date: "2027-03-02", plan: DAY_SHIFT, punches: [] },
      { date: "2027-03-03", plan: DAY_SHIFT, punches: [clockOn("2027-03-03", "09:00")] },
      { date: "2027-03-04", plan: { kind: "WEEKLY_OFF" }, punches: [] },
      { date: "2027-03-05", plan: { kind: "WEEKLY_OFF" }, punches: [clockOn("2027-03-05", "10:00")] },
      worked("2027-03-06", "09:00", "16:00"),
    ];
    const { summary } = deriveMonth({ days, rules: RULES, nowMs: clockOn("2027-03-10", "00:00") });
    expect(summary).toMatchObject({ present: 2, absent: 1, missedPunch: 1, workedOnOff: 1, earlyGoing: 1, deductionDays: 0.5, graceUsed: 0 });
  });

  it("an empty month has an empty summary", () => {
    expect(deriveMonth({ days: [], rules: RULES, nowMs: LATER })).toEqual({ days: [], summary: { present: 0, lateWithinGrace: 0, lateWithoutReason: 0, earlyGoing: 0, missedPunch: 0, absent: 0, workedOnOff: 0, graceUsed: 0, deductionDays: 0, leaveTenths: 0, unauthorised: 0, missedUnauthorised: 0, regularised: 0, oneHour: 0 } });
  });
});

describe("deriveMonth - a punch used by one day is not offered to the next", () => {
  const MARCH_NOW = clockOn("2027-03-10", "00:00");
  const dayShiftPlan = DAY_SHIFT;

  it("the 07:55 out punch of last night's 18:00-08:00 shift is not the 'in' of the 09:00 shift on the next morning", () => {
    const punches = [at("18:05", "2027-03-03"), at("07:55", "2027-03-04"), at("09:00", "2027-03-04"), at("17:00", "2027-03-04")];
    const { days } = deriveMonth({
      days: [
        { date: "2027-03-03", plan: NIGHT_SHIFT, punches },
        { date: "2027-03-04", plan: dayShiftPlan, punches },
      ],
      rules: RULES,
      nowMs: MARCH_NOW,
    });
    expect(days[0]).toMatchObject({ status: "EARLY_GOING", earlyMinutes: 5, graceUsed: 5 });
    expect(days[0].outMs).toBe(at("07:55", "2027-03-04"));
    expect(days[1]).toMatchObject({ status: "PRESENT", lateMinutes: 0 });
    expect(days[1].inMs).toBe(at("09:00", "2027-03-04"));
  });

  it("without the same punches on the list, the day shift's own in is its first punch", () => {
    const { days } = deriveMonth({ days: [{ date: "2027-03-04", plan: dayShiftPlan, punches: [at("09:12", "2027-03-04"), at("17:00", "2027-03-04")] }], rules: RULES, nowMs: MARCH_NOW });
    expect(days[0]).toMatchObject({ status: "PRESENT_LATE_GRACE", lateMinutes: 12 });
  });

  it("a day with a lone punch uses it up: the next day starts after it", () => {
    const punches = [at("09:00", "2027-03-03"), at("09:02", "2027-03-04"), at("17:00", "2027-03-04")];
    const { days } = deriveMonth({
      days: [
        { date: "2027-03-03", plan: dayShiftPlan, punches },
        { date: "2027-03-04", plan: dayShiftPlan, punches },
      ],
      rules: RULES,
      nowMs: MARCH_NOW,
    });
    expect(days[0].status).toBe("MISSED_PUNCH");
    expect(days[1]).toMatchObject({ status: "PRESENT_LATE_GRACE", lateMinutes: 2 });
  });

  it("punches on an off day are used up by that day", () => {
    const punches = [at("10:00", "2027-03-03"), at("14:00", "2027-03-03"), at("09:00", "2027-03-04"), at("17:00", "2027-03-04")];
    const { days } = deriveMonth({
      days: [
        { date: "2027-03-03", plan: { kind: "WEEKLY_OFF" }, punches },
        { date: "2027-03-04", plan: dayShiftPlan, punches },
      ],
      rules: RULES,
      nowMs: MARCH_NOW,
    });
    expect(days[0].status).toBe("WORKED_ON_OFF");
    expect(days[1].status).toBe("PRESENT");
  });

  it("each result carries the grace used on earlier days: 0, 25, 50 for three 25-minute lates", () => {
    const worked = (date) => ({ date, plan: dayShiftPlan, punches: [clockOn(date, "09:25"), clockOn(date, "17:00")] });
    const { days } = deriveMonth({ days: [worked("2027-03-01"), worked("2027-03-02"), worked("2027-03-03")], rules: RULES, nowMs: MARCH_NOW });
    expect(days.map((d) => d.graceUsedBefore)).toEqual([0, 25, 50]);
  });

  it("an absent day does not use any punch up, and the order of the input does not matter", () => {
    const punches = [at("09:00", "2027-03-05"), at("17:00", "2027-03-05")];
    const { days } = deriveMonth({
      days: [
        { date: "2027-03-05", plan: dayShiftPlan, punches },
        { date: "2027-03-04", plan: dayShiftPlan, punches: [] },
      ],
      rules: RULES,
      nowMs: MARCH_NOW,
    });
    expect(days.map((d) => [d.date, d.status])).toEqual([["2027-03-04", "ABSENT"], ["2027-03-05", "PRESENT"]]);
  });
});

describe("deriveMonth - the cut-off between two consecutive shifts", () => {
  const NOW = clockOn("2027-03-10", "00:00");
  const punches = [at("18:05", "2027-03-03"), at("07:55", "2027-03-04"), at("09:00", "2027-03-04"), at("17:00", "2027-03-04")];

  it("a punch before the middle of the gap (between the night shift's end 08:00 and the next start 09:00 = 08:30) is the night shift's out, one after it is the next shift's in", () => {
    const { days } = deriveMonth({ days: [{ date: "2027-03-03", plan: NIGHT_SHIFT, punches }, { date: "2027-03-04", plan: DAY_SHIFT, punches }], rules: RULES, nowMs: NOW });
    expect(days[0].outMs).toBe(at("07:55", "2027-03-04"));
    expect(days[1].inMs).toBe(at("09:00", "2027-03-04"));
  });

  it("a punch at 08:20, after the night shift's end but before the middle of the gap, is still the night shift's out", () => {
    const list = [at("18:00", "2027-03-03"), at("08:20", "2027-03-04"), at("09:10", "2027-03-04"), at("17:00", "2027-03-04")];
    const { days } = deriveMonth({ days: [{ date: "2027-03-03", plan: NIGHT_SHIFT, punches: list }, { date: "2027-03-04", plan: DAY_SHIFT, punches: list }], rules: RULES, nowMs: NOW });
    expect(days[0]).toMatchObject({ status: "PRESENT" });
    expect(days[0].outMs).toBe(at("08:20", "2027-03-04"));
    expect(days[1]).toMatchObject({ status: "PRESENT_LATE_GRACE", lateMinutes: 10 });
  });

  it("with no shift the next day there is no cut-off: the night shift's search runs to the end of its own window", () => {
    const { days } = deriveMonth({ days: [{ date: "2027-03-03", plan: NIGHT_SHIFT, punches }], rules: RULES, nowMs: NOW });
    expect(days[0].outMs).toBe(at("09:00", "2027-03-04")); // the latest punch inside 08:00 + 240 minutes
  });

  it("two ordinary day shifts need no cut-off: each day keeps its own punches", () => {
    const list = [at("09:00", "2027-03-03"), at("17:00", "2027-03-03"), at("09:00", "2027-03-04"), at("17:00", "2027-03-04")];
    const { days } = deriveMonth({ days: [{ date: "2027-03-03", plan: DAY_SHIFT, punches: list }, { date: "2027-03-04", plan: DAY_SHIFT, punches: list }], rules: RULES, nowMs: NOW });
    expect(days.map((d) => d.status)).toEqual(["PRESENT", "PRESENT"]);
  });

  it("a day before an off day is not cut", () => {
    const { days } = deriveMonth({ days: [{ date: "2027-03-03", plan: NIGHT_SHIFT, punches }, { date: "2027-03-04", plan: { kind: "WEEKLY_OFF" }, punches }], rules: RULES, nowMs: NOW });
    expect(days[0].outMs).toBe(at("09:00", "2027-03-04"));
  });
});

// ---- Approved leave, half days and unauthorised absence ----

const CASUAL = { tenths: 10, name: "Casual leave", code: "CL", halfCode: "HCL", halfNoPunchCode: "HDCL" };
const HALF_CASUAL = { ...CASUAL, tenths: 5 };

describe("a day of approved leave", () => {
  it("a full day wins over the duty plan and the punches (which are still returned)", () => {
    const result = day({ plan: { kind: "WEEKLY_OFF" }, punches: [at("09:00"), at("17:00")], leave: CASUAL });
    expect(result).toMatchObject({ status: "ON_LEAVE", leaveCode: "CL", leaveName: "Casual leave", leaveTenths: 10, punchCount: 2, inMs: at("09:00"), outMs: at("17:00"), unauthorised: false, deductionDays: 0 });
  });

  it("a full day of leave shows before the day has come, and never as absent", () => {
    expect(day({ nowMs: clockOn("2027-03-01", "10:00"), leave: CASUAL })).toMatchObject({ status: "ON_LEAVE", leaveCode: "CL" });
    expect(day({ leave: CASUAL, punches: [] })).toMatchObject({ status: "ON_LEAVE", unauthorised: false });
  });

  it("half a day with punches is a half-day leave with no late, early or deduction, even when the person came 40 minutes after the shift start", () => {
    const result = day({ punches: [at("09:40"), at("17:00")], leave: HALF_CASUAL });
    expect(result).toMatchObject({ status: "HALF_LEAVE", leaveCode: "HCL", leaveTenths: 5, lateMinutes: 0, lateWithoutReason: false, earlyGoing: false, deductionDays: 0, inMs: at("09:40"), outMs: at("17:00") });
  });

  it("half a day with no punch reads HDCL once the day's window has closed, and is in progress before", () => {
    expect(day({ leave: HALF_CASUAL })).toMatchObject({ status: "HALF_LEAVE_NO_PUNCH", leaveCode: "HDCL", leaveTenths: 5 });
    expect(day({ leave: HALF_CASUAL, nowMs: at("12:00") }).status).toBe("IN_PROGRESS");
    expect(day({ leave: HALF_CASUAL, nowMs: at("08:00") }).status).toBe("FUTURE");
  });

  it("half a day on a day with no shift: any punch = half-day leave, no punch once the day is over = no punch, no punch yet = in progress", () => {
    const none = { kind: "NONE" };
    expect(day({ plan: none, punches: [at("10:00")], leave: HALF_CASUAL })).toMatchObject({ status: "HALF_LEAVE", leaveCode: "HCL" });
    expect(day({ plan: none, leave: HALF_CASUAL })).toMatchObject({ status: "HALF_LEAVE_NO_PUNCH", leaveCode: "HDCL" });
    expect(day({ plan: none, leave: HALF_CASUAL, nowMs: at("12:00") }).status).toBe("IN_PROGRESS");
  });

  it("a day with no leave is the old result with no leave fields set", () => {
    expect(day({ punches: [at("09:00"), at("17:00")] })).toMatchObject({ status: "PRESENT", leaveCode: null, leaveName: null, leaveTenths: 0, unauthorised: false, waitingLeave: false });
  });
});

describe("unauthorised absence", () => {
  const NOON = (date) => clockOn(date, "12:00");

  it("an absent day is still put-right-able on the deadline day (the day + 2) and unauthorised the day after", () => {
    expect(day({ nowMs: NOON("2027-03-05") })).toMatchObject({ status: "ABSENT", unauthorised: false });
    expect(day({ nowMs: NOON("2027-03-06") })).toMatchObject({ status: "ABSENT", unauthorised: true });
  });

  it("uses the rule's number of days (1 day: unauthorised from the 5th)", () => {
    expect(day({ rules: { ...RULES, regularizeWithinDays: 1 }, nowMs: NOON("2027-03-04") }).unauthorised).toBe(false);
    expect(day({ rules: { ...RULES, regularizeWithinDays: 1 }, nowMs: NOON("2027-03-05") }).unauthorised).toBe(true);
  });

  it("is never unauthorised while a leave application for the day is waiting", () => {
    expect(day({ nowMs: NOON("2027-03-20"), waitingLeave: true })).toMatchObject({ status: "ABSENT", unauthorised: false, waitingLeave: true });
  });

  it("a missed punch treated as an absence turns unauthorised too, but one that is only flagged never does", () => {
    expect(day({ punches: [at("09:00")], nowMs: NOON("2027-03-20") })).toMatchObject({ status: "MISSED_PUNCH", unauthorised: true });
    expect(day({ punches: [at("09:00")], nowMs: NOON("2027-03-20"), rules: { ...RULES, missedPunchTreatment: "FLAG_ONLY" } }).unauthorised).toBe(false);
  });

  it("a day worked is never unauthorised", () => {
    expect(day({ punches: [at("09:00"), at("17:00")], nowMs: NOON("2027-03-20") }).unauthorised).toBe(false);
  });
});

describe("deriveMonth with leave and unauthorised days", () => {
  it("counts leave days in tenths, a half-day leave as present, and the unauthorised days apart from all the absences", () => {
    const { days, summary } = deriveMonth({
      days: [
        { date: DATE, plan: DAY_SHIFT, punches: [], leave: CASUAL },
        { date: NEXT, plan: DAY_SHIFT, punches: [at("10:00", NEXT), at("17:00", NEXT)], leave: HALF_CASUAL },
      ],
      rules: RULES,
      nowMs: LATER,
    });
    expect(days.map((d) => d.status)).toEqual(["ON_LEAVE", "HALF_LEAVE"]);
    expect(summary).toMatchObject({ leaveTenths: 15, present: 1, absent: 0, unauthorised: 0 });
  });

  it("two absent days: the older one is unauthorised, the newer one is not yet", () => {
    const { days, summary } = deriveMonth({
      days: [{ date: DATE, plan: DAY_SHIFT, punches: [] }, { date: NEXT, plan: DAY_SHIFT, punches: [] }],
      rules: RULES,
      nowMs: clockOn("2027-03-06", "12:00"),
    });
    expect(days.map((d) => d.unauthorised)).toEqual([true, false]);
    expect(summary).toMatchObject({ absent: 2, unauthorised: 1 });
  });

  it("counts an unauthorised missed punch apart from the unauthorised absent days, and switches UA off for the master's examples", () => {
    const { summary } = deriveMonth({
      days: [{ date: DATE, plan: DAY_SHIFT, punches: [at("09:00")] }, { date: NEXT, plan: DAY_SHIFT, punches: [] }],
      rules: RULES,
      nowMs: clockOn("2027-03-20", "12:00"),
    });
    expect(summary).toMatchObject({ missedPunch: 1, absent: 1, unauthorised: 1, missedUnauthorised: 1 });
    expect(day({ nowMs: clockOn("2027-03-20", "12:00"), markUnauthorised: false }).unauthorised).toBe(false);
  });

  it("a waiting leave day is carried to the day and keeps it from being unauthorised", () => {
    const { days } = deriveMonth({ days: [{ date: DATE, plan: DAY_SHIFT, punches: [], waitingLeave: true }], rules: RULES, nowMs: clockOn("2027-03-20", "12:00") });
    expect(days[0]).toMatchObject({ status: "ABSENT", unauthorised: false, waitingLeave: true });
  });
});
