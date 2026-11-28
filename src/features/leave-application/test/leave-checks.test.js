import { describe, expect, it } from "vitest";
import { datesBetween } from "@/features/leave-application/rules/leave-days";
import { firstOfNextMonth, lockInstant, planLeave } from "@/features/leave-application/rules/leave-checks";

// Ids: 1 casual, 2 annual, 3 leave without pay, 4 sick, 5 maternity. 2027-03-15 is a Monday (13 and 14 are the weekend before it, 19 a Friday, 20 a Saturday).
const CL = 1;
const AL = 2;
const LWP = 3;
const SL = 4;
const ML = 5;
const work = (from, to) => new Map(datesBetween(from, to).map((d) => [d, "WORK"]));
const type = (patch = {}) => ({ id: CL, code: "CL", isActive: true, halfDayAllowed: true, genderRestriction: "ANY", doctorsOnly: false, exemptFromDayLimits: false, requiresDirector: false, ...patch });
const existing = (patch = {}) => ({ liveDates: new Set(), adjoining: [], windowRows: [], pendingByType: new Map(), balanceByType: new Map([[CL, 100]]), hasLedgerByType: new Set(), lastSickDate: null, ...patch });
const settings = (patch = {}) => ({ maxConsecutive: 5, maxConsecutiveEnabled: true, directorAbove: 4, directorEnabled: true, windowDays: 30, windowMax: 4, windowEnabled: true, lockDay: 1, lockTime: "18:00", ...patch });
const plan = (patch = {}) => {
  const from = patch.from ?? "2027-03-15";
  const to = patch.to ?? from;
  return planLeave({
    today: "2027-03-10",
    nowIso: "2027-03-10T06:00:00.000Z",
    from,
    to,
    session: "FULL",
    type: type(),
    rule: { creditMode: "MONTHLY", daysPerYear: 12, minServiceMonths: 0 },
    person: { gender: "FEMALE", isDoctor: false, serviceMonths: 24 },
    holidays: new Map(),
    roster: work(from, to),
    existing: existing(),
    codes: { casual: CL, annual: AL, lwp: LWP, sick: SL },
    settings: settings(),
    ...patch,
  });
};
const codes = (result) => result.errors.map((e) => e.code);

describe("a plain request", () => {
  it("one casual day with balance has no error, no flag and no Director", () => {
    const result = plan();
    expect(result.errors).toEqual([]);
    expect(result).toMatchObject({ leaveDays: 10, run: 10, flags: [], needsDirector: false, conversion: null });
    expect([...result.perType]).toEqual([[CL, 10]]);
  });

  it("refuses an end date before the start and a range of more than a year", () => {
    expect(codes(plan({ from: "2027-03-15", to: "2027-03-14", roster: new Map() }))).toEqual(["BAD_DATES"]);
    expect(codes(plan({ from: "2027-03-15", to: "2028-03-16", roster: new Map() }))).toEqual(["BAD_DATES"]);
  });

  it("refuses two holidays only: there is no leave to take", () => {
    const holidays = new Map([["2027-03-15", { id: 1, name: "A" }], ["2027-03-16", { id: 2, name: "B" }]]);
    expect(codes(plan({ to: "2027-03-16", holidays }))).toEqual(["NO_LEAVE_DAYS"]);
  });

  it("refuses a day that already has leave", () => {
    expect(codes(plan({ existing: existing({ liveDates: new Set(["2027-03-15"]) }) }))).toEqual(["OVERLAP"]);
  });
});

