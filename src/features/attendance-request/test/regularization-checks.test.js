import { describe, expect, it } from "vitest";
import { REGULARIZATION_KINDS as KIND } from "@/features/attendance-request/constants/request-constants";
import { chooseMissedPunchKind, planRegularization } from "@/features/attendance-request/rules/regularization-checks";

const settings = { withinDays: 2, level1Max: 3, level2Max: 6, monthMax: 1, lockDay: 1, lockTime: "18:00" };
const at = (iso, time = "12:00") => Date.parse(`${iso}T${time}:00+05:30`);
const base = (over = {}) => ({
  today: "2027-03-20",
  nowMs: at("2027-03-20"),
  date: "2027-03-19",
  day: { status: "MISSED_PUNCH", waitingLeave: false },
  missing: "OUT",
  claimedIn: "",
  claimedOut: "17:00",
  reason: "Forgot to punch out",
  joinedOn: "2025-01-01",
  isHead: false,
  live: [],
  settings,
  ...over,
});
const plan = (over) => planRegularization(base(over));
const codes = (result) => result.errors.map((e) => e.code);

describe("chooseMissedPunchKind: the approval matrix", () => {
  const kind = (nth, monthNth = 1, isHead = false) => chooseMissedPunchKind({ nth, monthNth, isHead, level1Max: 3, level2Max: 6, monthMax: 1 });

  it("up to 3 a year: HOD and HR; 4 to 6: HOD, HR, IT and SMO; more than 6: and management", () => {
    expect([1, 2, 3].map((n) => kind(n))).toEqual([KIND.LEVEL1, KIND.LEVEL1, KIND.LEVEL1]);
    expect([4, 5, 6].map((n) => kind(n))).toEqual([KIND.LEVEL2, KIND.LEVEL2, KIND.LEVEL2]);
    expect([7, 8, 20].map((n) => kind(n))).toEqual([KIND.LEVEL3, KIND.LEVEL3, KIND.LEVEL3]);
  });

  it("a second request in one month adds management: a level-1 request gets the month chain, a longer chain already ends with management", () => {
    expect(kind(2, 2)).toBe(KIND.MONTH);
    expect(kind(3, 2)).toBe(KIND.MONTH);
    expect(kind(4, 2)).toBe(KIND.LEVEL3);
    expect(kind(6, 3)).toBe(KIND.LEVEL3);
    expect(kind(7, 1)).toBe(KIND.LEVEL3);
  });

  it("a head's own request: HR, IT and SMO (level 2) up to 6 a year, management beyond or for a second in a month", () => {
    expect(kind(1, 1, true)).toBe(KIND.LEVEL2);
    expect(kind(6, 1, true)).toBe(KIND.LEVEL2);
    expect(kind(7, 1, true)).toBe(KIND.LEVEL3);
    expect(kind(2, 2, true)).toBe(KIND.LEVEL3);
  });

  it("reads the limits from the settings, not from constants", () => {
    expect(chooseMissedPunchKind({ nth: 2, monthNth: 1, isHead: false, level1Max: 1, level2Max: 2, monthMax: 1 })).toBe(KIND.LEVEL2);
    expect(chooseMissedPunchKind({ nth: 3, monthNth: 1, isHead: false, level1Max: 1, level2Max: 2, monthMax: 1 })).toBe(KIND.LEVEL3);
    expect(chooseMissedPunchKind({ nth: 2, monthNth: 2, isHead: false, level1Max: 5, level2Max: 9, monthMax: 2 })).toBe(KIND.LEVEL1);
  });
});

