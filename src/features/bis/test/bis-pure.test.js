import { describe, expect, it, vi } from "vitest";

// etlScheduler imports the repository, which opens the analytics pool; nothing here needs a database.
vi.mock("@/features/bis/repositories/etlRepository", () => ({}));
vi.mock("../../../lib/bis/analytics-db.js", () => ({ analyticsDb: {} }));

import { addDays, dayChunks, nightlyWindow, sourceDate, sourceDateTime, sourceHourMinute, startOfDay } from "@/features/bis/services/etlTime";
import { formatCount, formatDuration, formatInstant, formatLogTime } from "@/features/bis/components/format";
import { requestFetchSchema, fetchSettingsSchema } from "@/features/bis/validations/bis-fetch-validation";
import { readSchedule, DEFAULT_SETTINGS } from "@/features/bis/services/etlScheduler";

describe("etlTime (hospital time, Asia/Kolkata)", () => {
  // 20:00 UTC on the 23rd is 01:30 on the 24th in India.
  const instant = new Date("2026-11-23T20:00:00Z");

  it("reads the date, hour:minute and date-time in hospital time, not UTC", () => {
    expect(sourceDate(instant)).toBe("2026-11-24");
    expect(sourceHourMinute(instant)).toBe("01:30");
    expect(sourceDateTime(instant)).toBe("2026-11-24 01:30:00");
  });

  it("startOfDay keeps the date and zeroes the time", () => {
    expect(startOfDay("2026-11-24")).toBe("2026-11-24 00:00:00");
    expect(startOfDay("2026-11-24 13:45:10")).toBe("2026-11-24 00:00:00");
  });

  it("addDays works on dates and date-times, across month and year ends and leap days", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-11-24 00:00:00", -3)).toBe("2026-11-21 00:00:00");
  });

  it("dayChunks splits a window at midnights and never exceeds a day", () => {
    expect(dayChunks("2026-11-22 00:00:00", "2026-11-24 00:00:00")).toEqual([
      ["2026-11-22 00:00:00", "2026-11-23 00:00:00"],
      ["2026-11-23 00:00:00", "2026-11-24 00:00:00"],
    ]);
    expect(dayChunks("2026-11-22 18:00:00", "2026-11-23 06:00:00")).toEqual([
      ["2026-11-22 18:00:00", "2026-11-23 00:00:00"],
      ["2026-11-23 00:00:00", "2026-11-23 06:00:00"],
    ]);
  });

  it("dayChunks of an empty or reversed window is empty", () => {
    expect(dayChunks("2026-11-24 00:00:00", "2026-11-24 00:00:00")).toEqual([]);
    expect(dayChunks("2026-11-25 00:00:00", "2026-11-24 00:00:00")).toEqual([]);
  });

  it("nightlyWindow is yesterday plus the re-check days, up to today's midnight", () => {
    expect(nightlyWindow("2026-11-24", 0)).toEqual({ from: "2026-11-23 00:00:00", to: "2026-11-24 00:00:00" });
    expect(nightlyWindow("2026-11-24", 3)).toEqual({ from: "2026-11-20 00:00:00", to: "2026-11-24 00:00:00" });
  });
});

describe("BIS display formatting", () => {
  it("shows an instant in hospital time and a dash for none", () => {
    expect(formatInstant(null)).toBe("—");
    expect(formatInstant("2026-11-23T20:00:00Z")).toMatch(/24 Nov 2026/);
    expect(formatLogTime(null)).toBe("");
    expect(formatLogTime("2026-11-23T20:00:00Z")).toMatch(/1:30:00/);
  });

  it("formats durations as seconds, minutes or hours", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration("2026-11-24T00:00:00Z", "2026-11-24T00:00:42Z")).toBe("42s");
    expect(formatDuration("2026-11-24T00:00:00Z", "2026-11-24T00:03:05Z")).toBe("3m 5s");
    expect(formatDuration("2026-11-24T00:00:00Z", "2026-11-24T02:10:00Z")).toBe("2h 10m");
  });

  it("never shows a negative duration", () => {
    expect(formatDuration("2026-11-24T00:00:10Z", "2026-11-24T00:00:00Z")).toBe("0s");
  });

  it("groups counts the Indian way and shows a dash for none", () => {
    expect(formatCount(null)).toBe("—");
    expect(formatCount(0)).toBe("0");
    expect(formatCount(1234567)).toBe("12,34,567");
  });
});