describe("who may take it", () => {
  it("refuses an inactive type, a category with no rule, too little service, the wrong or an unrecorded gender, and a non-doctor", () => {
    expect(codes(plan({ type: type({ isActive: false }) }))).toContain("TYPE_INACTIVE");
    expect(codes(plan({ rule: null }))).toContain("NOT_ALLOWED");
    expect(codes(plan({ rule: { creditMode: "MONTHLY", daysPerYear: 12, minServiceMonths: 12 }, person: { gender: "FEMALE", isDoctor: false, serviceMonths: 6 } }))).toContain("MIN_SERVICE");
    expect(codes(plan({ type: type({ genderRestriction: "FEMALE" }), person: { gender: "MALE", isDoctor: false, serviceMonths: 24 } }))).toContain("GENDER");
    const unknown = plan({ type: type({ genderRestriction: "FEMALE" }), person: { gender: null, isDoctor: false, serviceMonths: 24 } });
    expect(unknown.errors.find((e) => e.code === "GENDER").message).toBe("Gender is not recorded on the profile - ask HR.");
    expect(codes(plan({ type: type({ doctorsOnly: true }) }))).toContain("DOCTORS_ONLY");
    expect(codes(plan({ type: type({ doctorsOnly: true }), person: { gender: "FEMALE", isDoctor: true, serviceMonths: 24 } }))).not.toContain("DOCTORS_ONLY");
  });

  it("allows a half day only on one day of a type that allows it", () => {
    expect(plan({ session: "FIRST_HALF" })).toMatchObject({ leaveDays: 5, errors: [] });
    expect(codes(plan({ to: "2027-03-16", session: "FIRST_HALF" }))).toEqual(["HALF_DAY"]);
    expect(codes(plan({ session: "FIRST_HALF", type: type({ halfDayAllowed: false }) }))).toEqual(["HALF_DAY"]);
  });
});

describe("the stretch, the Director and the limits", () => {
  const days = (n) => plan({ to: `2027-03-${String(14 + n).padStart(2, "0")}` });

  it("4 days: no flag; 5 days: allowed with the Director (and over the 4-days window); 6 days: refused", () => {
    expect(days(4)).toMatchObject({ errors: [], flags: [], needsDirector: false, run: 40 });
    expect(days(5)).toMatchObject({ errors: [], flags: ["OVER_DIRECTOR_DAYS", "OVER_WINDOW"], needsDirector: true, run: 50 });
    expect(codes(days(6))).toEqual(["MAX_CONSECUTIVE"]);
  });

  it("ignores a rule whose switch is off", () => {
    expect(codes(plan({ to: "2027-03-20", roster: work("2027-03-15", "2027-03-20"), settings: settings({ maxConsecutiveEnabled: false }) }))).toEqual([]);
    expect(plan({ to: "2027-03-19", settings: settings({ directorEnabled: false }) }).flags).toEqual(["OVER_WINDOW"]);
    expect(plan({ to: "2027-03-19", settings: settings({ directorEnabled: false, windowEnabled: false }) }).flags).toEqual([]);
  });

  it("a type marked exempt is neither counted nor limited, and never adds the Director by length", () => {
    const result = plan({ to: "2027-03-26", type: type({ id: ML, code: "ML", exemptFromDayLimits: true }), rule: { creditMode: "PER_OCCASION", daysPerYear: 180, minServiceMonths: 0 }, roster: work("2027-03-15", "2027-03-26") });
    expect(result).toMatchObject({ errors: [], run: 0, flags: [], needsDirector: false, leaveDays: 120 });
  });

  it("a type that requires the Director always adds the step, even when exempt", () => {
    const result = plan({ type: type({ requiresDirector: true, exemptFromDayLimits: true }) });
    expect(result).toMatchObject({ flags: ["DIRECTOR_TYPE"], needsDirector: true });
  });

  it("counts applications next to it when only days off lie between, and not when a working day does", () => {
    const base = { roster: new Map([["2027-03-13", "WEEKLY_OFF"], ["2027-03-14", "WEEKLY_OFF"], ["2027-03-15", "WORK"]]) };
    const joined = plan({ ...base, existing: existing({ adjoining: [{ from: "2027-03-11", to: "2027-03-12", tenths: 20, exempt: false }, { from: "2027-03-16", to: "2027-03-18", tenths: 30, exempt: false }] }) });
    expect(joined.run).toBe(60);
    expect(codes(joined)).toEqual(["MAX_CONSECUTIVE"]);
    expect(joined.errors[0].message).toContain("6.0");
    const apart = plan({ roster: new Map([["2027-03-13", "WORK"], ["2027-03-14", "WEEKLY_OFF"], ["2027-03-15", "WORK"]]), existing: existing({ adjoining: [{ from: "2027-03-11", to: "2027-03-12", tenths: 20, exempt: false }] }) });
    expect(apart.run).toBe(10);
    const exemptNeighbour = plan({ ...base, existing: existing({ adjoining: [{ from: "2027-03-11", to: "2027-03-12", tenths: 20, exempt: true }] }) });
    expect(exemptNeighbour.run).toBe(10);
  });

  it("flags more leave than the window allows (4 days in 30), and ignores the rule when it is off or the type is exempt", () => {
    const rows = (n) => Array.from({ length: n }, (_, i) => ({ date: `2027-03-0${i + 1}`, tenths: 10 }));
    expect(plan({ existing: existing({ windowRows: rows(3) }) }).flags).toEqual([]); // 3 + 1 = 4 days
    expect(plan({ existing: existing({ windowRows: rows(4) }) }).flags).toEqual(["OVER_WINDOW"]); // 4 + 1 = 5 days
    expect(plan({ existing: existing({ windowRows: rows(4) }), settings: settings({ windowEnabled: false }) }).flags).toEqual([]);
    expect(plan({ existing: existing({ windowRows: rows(4) }), type: type({ exemptFromDayLimits: true }) }).flags).toEqual([]);
  });
});

