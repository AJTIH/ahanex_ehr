import { describe, expect, it } from "vitest";
import { isLocked, lockInstant } from "../rules/lock";

const DEFAULT = { lockDay: 1, lockTime: "18:00" };

describe("roster lock instant (Asia/Kolkata)", () => {
  it("locks April at 18:00 IST on 1 May, which is 12:30 UTC", () => {
    expect(lockInstant("2027-04-01", DEFAULT).toISOString()).toBe("2027-05-01T12:30:00.000Z");
  });

  it("rolls December into January of the next year", () => {
    expect(lockInstant("2027-12-01", DEFAULT).toISOString()).toBe("2028-01-01T12:30:00.000Z");
  });

  it("clamps a lock day past the length of the following month", () => {
    // Month 2027-02 locks in March (31 days): day 31 stays. Month 2027-03 locks in April (30 days): day 31 becomes 30.
    expect(lockInstant("2027-02-01", { lockDay: 31, lockTime: "18:00" }).toISOString()).toBe("2027-03-31T12:30:00.000Z");
    expect(lockInstant("2027-03-01", { lockDay: 31, lockTime: "18:00" }).toISOString()).toBe("2027-04-30T12:30:00.000Z");
    expect(lockInstant("2027-01-01", { lockDay: 31, lockTime: "09:15" }).toISOString()).toBe("2027-02-28T03:45:00.000Z");
  });

  it("is not locked one second before the instant and locked at it", () => {
    expect(isLocked("2027-04-01", new Date("2027-05-01T12:29:59Z"), DEFAULT)).toBe(false);
    expect(isLocked("2027-04-01", new Date("2027-05-01T12:30:00Z"), DEFAULT)).toBe(true);
  });

  it("is not locked at 23:59 IST on the last day of the month, and never before the month ends", () => {
    expect(isLocked("2027-04-01", new Date("2027-04-30T18:29:00Z"), DEFAULT)).toBe(false);
    expect(isLocked("2027-04-01", new Date("2027-04-10T00:00:00Z"), DEFAULT)).toBe(false);
  });

  it("uses IST, not UTC, for early and late lock times", () => {
    // 23:30 IST on the 1st is 18:00 UTC the same day.
    expect(lockInstant("2027-04-01", { lockDay: 1, lockTime: "23:30" }).toISOString()).toBe("2027-05-01T18:00:00.000Z");
    // 00:15 IST on the 1st is 18:45 UTC the day before.
    expect(lockInstant("2027-04-01", { lockDay: 1, lockTime: "00:15" }).toISOString()).toBe("2027-04-30T18:45:00.000Z");
  });
});
