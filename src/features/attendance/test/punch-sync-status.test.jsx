// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PunchSyncStatus } from "@/features/attendance/components/punch-sync-status";

const status = (over = {}) => ({
  configured: true,
  workerAlive: true,
  stale: false,
  stats: { punchesToday: 4210, unmatched: 0, badTime: 0 },
  state: { enabled: true, intervalMinutes: 2, startDate: "2026-10-01", lastSourceId: 6247731, lastPunchAt: "2026-11-25T08:20:27.000Z", heartbeatAt: "2026-11-25T08:29:50.000Z", runRequestedAt: null },
  terminals: [],
  ...over,
});

describe("PunchSyncStatus", () => {
  it("shows the worker, the source, the last punch in India time and today's count", () => {
    render(<PunchSyncStatus status={status()} />);
    expect(screen.getByText("Running")).toBeTruthy();
    expect(screen.getByText("Configured")).toBeTruthy();
    expect(screen.getByText("25 Nov, 13:50")).toBeTruthy(); // 08:20 UTC is 13:50 in India
    expect(screen.getByText("4,210")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says Not configured, with the instruction, and never shows a value of the configuration", () => {
    render(<PunchSyncStatus status={status({ configured: false })} />);
    expect(screen.getByText("Not configured")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/not configured/i);
    expect(document.body.textContent).not.toMatch(/192\.168|medinex_ro|webadmin|S3cret/);
  });

  it("warns when the sync is on but the worker is not running", () => {
    render(<PunchSyncStatus status={status({ workerAlive: false })} />);
    expect(screen.getByText("Not running")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/worker is not running/);
  });

  it("does not warn about a stopped worker when the sync is switched off", () => {
    render(<PunchSyncStatus status={status({ workerAlive: false, state: { ...status().state, enabled: false } })} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Copying is switched off")).toBeTruthy();
  });

  it("warns when no poll has finished OK for a while", () => {
    render(<PunchSyncStatus status={status({ stale: true })} />);
    expect(screen.getByRole("alert").textContent).toMatch(/No poll has finished successfully/);
  });

  it("shows the unmatched and the bad-clock counts", () => {
    render(<PunchSyncStatus status={status({ stats: { punchesToday: 10, unmatched: 37, badTime: 2 } })} />);
    expect(screen.getByText("37")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
  });

  it("says nothing was imported yet before the first run, and has no heartbeat text yet", () => {
    render(<PunchSyncStatus status={status({ workerAlive: false, state: { ...status().state, lastSourceId: null, lastPunchAt: null, heartbeatAt: null, enabled: false } })} />);
    expect(screen.getByText("Nothing imported yet")).toBeTruthy();
    expect(screen.getByText("No heartbeat yet")).toBeTruthy();
  });
});