describe("late, provisional and the attendance lock", () => {
  const past = (patch = {}) => plan({ from: "2027-03-08", to: "2027-03-08", roster: work("2027-03-08", "2027-03-08"), ...patch });

  it("a leave already taken is provisional; it is late only after the day after resuming (or the 1st of the next month, whichever is earlier)", () => {
    expect(past().flags).toEqual(["PROVISIONAL"]); // today 10 March, deadline 10 March
    expect(past({ today: "2027-03-11" }).flags).toEqual(["LATE", "PROVISIONAL"]);
    expect(plan({ from: "2027-03-31", to: "2027-03-31", today: "2027-04-01", roster: work("2027-03-31", "2027-03-31"), nowIso: "2027-04-01T06:00:00.000Z" }).flags).toEqual(["PROVISIONAL"]); // deadline 1 April
    expect(plan({ from: "2027-03-31", to: "2027-03-31", today: "2027-04-02", roster: work("2027-03-31", "2027-03-31"), nowIso: "2027-04-02T06:00:00.000Z" }).flags).toEqual(["LATE", "PROVISIONAL"]);
  });

  it("a late application goes to the Director; a provisional one does not by itself", () => {
    expect(past().needsDirector).toBe(false);
    expect(past({ today: "2027-03-11" }).needsDirector).toBe(true);
  });

  it("works out the lock instant and the first of the next month", () => {
    expect(firstOfNextMonth("2027-12-20")).toBe("2028-01-01");
    expect(lockInstant("2027-02-26", 1, "18:00")).toBe(Date.parse("2027-03-01T12:30:00.000Z"));
  });

  it("refuses leave in a month whose attendance is locked, at the minute it locks and not before", () => {
    const february = { from: "2027-02-26", to: "2027-02-26", roster: work("2027-02-26", "2027-02-26"), today: "2027-03-01" };
    expect(codes(plan({ ...february, nowIso: "2027-03-01T12:29:59.000Z" }))).not.toContain("AFTER_LOCK"); // 17:59:59 on the 1st
    expect(codes(plan({ ...february, nowIso: "2027-03-01T12:30:00.000Z" }))).toContain("AFTER_LOCK"); // 18:00 on the 1st
    expect(plan({ ...february, nowIso: "2027-03-01T12:30:00.000Z" }).errors.find((e) => e.code === "AFTER_LOCK").message).toContain("February 2027");
  });
});

