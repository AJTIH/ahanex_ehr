import { describe, expect, it } from "vitest";
import { isSyncDue } from "../rules/sync-schedule";

const MIN = 60_000;
const NOW = Date.UTC(2026, 10, 25, 8, 30, 0);
const base = { enabled: true, intervalMinutes: 2, lastStartedAtMs: NOW - 10 * MIN, runRequestedAt: null, nowMs: NOW };

describe("isSyncDue", () => {
  it("a run requested by hand is due, even when the sync is switched off", () => {
    expect(isSyncDue({ ...base, enabled: false, runRequestedAt: "2026-11-25T08:29:00.000Z" })).toBe("MANUAL");
  });

  it("a manual request wins over a scheduled poll that is also due", () => {
    expect(isSyncDue({ ...base, runRequestedAt: "2026-11-25T08:29:00.000Z" })).toBe("MANUAL");
  });

  it("switched on and never run: due", () => {
    expect(isSyncDue({ ...base, lastStartedAtMs: null })).toBe("SCHEDULE");
    expect(isSyncDue({ ...base, lastStartedAtMs: undefined })).toBe("SCHEDULE");
  });

  it("one minute into a two-minute interval is not due; at two minutes it is", () => {
    expect(isSyncDue({ ...base, lastStartedAtMs: NOW - 1 * MIN })).toBeNull();
    expect(isSyncDue({ ...base, lastStartedAtMs: NOW - 2 * MIN + 1 })).toBeNull();
    expect(isSyncDue({ ...base, lastStartedAtMs: NOW - 2 * MIN })).toBe("SCHEDULE");
  });

  it("the interval is read from the settings (60 minutes)", () => {
    expect(isSyncDue({ ...base, intervalMinutes: 60, lastStartedAtMs: NOW - 59 * MIN })).toBeNull();
    expect(isSyncDue({ ...base, intervalMinutes: 60, lastStartedAtMs: NOW - 60 * MIN })).toBe("SCHEDULE");
  });

  it("switched off and nothing requested: never due", () => {
    expect(isSyncDue({ ...base, enabled: false })).toBeNull();
    expect(isSyncDue({ ...base, enabled: false, lastStartedAtMs: null })).toBeNull();
  });
});
