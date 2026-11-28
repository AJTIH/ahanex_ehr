import { describe, expect, it } from "vitest";
import { chooseOneHourKind, clockText, permittedHour, planOneHour } from "@/features/attendance-request/rules/one-hour-checks";

const settings = { perYear: 6, perMonth: 1, lockDay: 1, lockTime: "18:00" };
const at = (iso, time = "12:00") => Date.parse(`${iso}T${time}:00+05:30`);
const base = (over = {}) => ({
  today: "2027-03-20",
  nowMs: at("2027-03-20"),
  date: "2027-03-22",
  dayKind: "WORK",
  shift: { endTime: "17:00", crossesMidnight: false },
  hasLeave: false,
  reason: "Family matter",
  joinedOn: "2025-01-01",
  live: [],
  settings,
  ...over,
});
const plan = (over) => planOneHour(base(over));
const codes = (result) => result.errors.map((e) => e.code);

describe("permittedHour: the last hour of the shift", () => {
  it("is the 60 minutes before the shift end", () => {
    expect(permittedHour("17:00")).toMatchObject({ from: "16:00", to: "17:00", fromMinutes: 960 });
    expect(permittedHour("14:30")).toMatchObject({ from: "13:30", to: "14:30" });
  });

  it("works for a night shift that ends the next morning, and for one that ends just after midnight", () => {
    expect(permittedHour("07:00", true)).toMatchObject({ from: "06:00", to: "07:00", fromMinutes: 1800 });
    expect(permittedHour("00:30", true)).toMatchObject({ from: "23:30", to: "00:30", fromMinutes: 1410 });
  });

  it("clockText wraps past midnight", () => {
    expect(clockText(1500)).toBe("01:00");
    expect(clockText(-30)).toBe("23:30");
  });
});

describe("planOneHour: the day", () => {
  it("accepts a future working day and gives the permitted hour and the first request", () => {
    expect(plan()).toMatchObject({ errors: [], nth: 1, monthNth: 1, shiftEnd: "17:00", permittedFrom: "16:00", permittedTo: "17:00" });
  });

  it("a night shift's permitted hour is the last hour before it ends", () => {
    expect(plan({ shift: { endTime: "07:00", crossesMidnight: true } })).toMatchObject({ errors: [], permittedFrom: "06:00", permittedTo: "07:00", shiftEnd: "07:00" });
  });

  it("a day that has passed is refused", () => {
    const result = plan({ date: "2027-03-19" });
    expect(codes(result)).toEqual(["PAST_DAY"]);
    expect(result.errors[0].message).toContain("needs approval before the day");
  });

  it("today is allowed until the permitted hour begins, and not from that minute", () => {
    expect(codes(plan({ date: "2027-03-20", nowMs: at("2027-03-20", "15:59") }))).toEqual([]);
    const begun = plan({ date: "2027-03-20", nowMs: at("2027-03-20", "16:00") });
    expect(codes(begun)).toEqual(["HOUR_BEGUN"]);
    expect(begun.errors[0].message).toContain("4:00 PM to 5:00 PM");
  });

  it("today on a night shift: the hour begins at 06:00 the next morning, so the evening before is still fine", () => {
    expect(codes(plan({ date: "2027-03-20", shift: { endTime: "07:00", crossesMidnight: true }, nowMs: at("2027-03-20", "23:00") }))).toEqual([]);
  });

  it("a holiday, a weekly off, another off day and a day with no published shift are refused, each in its own words", () => {
    expect(plan({ dayKind: "HOLIDAY", shift: null }).errors[0].message).toContain("holiday");
    expect(plan({ dayKind: "WEEKLY_OFF", shift: null }).errors[0].message).toContain("day off");
    expect(plan({ dayKind: "OTHER_OFF", shift: null }).errors[0].message).toContain("day off");
    expect(codes(plan({ dayKind: "NONE", shift: null }))).toEqual(["NO_SHIFT"]);
    expect(codes(plan({ dayKind: "WORK", shift: null }))).toEqual(["NO_SHIFT"]);
  });

  it("a day with leave is refused; a day before joining is refused", () => {
    expect(codes(plan({ hasLeave: true }))).toEqual(["HAS_LEAVE"]);
    expect(codes(plan({ joinedOn: "2027-04-01" }))).toContain("BEFORE_JOINING");
  });

  it("a day that already has a live permission is refused", () => {
    expect(codes(plan({ live: [{ date: "2027-03-22" }] }))).toContain("ALREADY_ASKED");
  });

  it("a month that is already locked is refused", () => {
    // The permission is for a day in March; 18:00 on 1 April locks March. (A past day is refused first, so use a clock before the day.)
    expect(codes(plan({ date: "2027-03-31", nowMs: at("2027-04-01", "18:00"), today: "2027-03-30" }))).toContain("AFTER_LOCK");
  });
});

