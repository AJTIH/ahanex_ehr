// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/payroll/actions/payroll-actions", () => ({
  startRunAction: vi.fn(),
  cancelRunAction: vi.fn(),
  excludeLineAction: vi.fn(),
  includeLineAction: vi.fn(),
  finaliseRunAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));

const { CancelRunDialog } = await import("@/features/payroll/components/cancel-run-dialog");
const { cancelRunAction } = await import("@/features/payroll/actions/payroll-actions");

// Radix keeps `pointer-events: none` on the body for a moment after a dialog closes; the check would only slow the tests.
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });

describe("CancelRunDialog", () => {
  it("cancels the run of the department and the month with the reason, never an organization", async () => {
    cancelRunAction.mockResolvedValue({ periodId: 9 });
    const user = setup();
    render(<CancelRunDialog departmentId={7} month="2026-10" monthText="October 2026" />);
    await user.click(screen.getByRole("button", { name: "Cancel run" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Started for the wrong month");
    await user.click(within(dialog).getByRole("button", { name: "Cancel run" }));
    await waitFor(() => expect(cancelRunAction).toHaveBeenCalledTimes(1));
    expect(cancelRunAction).toHaveBeenCalledWith({ departmentId: 7, month: "2026-10", reason: "Started for the wrong month" });
  });

  it("does not call the server without a reason", async () => {
    const user = setup();
    render(<CancelRunDialog departmentId={7} month="2026-10" monthText="October 2026" />);
    await user.click(screen.getByRole("button", { name: "Cancel run" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel run" }));
    expect(await within(dialog).findByText(/Give a reason/)).toBeTruthy();
    expect(cancelRunAction).not.toHaveBeenCalled();
  });
});
