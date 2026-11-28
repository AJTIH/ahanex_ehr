// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { HrWorkerStatus } from "@/features/hr-policy/components/hr-worker-status";

const run = (summary, status = "OK") => ({ state: "running", lastSeenAt: "2026-11-22T01:00:00.000Z", lastRun: { runDate: "2026-11-22", status, summary } });
const BASE = { renewalsDone: 2, renewalsFailed: 0, renewalsCancelled: 1, confirmed: 3, closed: 4, skippedNoEnd: 5 };

describe("HrWorkerStatus", () => {
  it("shows running and the last run's counts", () => {
    render(<HrWorkerStatus status={run({ ...BASE, confirmFailed: 0, closeFailed: 0 })} />);
    expect(screen.getByText("running")).toBeTruthy();
    expect(screen.getByText(/2 renewals done/)).toBeTruthy();
    expect(screen.queryByText(/see the worker log/)).toBeNull();
  });

  it("names failed probation confirmations and trainee closures and points to the worker log", () => {
    render(<HrWorkerStatus status={run({ ...BASE, confirmFailed: 2, closeFailed: 1 }, "PARTIAL")} />);
    // The line also lists the open-ended count after the failures, so check each part (they are in one text node).
    const line = screen.getByText(/2 probation confirmations failed/);
    expect(line.textContent).toContain("1 trainee closures failed");
    expect(line.textContent).toContain("see the worker log");
  });

  it("still reads a summary stored before the new counters existed", () => {
    render(<HrWorkerStatus status={run(BASE)} />);
    expect(screen.getByText(/4 terms closed/)).toBeTruthy();
  });
});
