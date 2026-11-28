// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
vi.mock("@/features/bis/actions/bis-fetch-actions", () => ({
  cancelBisFetchRunAction: vi.fn(),
  getBisFetchLogsAction: vi.fn(),
  requestBisFetchAction: vi.fn(),
  saveBisFetchSettingsAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn(), notifyWarning: vi.fn() }));

const actions = await import("@/features/bis/actions/bis-fetch-actions");
const { notifyError } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { RunStatusBadge } = await import("@/features/bis/components/run-status-badge");
const { CancelRunButton } = await import("@/features/bis/components/cancel-run-button");
const { AutoRefresh } = await import("@/features/bis/components/auto-refresh");
const { RunLogDialog } = await import("@/features/bis/components/run-log-dialog");

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });

beforeEach(() => vi.clearAllMocks());

describe("RunStatusBadge", () => {
  it.each([
    ["QUEUED", "Waiting"],
    ["RUNNING", "Running"],
    ["SUCCESS", "Success"],
    ["FAILED", "Failed"],
    ["CANCELLED", "Cancelled"],
  ])("%s reads %s", (status, label) => {
    render(<RunStatusBadge status={status} />);
    expect(screen.getByText(label)).toBeTruthy();
  });

  it("an unknown or missing status is a dash", () => {
    render(<RunStatusBadge status={null} />);
    expect(screen.getByText("—")).toBeTruthy();
  });
});

describe("CancelRunButton", () => {
  it("cancels that run and refreshes the page", async () => {
    actions.cancelBisFetchRunAction.mockResolvedValue({ ok: true });
    render(<CancelRunButton runId={31} />);
    await setup().click(screen.getByRole("button", { name: "Cancel fetch #31" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(actions.cancelBisFetchRunAction).toHaveBeenCalledWith(31);
  });

  it("reports the server's refusal and does not refresh", async () => {
    actions.cancelBisFetchRunAction.mockResolvedValue(actionError(errors.conflict("Only a fetch that is still waiting can be cancelled.")));
    render(<CancelRunButton runId={31} />);
    await setup().click(screen.getByRole("button", { name: "Cancel fetch #31" }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Could not cancel", "Only a fetch that is still waiting can be cancelled."));
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("AutoRefresh", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("re-reads the page on every tick while a fetch is active", () => {
    render(<AutoRefresh active everyMs={5000} />);
    act(() => vi.advanceTimersByTime(15000));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("does nothing when nothing is active", () => {
    render(<AutoRefresh active={false} />);
    act(() => vi.advanceTimersByTime(60000));
    expect(refresh).not.toHaveBeenCalled();
  });

  it("stops when it is removed from the page", () => {
    const { unmount } = render(<AutoRefresh active everyMs={1000} />);
    unmount();
    act(() => vi.advanceTimersByTime(10000));
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("RunLogDialog", () => {
  it("loads the log only when opened and shows each line", async () => {
    actions.getBisFetchLogsAction.mockResolvedValue([
      { id: 1, time: "2026-11-24T01:00:00Z", level: "INFO", message: "Started the fetch" },
      { id: 2, time: "2026-11-24T01:00:05Z", level: "ERROR", message: "Oracle refused" },
    ]);
    render(<RunLogDialog runId={9} title="Connectivity" active={false} />);
    expect(actions.getBisFetchLogsAction).not.toHaveBeenCalled();
    await setup().click(screen.getByRole("button", { name: "Log of fetch #9" }));
    expect(await screen.findByText("Started the fetch")).toBeTruthy();
    expect(screen.getByText("Oracle refused")).toBeTruthy();
    expect(screen.getByText(/Fetch #9 — Connectivity/)).toBeTruthy();
    expect(actions.getBisFetchLogsAction).toHaveBeenCalledWith(9);
  });

  it("says so when there are no log lines yet", async () => {
    actions.getBisFetchLogsAction.mockResolvedValue([]);
    render(<RunLogDialog runId={9} title="Connectivity" active={false} />);
    await setup().click(screen.getByRole("button", { name: "Log of fetch #9" }));
    expect(await screen.findByText("No log lines yet.")).toBeTruthy();
  });

  it("shows the server's message when the log cannot be read", async () => {
    actions.getBisFetchLogsAction.mockResolvedValue(actionError(errors.forbidden("No access to BIS.")));
    render(<RunLogDialog runId={9} title="Connectivity" active={false} />);
    await setup().click(screen.getByRole("button", { name: "Log of fetch #9" }));
    expect(await screen.findByText("No access to BIS.")).toBeTruthy();
  });
});
