import { describe, expect, it } from "vitest";
import { campusDay, punchSyncSettingsSchema, runsPageSchema, terminalCountsSchema } from "../validations/punch-sync-validation";

const ok = (over = {}) => ({ enabled: true, intervalMinutes: 2, startDate: "2026-10-01", ...over });

describe("punchSyncSettingsSchema", () => {
  it("accepts the settings", () => {
    expect(punchSyncSettingsSchema.parse(ok())).toEqual({ enabled: true, intervalMinutes: 2, startDate: "2026-10-01" });
    expect(punchSyncSettingsSchema.parse(ok({ intervalMinutes: "5" })).intervalMinutes).toBe(5);
  });

  it("refuses an interval of 0, 61, a fraction, or text", () => {
    for (const intervalMinutes of [0, 61, 2.5, "abc", ""]) expect(punchSyncSettingsSchema.safeParse(ok({ intervalMinutes })).success, String(intervalMinutes)).toBe(false);
    expect(punchSyncSettingsSchema.safeParse(ok({ intervalMinutes: 1 })).success).toBe(true);
    expect(punchSyncSettingsSchema.safeParse(ok({ intervalMinutes: 60 })).success).toBe(true);
  });

  it("refuses a start day that is not a real date, is before 2020, or is after tomorrow", () => {
    expect(punchSyncSettingsSchema.safeParse(ok({ startDate: "2026-02-30" })).success).toBe(false);
    expect(punchSyncSettingsSchema.safeParse(ok({ startDate: "01/10/2026" })).success).toBe(false);
    expect(punchSyncSettingsSchema.safeParse(ok({ startDate: "2019-12-31" })).success).toBe(false);
    expect(punchSyncSettingsSchema.safeParse(ok({ startDate: "2020-01-01" })).success).toBe(true);
    expect(punchSyncSettingsSchema.safeParse(ok({ startDate: campusDay(Date.now(), 1) })).success).toBe(true);
    expect(punchSyncSettingsSchema.safeParse(ok({ startDate: campusDay(Date.now(), 2) })).success).toBe(false);
  });

  it("needs a real on / off", () => {
    expect(punchSyncSettingsSchema.safeParse(ok({ enabled: "yes" })).success).toBe(false);
    expect(punchSyncSettingsSchema.safeParse({ intervalMinutes: 2, startDate: "2026-10-01" }).success).toBe(false);
  });
});

describe("campusDay", () => {
  it("is the India calendar day", () => {
    expect(campusDay(Date.UTC(2026, 10, 25, 18, 29, 0))).toBe("2026-11-25");
    expect(campusDay(Date.UTC(2026, 10, 25, 18, 30, 0))).toBe("2026-11-26");
    expect(campusDay(Date.UTC(2026, 10, 25, 8, 30, 0), 1)).toBe("2026-11-26");
  });
});

describe("terminalCountsSchema and runsPageSchema", () => {
  it("terminal: a device id and a real on / off", () => {
    expect(terminalCountsSchema.parse({ terminalId: "7", countsForAttendance: false })).toEqual({ terminalId: 7, countsForAttendance: false });
    expect(terminalCountsSchema.safeParse({ terminalId: 0, countsForAttendance: true }).success).toBe(false);
    expect(terminalCountsSchema.safeParse({ terminalId: 7, countsForAttendance: "no" }).success).toBe(false);
  });

  it("runs: page 1 and 10 rows by default, at most 50 rows", () => {
    expect(runsPageSchema.parse({})).toEqual({ page: 1, pageSize: 10 });
    expect(runsPageSchema.safeParse({ pageSize: 51 }).success).toBe(false);
    expect(runsPageSchema.safeParse({ page: 0 }).success).toBe(false);
  });
});