describe("planRegularization: the day and the deadline", () => {
  it("accepts a missed-punch day inside the deadline, naming the deadline and the first request", () => {
    expect(plan()).toMatchObject({ errors: [], kind: KIND.LEVEL1, nth: 1, monthNth: 1, deadline: "2027-03-21" });
  });

  it("accepts an absent day too (both punches forgotten)", () => {
    expect(codes(plan({ day: { status: "ABSENT", waitingLeave: false }, missing: "BOTH", claimedIn: "09:00" }))).toEqual([]);
  });

  it("the deadline day is allowed and the day after is refused, naming the last day", () => {
    expect(codes(plan({ date: "2027-03-18", today: "2027-03-20", nowMs: at("2027-03-20") }))).toEqual([]);
    const late = plan({ date: "2027-03-18", today: "2027-03-21", nowMs: at("2027-03-21") });
    expect(codes(late)).toEqual(["TOO_LATE"]);
    expect(late.errors[0].message).toBe("The last day to ask for 18-03-2027 was 20-03-2027.");
  });

  it("a shift on the 31st can be asked for until the 1st (the earlier of 2 days and the 1st), and the 2nd is too late", () => {
    expect(codes(plan({ date: "2027-03-31", today: "2027-04-01", nowMs: at("2027-04-01", "10:00") }))).toEqual([]);
    expect(codes(plan({ date: "2027-03-31", today: "2027-04-02", nowMs: at("2027-04-02") }))).toEqual(["TOO_LATE"]);
  });

  it("the same at a year end", () => {
    expect(codes(plan({ date: "2027-12-31", today: "2028-01-01", nowMs: at("2028-01-01", "09:00") }))).toEqual([]);
    expect(codes(plan({ date: "2027-12-31", today: "2028-01-02", nowMs: at("2028-01-02") }))).toEqual(["TOO_LATE"]);
  });

  it("the lock: on the 1st of the next month after 18:00 the previous month takes no more requests", () => {
    expect(codes(plan({ date: "2027-03-31", today: "2027-04-01", nowMs: at("2027-04-01", "17:59") }))).toEqual([]);
    const locked = plan({ date: "2027-03-31", today: "2027-04-01", nowMs: at("2027-04-01", "18:00") });
    expect(codes(locked)).toEqual(["AFTER_LOCK"]);
    expect(locked.errors[0].message).toContain("March 2027");
  });

  it("the deadline follows the setting (a 4-day window)", () => {
    expect(codes(plan({ date: "2027-03-10", today: "2027-03-14", nowMs: at("2027-03-14"), settings: { ...settings, withinDays: 4 } }))).toEqual([]);
    expect(codes(plan({ date: "2027-03-10", today: "2027-03-14", nowMs: at("2027-03-14") }))).toEqual(["TOO_LATE"]);
  });
});

describe("planRegularization: which days may be regularised", () => {
  it("refuses a day that reads present, on leave, in progress, upcoming or off", () => {
    for (const status of ["PRESENT", "PRESENT_LATE_GRACE", "LATE_NO_REASON", "ON_LEAVE", "HALF_LEAVE", "IN_PROGRESS", "FUTURE", "WEEK_OFF", "HOLIDAY", "NOT_ROSTERED"]) {
      expect(codes(plan({ day: { status, waitingLeave: false } })), status).toEqual(["NOT_A_MISSED_PUNCH"]);
    }
  });

  it("refuses a day with a leave application waiting, whatever it reads", () => {
    expect(codes(plan({ day: { status: "ABSENT", waitingLeave: true } }))).toEqual(["LEAVE_WAITING"]);
  });

  it("refuses a day that already has a live request and a day before the person joined", () => {
    expect(codes(plan({ live: [{ date: "2027-03-19" }] }))).toContain("ALREADY_ASKED");
    expect(codes(plan({ joinedOn: "2027-03-20" }))).toContain("BEFORE_JOINING");
  });
});

