import { describe, expect, it } from "vitest";
import { isDailyRunDue } from "@/features/employee/services/hrWorkerSchedule";

// 2026-11-22 in hospital time (IST = UTC+5:30)
const at = (hhmm) => new Date(`2026-11-22T${hhmm}:00+05:30`);

describe("isDailyRunDue", () => {
  it("is false before the worker time", () => {
    expect(isDailyRunDue({ now: at("00:29"), workerTime: "00:30", lastRunDate: "2026-11-21" })).toBe(false);
  });
  it("is true at and after the worker time", () => {
    expect(isDailyRunDue({ now: at("00:30"), workerTime: "00:30", lastRunDate: "2026-11-21" })).toBe(true);
    expect(isDailyRunDue({ now: at("14:00"), workerTime: "00:30", lastRunDate: null })).toBe(true);
  });
  it("is false when the day already ran", () => {
    expect(isDailyRunDue({ now: at("14:00"), workerTime: "00:30", lastRunDate: "2026-11-22" })).toBe(false);
  });
  it("is true when the last run was yesterday", () => {
    expect(isDailyRunDue({ now: at("01:00"), workerTime: "00:30", lastRunDate: "2026-11-21" })).toBe(true);
  });
  it("honours a custom time", () => {
    expect(isDailyRunDue({ now: at("05:59"), workerTime: "06:00", lastRunDate: null })).toBe(false);
    expect(isDailyRunDue({ now: at("06:00"), workerTime: "06:00", lastRunDate: null })).toBe(true);
  });
  it("takes the date in Asia/Kolkata, not UTC", () => {
    // 19:00 UTC on the 21st is already 00:30 IST on the 22nd
    const now = new Date("2026-11-21T19:00:00Z");
    expect(isDailyRunDue({ now, workerTime: "00:30", lastRunDate: "2026-11-21" })).toBe(true);
    expect(isDailyRunDue({ now, workerTime: "00:30", lastRunDate: "2026-11-22" })).toBe(false);
    expect(isDailyRunDue({ now: new Date("2026-11-21T18:59:00Z"), workerTime: "00:30", lastRunDate: "2026-11-21" })).toBe(false);
  });
  it("treats an invalid worker time as 00:30", () => {
    expect(isDailyRunDue({ now: at("00:29"), workerTime: "banana", lastRunDate: null })).toBe(false);
    expect(isDailyRunDue({ now: at("00:30"), workerTime: "25:99", lastRunDate: null })).toBe(true);
  });
});
