// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }), usePathname: () => "/hr/payroll" }));

const { PayrollRunStatus, POLL_MS } = await import("@/features/payroll/components/payroll-run-status");

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("PayrollRunStatus", () => {
  it('shows "Calculating 100 of 250" while the job runs and refreshes the page every 5 seconds', () => {
    render(<PayrollRunStatus jobState="RUNNING" progress={{ done: 100, total: 250 }} jobError={null} cancelRequested={false} />);
    expect(screen.getByText("Calculating 100 of 250")).toBeTruthy();
    expect(POLL_MS).toBe(5000);
    expect(refresh).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(5000));
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(10000));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("polls while QUEUED too", () => {
    render(<PayrollRunStatus jobState="QUEUED" progress={{ done: 0, total: 0 }} jobError={null} cancelRequested={false} />);
    expect(screen.getByText("Waiting for the payroll job to start...")).toBeTruthy();
    act(() => vi.advanceTimersByTime(5000));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows the job's error when it FAILED, says HR can cancel, and stops polling", () => {
    render(<PayrollRunStatus jobState="FAILED" progress={{ done: 40, total: 250 }} jobError="The calculation stopped at one employee." cancelRequested={false} />);
    expect(screen.getByText("The calculation stopped at one employee.")).toBeTruthy();
    expect(screen.getByText(/Cancel the run to open the month again/)).toBeTruthy();
    act(() => vi.advanceTimersByTime(15000));
    expect(refresh).not.toHaveBeenCalled();
  });

  it('shows "Cancelling..." while a cancel waits for the job, and keeps polling', () => {
    render(<PayrollRunStatus jobState="RUNNING" progress={{ done: 10, total: 250 }} jobError={null} cancelRequested />);
    expect(screen.getByText("Cancelling...")).toBeTruthy();
    expect(screen.queryByText(/Calculating/)).toBeNull();
    act(() => vi.advanceTimersByTime(5000));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does not poll once the job is DONE", () => {
    render(<PayrollRunStatus jobState="DONE" progress={{ done: 250, total: 250 }} jobError={null} cancelRequested={false} />);
    expect(screen.getByText("Calculated 250 of 250")).toBeTruthy();
    act(() => vi.advanceTimersByTime(15000));
    expect(refresh).not.toHaveBeenCalled();
  });
});