describe("balance, leave without pay, maternity and the sick certificate", () => {
  it("refuses more days than the balance after pending applications, saying how many are left", () => {
    const result = plan({ to: "2027-03-16", existing: existing({ balanceByType: new Map([[CL, 30]]), pendingByType: new Map([[CL, 20]]) }) });
    expect(codes(result)).toEqual(["BALANCE"]);
    expect(result.errors[0].message).toBe("You have 1.0 days of CL left; this leave needs 2.0.");
  });

  it("checks a no-quota type only when the employee has ledger rows for it", () => {
    const none = { creditMode: "NONE", daysPerYear: 0, minServiceMonths: 0 };
    expect(codes(plan({ rule: none, existing: existing({ balanceByType: new Map() }) }))).toEqual([]);
    expect(codes(plan({ rule: none, existing: existing({ balanceByType: new Map(), hasLedgerByType: new Set([CL]) }) }))).toEqual(["BALANCE"]);
  });

  it("counts every calendar day of a per-occasion leave (maternity): holidays and weekly offs inside it are part of the leave and nothing is 'not rostered'", () => {
    const maternity = { type: type({ id: ML, code: "ML", exemptFromDayLimits: true }), rule: { creditMode: "PER_OCCASION", daysPerYear: 180, minServiceMonths: 0 } };
    const holidays = new Map([["2027-03-16", { id: 1, name: "Fest" }]]);
    const roster = new Map([["2027-03-20", "WEEKLY_OFF"], ["2027-03-21", "WEEKLY_OFF"]]);
    const result = plan({ ...maternity, from: "2027-03-15", to: "2027-03-21", holidays, roster });
    expect(result).toMatchObject({ errors: [], leaveDays: 70, flags: [] });
    expect(result.days.every((d) => d.kind === "LEAVE" && d.leaveTypeId === ML)).toBe(true);
    // the same range for an ordinary type does not count the holiday or the weekly offs
    expect(plan({ from: "2027-03-15", to: "2027-03-21", holidays, roster: new Map([...roster, ...work("2027-03-15", "2027-03-19")]), settings: settings({ maxConsecutiveEnabled: false }) }).leaveDays).toBe(40);
  });

  it("limits maternity to its days per occasion (180)", () => {
    const maternity = { type: type({ id: ML, code: "ML", exemptFromDayLimits: true }), rule: { creditMode: "PER_OCCASION", daysPerYear: 180, minServiceMonths: 0 }, roster: new Map() };
    expect(codes(plan({ ...maternity, from: "2027-03-15", to: "2027-09-11" }))).toEqual(["OCCASION_MAX"]); // 181 days
    expect(codes(plan({ ...maternity, from: "2027-03-15", to: "2027-09-10" }))).toEqual([]); // 180 days
  });

  it("refuses leave without pay while casual or annual leave is left", () => {
    const lwp = { type: type({ id: LWP, code: "LWP" }), rule: { creditMode: "MONTHLY", daysPerYear: 12, minServiceMonths: 0 } };
    expect(codes(plan({ ...lwp, existing: existing({ balanceByType: new Map([[CL, 20], [LWP, 100]]) }) }))).toEqual(["LWP_FIRST"]);
    expect(codes(plan({ ...lwp, existing: existing({ balanceByType: new Map([[CL, 0], [AL, 0], [LWP, 100]]) }) }))).toEqual([]);
  });

  it("flags a second sick leave within 30 days of the last one", () => {
    const sick = { type: type({ id: SL, code: "SL" }), rule: { creditMode: "MONTHLY", daysPerYear: 12, minServiceMonths: 0 } };
    const balance = new Map([[SL, 100]]);
    expect(plan({ ...sick, existing: existing({ balanceByType: balance, lastSickDate: "2027-03-01" }) }).flags).toEqual(["CERTIFICATE_REQUIRED"]);
    expect(plan({ ...sick, existing: existing({ balanceByType: balance, lastSickDate: "2027-02-01" }) }).flags).toEqual([]);
    expect(plan({ existing: existing({ lastSickDate: "2027-03-01" }) }).flags).toEqual([]); // not a sick leave
  });
});

