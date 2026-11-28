// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/employee/actions/employee-actions", () => ({ cancelScheduledTermAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));

const { cancelScheduledTermAction } = await import("@/features/employee/actions/employee-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { ScheduledTermLabel } = await import("@/features/employee/components/scheduled-term-label");

const pendingRow = { id: 5, action: "RENEW", termStart: "2026-12-02", status: "PENDING", reason: null, approvedByName: "Hema" };

beforeEach(() => vi.clearAllMocks());

describe("ScheduledTermLabel", () => {
  it("shows the start date and who approved it for a pending approval", () => {
    render(<ScheduledTermLabel scheduled={pendingRow} canCancel />);
    expect(screen.getByText(/Scheduled for 2026-12-02/)).toBeTruthy();
    expect(screen.getByText(/approved by Hema/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("warns when automatic renewal is switched off, and keeps Cancel", () => {
    render(<ScheduledTermLabel scheduled={pendingRow} canCancel autoRenewEnabled={false} today="2026-11-01" />);
    expect(screen.getByText(/Scheduled for 2026-12-02/)).toBeTruthy();
    expect(screen.getByText(/Not carried out yet: automatic renewal is switched off/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("warns when the start date is today or past (switch on)", () => {
    const { rerender } = render(<ScheduledTermLabel scheduled={pendingRow} canCancel autoRenewEnabled today="2026-12-02" />);
    expect(screen.getByText(/its start date has passed and the worker has not run it/)).toBeTruthy();
    rerender(<ScheduledTermLabel scheduled={pendingRow} canCancel autoRenewEnabled today="2026-12-10" />);
    expect(screen.getByText(/its start date has passed and the worker has not run it/)).toBeTruthy();
    expect(screen.queryByText(/switched off/)).toBeNull();
  });

  it("shows only the normal line when the switch is on and the date is ahead", () => {
    render(<ScheduledTermLabel scheduled={pendingRow} canCancel autoRenewEnabled today="2026-11-01" />);
    expect(screen.getByText(/Scheduled for 2026-12-02/)).toBeTruthy();
    expect(screen.queryByText(/Not carried out yet/)).toBeNull();
  });

  it("hides the Cancel button without the edit right, even with a warning", () => {
    render(<ScheduledTermLabel scheduled={pendingRow} canCancel={false} autoRenewEnabled={false} today="2026-11-01" />);
    expect(screen.getByText(/Not carried out yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("hides the Cancel button without the edit right", () => {
    render(<ScheduledTermLabel scheduled={pendingRow} canCancel={false} />);
    expect(screen.getByText(/Scheduled for 2026-12-02/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("cancels the approval by its id after a confirmation", async () => {
    cancelScheduledTermAction.mockResolvedValue({ id: 5 });
    const user = userEvent.setup();
    render(<ScheduledTermLabel scheduled={pendingRow} canCancel />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancelScheduledTermAction).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Cancel the schedule" }));
    await waitFor(() => expect(cancelScheduledTermAction).toHaveBeenCalledWith(5));
  });

  it("shows the server's message when the cancel is refused", async () => {
    cancelScheduledTermAction.mockResolvedValue(actionError(errors.conflict("It already ran.")));
    const user = userEvent.setup();
    render(<ScheduledTermLabel scheduled={pendingRow} canCancel />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Cancel the schedule" }));
    expect(await screen.findByText("It already ran.")).toBeTruthy();
  });

  it("shows the reason in red for a failed approval", () => {
    render(<ScheduledTermLabel scheduled={{ ...pendingRow, status: "FAILED", reason: "The employee was already closed." }} canCancel />);
    const line = screen.getByText("Failed: The employee was already closed.");
    expect(line.className).toContain("text-destructive");
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("shows nothing for a missing, done or cancelled approval", () => {
    const { container, rerender } = render(<ScheduledTermLabel scheduled={null} canCancel />);
    expect(container.textContent).toBe("");
    rerender(<ScheduledTermLabel scheduled={{ ...pendingRow, status: "DONE" }} canCancel />);
    expect(container.textContent).toBe("");
  });
});