describe("requestFetchSchema", () => {
  const base = { datasetCode: "connectivity-check", mode: "since_last_success" };

  it("accepts 'since last success' without dates", () => {
    expect(requestFetchSchema.safeParse(base).success).toBe(true);
  });

  it("needs a dataset", () => {
    expect(requestFetchSchema.safeParse({ ...base, datasetCode: "  " }).success).toBe(false);
  });

  it("rejects an unknown mode", () => {
    expect(requestFetchSchema.safeParse({ ...base, mode: "everything" }).success).toBe(false);
  });

  it("a range needs both dates", () => {
    const result = requestFetchSchema.safeParse({ ...base, mode: "range", fromDate: "2026-11-01", toDate: "" });
    expect(result.success).toBe(false);
    expect(result.error.issues[0].path).toEqual(["fromDate"]);
  });

  it("a range must be in date format and in order", () => {
    expect(requestFetchSchema.safeParse({ ...base, mode: "range", fromDate: "01/11/2026", toDate: "2026-11-02" }).success).toBe(false);
    const backwards = requestFetchSchema.safeParse({ ...base, mode: "range", fromDate: "2026-11-05", toDate: "2026-11-04" });
    expect(backwards.error.issues[0].path).toEqual(["toDate"]);
  });

  it("a range may be one day and up to 400 days, not more", () => {
    expect(requestFetchSchema.safeParse({ ...base, mode: "range", fromDate: "2026-11-01", toDate: "2026-11-01" }).success).toBe(true);
    expect(requestFetchSchema.safeParse({ ...base, mode: "range", fromDate: "2025-01-01", toDate: "2026-02-04" }).success).toBe(true); // 400 days
    expect(requestFetchSchema.safeParse({ ...base, mode: "range", fromDate: "2025-01-01", toDate: "2026-02-05" }).success).toBe(false); // 401 days
  });
});

describe("fetchSettingsSchema", () => {
  const ok = { nightlyEnabled: true, nightlyTime: "01:30", recheckDays: 3 };

  it("accepts a valid schedule and coerces the re-check days from text", () => {
    expect(fetchSettingsSchema.parse({ ...ok, recheckDays: "5" }).recheckDays).toBe(5);
  });

  it("accepts the 0 and 14 limits only", () => {
    expect(fetchSettingsSchema.safeParse({ ...ok, recheckDays: 0 }).success).toBe(true);
    expect(fetchSettingsSchema.safeParse({ ...ok, recheckDays: 14 }).success).toBe(true);
    expect(fetchSettingsSchema.safeParse({ ...ok, recheckDays: 15 }).success).toBe(false);
    expect(fetchSettingsSchema.safeParse({ ...ok, recheckDays: -1 }).success).toBe(false);
    expect(fetchSettingsSchema.safeParse({ ...ok, recheckDays: 1.5 }).success).toBe(false);
  });

  it("needs a 24-hour HH:MM time", () => {
    for (const bad of ["24:00", "1:30", "01:60", "", "ab:cd"]) expect(fetchSettingsSchema.safeParse({ ...ok, nightlyTime: bad }).success, bad).toBe(false);
    expect(fetchSettingsSchema.safeParse({ ...ok, nightlyTime: "23:59" }).success).toBe(true);
  });
});

describe("readSchedule", () => {
  it("falls back to the defaults for a database with no settings", () => {
    expect(readSchedule({})).toEqual({ enabled: true, time: DEFAULT_SETTINGS.nightly_time, recheckDays: 3 });
  });

  it("reads the stored switch, time and days", () => {
    expect(readSchedule({ nightly_enabled: "0", nightly_time: "02:10", recheck_days: "7" })).toEqual({ enabled: false, time: "02:10", recheckDays: 7 });
  });
});