describe("casual leave counted as annual leave (policy p. 31-32)", () => {
  const withAnnual = (annual, patch = {}) => plan({ existing: existing({ balanceByType: new Map([[CL, 100], [AL, annual]]) }), ...patch });

  it("one casual day with working days either side stays casual", () => {
    const result = withAnnual(50, { roster: work("2027-03-14", "2027-03-16") });
    expect(result.conversion).toBeNull();
    expect([...result.perType]).toEqual([[CL, 10]]);
  });

  it("two casual days while annual leave is left count as annual leave", () => {
    const result = withAnnual(50, { to: "2027-03-16", roster: work("2027-03-14", "2027-03-17") });
    expect(result.conversion).toEqual({ fromTypeId: CL, toTypeId: AL, tenths: 20 });
    expect([...result.perType]).toEqual([[AL, 20]]);
  });

  it("a casual Friday before the weekly off counts as annual, and only the casual day converts", () => {
    const roster = new Map([["2027-03-18", "WORK"], ["2027-03-19", "WORK"], ["2027-03-20", "WEEKLY_OFF"]]);
    const result = withAnnual(50, { from: "2027-03-19", to: "2027-03-19", roster });
    expect([...result.perType]).toEqual([[AL, 10]]);
  });

  it("a holiday inside the range is not converted, only the casual days around it", () => {
    const holidays = new Map([["2027-03-16", { id: 1, name: "Fest" }]]);
    const result = withAnnual(30, { to: "2027-03-17", holidays, roster: work("2027-03-15", "2027-03-17") });
    expect(result.conversion.tenths).toBe(20);
    expect(result.days.map((d) => [d.date, d.leaveTypeId])).toEqual([["2027-03-15", AL], ["2027-03-16", null], ["2027-03-17", AL]]);
  });

  it("converts only as many days as annual leave is left (1.0 annual, 3 casual days: 1 annual and 2 casual)", () => {
    const result = withAnnual(10, { to: "2027-03-17", roster: work("2027-03-14", "2027-03-18") });
    expect([...result.perType].sort()).toEqual([[CL, 20], [AL, 10]].sort());
    expect(result.conversion.tenths).toBe(10);
    expect(result.days.map((d) => d.leaveTypeId)).toEqual([AL, CL, CL]);
  });

  it("does not convert when no annual leave is left, or when pending applications use it up", () => {
    expect(withAnnual(0, { to: "2027-03-16", roster: work("2027-03-15", "2027-03-16") }).conversion).toBeNull();
    const reserved = plan({ to: "2027-03-16", existing: existing({ balanceByType: new Map([[CL, 100], [AL, 20]]), pendingByType: new Map([[AL, 20]]) }) });
    expect(reserved.conversion).toBeNull();
  });
});

describe("needsDirector", () => {
  it("is true for the Director type, a long leave or a late application, and false for the flags that only inform", () => {
    expect(plan({ type: type({ requiresDirector: true }) }).needsDirector).toBe(true);
    expect(plan({ to: "2027-03-19" }).needsDirector).toBe(true);
    expect(plan({ roster: new Map() }).flags).toEqual(["ROSTER_MISSING"]);
    expect(plan({ roster: new Map() }).needsDirector).toBe(false);
    expect(plan({ existing: existing({ windowRows: Array.from({ length: 4 }, (_, i) => ({ date: `2027-03-0${i + 1}`, tenths: 10 })) }) }).needsDirector).toBe(false);
  });
});