describe("planRegularization: what is asked", () => {
  it("each missed punch needs its time (HH:MM), and BOTH needs both", () => {
    expect(codes(plan({ missing: "OUT", claimedOut: "" }))).toEqual(["CLAIMED_OUT"]);
    expect(codes(plan({ missing: "IN", claimedIn: "" }))).toEqual(["CLAIMED_IN"]);
    expect(codes(plan({ missing: "IN", claimedIn: "9:00" }))).toEqual(["CLAIMED_IN"]);
    expect(codes(plan({ missing: "BOTH", claimedIn: "09:00", claimedOut: "" }))).toEqual(["CLAIMED_OUT"]);
    expect(codes(plan({ missing: "BOTH", claimedIn: "", claimedOut: "" }))).toEqual(["CLAIMED_IN", "CLAIMED_OUT"]);
    expect(codes(plan({ missing: "BOTH", claimedIn: "09:00", claimedOut: "23:59" }))).toEqual([]);
    expect(codes(plan({ missing: "OUT", claimedOut: "24:00" }))).toEqual(["CLAIMED_OUT"]);
  });

  it("an unknown 'missing' is refused", () => {
    expect(codes(plan({ missing: "NEITHER" }))).toContain("MISSING");
    expect(codes(plan({ missing: undefined }))).toContain("MISSING");
  });

  it("the reason is 3 to 500 characters", () => {
    expect(codes(plan({ reason: "ab" }))).toEqual(["REASON"]);
    expect(codes(plan({ reason: "   " }))).toEqual(["REASON"]);
    expect(codes(plan({ reason: "x".repeat(501) }))).toEqual(["REASON"]);
    expect(codes(plan({ reason: "x".repeat(500) }))).toEqual([]);
  });
});

describe("planRegularization: counting and the chain", () => {
  const liveOf = (count, startDay = 1) => Array.from({ length: count }, (_, i) => ({ date: `2026-${String(4 + Math.floor(i / 2)).padStart(2, "0")}-${String(startDay + (i % 2) * 10).padStart(2, "0")}` }));

  it("the 3rd request is still level 1, the 4th is level 2, the 6th is level 2, the 7th is level 3", () => {
    const joinedOn = "2026-04-01"; // the employee year is 1 April 2026 to 31 March 2027
    const kind = (count) => plan({ joinedOn, live: liveOf(count) }).kind;
    expect(kind(2)).toBe(KIND.LEVEL1);
    expect(kind(3)).toBe(KIND.LEVEL2);
    expect(kind(5)).toBe(KIND.LEVEL2);
    expect(kind(6)).toBe(KIND.LEVEL3);
    expect(plan({ joinedOn, live: liveOf(2) }).nth).toBe(3);
  });

  it("a request before the joining anniversary belongs to the old year: the new year starts the count again", () => {
    const joinedOn = "2025-03-20"; // the year runs 20 March to 19 March
    const old = plan({ joinedOn, date: "2027-03-19", today: "2027-03-20", nowMs: at("2027-03-20"), live: liveOf(0).concat([{ date: "2026-05-05" }, { date: "2026-06-05" }, { date: "2026-07-05" }]) });
    expect(old.nth).toBe(4);
    expect(old.period).toEqual({ from: "2026-03-20", to: "2027-03-19" });
    const fresh = plan({ joinedOn, date: "2027-03-20", today: "2027-03-20", nowMs: at("2027-03-20"), live: [{ date: "2026-05-05" }, { date: "2026-06-05" }, { date: "2026-07-05" }] });
    expect(fresh.nth).toBe(1);
  });

  it("a second request in the same calendar month is the month chain; a second in another month is not", () => {
    expect(plan({ live: [{ date: "2027-03-02" }] })).toMatchObject({ nth: 2, monthNth: 2, kind: KIND.MONTH });
    expect(plan({ live: [{ date: "2027-02-26" }] })).toMatchObject({ nth: 2, monthNth: 1, kind: KIND.LEVEL1 });
  });

  it("a head's own request goes to the chain without the head's step, and the month setting is respected", () => {
    expect(plan({ isHead: true }).kind).toBe(KIND.LEVEL2);
    expect(plan({ live: [{ date: "2027-03-02" }], settings: { ...settings, monthMax: 2 } }).kind).toBe(KIND.LEVEL1);
  });
});