describe("planOneHour: the limits", () => {
  const liveOf = (count) => Array.from({ length: count }, (_, i) => ({ date: `2026-${String(4 + i).padStart(2, "0")}-10` })); // one a month, April 2026 onward

  it("up to the yearly limit is allowed and the next is refused, naming the year of service", () => {
    const joinedOn = "2026-04-01"; // the year runs 1 April 2026 to 31 March 2027
    expect(plan({ joinedOn, live: liveOf(5) })).toMatchObject({ errors: [], nth: 6 });
    const seventh = plan({ joinedOn, live: liveOf(6) });
    expect(codes(seventh)).toEqual(["YEAR_LIMIT"]);
    expect(seventh.errors[0].message).toBe("You have already used 6 of 6 one-hour permissions in this year of service (01-04-2026 to 31-03-2027).");
  });

  it("the yearly limit comes from the setting", () => {
    expect(codes(plan({ joinedOn: "2026-04-01", live: liveOf(2), settings: { ...settings, perYear: 2 } }))).toEqual(["YEAR_LIMIT"]);
    expect(codes(plan({ joinedOn: "2026-04-01", live: liveOf(1), settings: { ...settings, perYear: 2 } }))).toEqual([]);
  });

  it("only one in a calendar month: a second is refused, unless the setting allows more", () => {
    const sameMonth = [{ date: "2027-03-02" }];
    const second = plan({ live: sameMonth });
    expect(codes(second)).toEqual(["MONTH_LIMIT"]);
    expect(second.errors[0].message).toContain("March 2027");
    expect(codes(plan({ live: sameMonth, settings: { ...settings, perMonth: 2 } }))).toEqual([]);
    expect(codes(plan({ live: [{ date: "2027-02-26" }] }))).toEqual([]);
  });

  it("a month that straddles two years of service is limited by the calendar month", () => {
    // joined 15 Aug: the 10th of August is the old year, the 20th the new one; both are in August.
    expect(codes(plan({ joinedOn: "2025-08-15", date: "2027-08-20", today: "2027-08-01", nowMs: at("2027-08-01"), live: [{ date: "2027-08-10" }] }))).toEqual(["MONTH_LIMIT"]);
  });

  it("a yearly limit of 0 means not allowed at all", () => {
    expect(codes(plan({ settings: { ...settings, perYear: 0 } }))).toEqual(["NOT_ALLOWED"]);
  });

  it("the reason is 3 to 500 characters", () => {
    expect(codes(plan({ reason: "no" }))).toEqual(["REASON"]);
    expect(codes(plan({ reason: "x".repeat(501) }))).toEqual(["REASON"]);
    expect(codes(plan({ reason: "x".repeat(500) }))).toEqual([]);
  });
});

describe("chooseOneHourKind", () => {
  it("is the ordinary kind for an employee and the head-of-department kind for a head, whose own request cannot go to their own incharge or to themself", () => {
    expect(chooseOneHourKind(false)).toBe("ONE_HOUR");
    expect(chooseOneHourKind(true)).toBe("ONE_HOUR_HEAD");
  });
});
