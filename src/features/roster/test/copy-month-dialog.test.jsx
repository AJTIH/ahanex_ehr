// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/roster/actions/roster-actions", () => ({ copyPreviousMonthAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { copyPreviousMonthAction } = await import("@/features/roster/actions/roster-actions");
const { notifyError } = await import("@/lib/notify");
const { toast } = await import("sonner");
const { CopyMonthDialog } = await import("@/features/roster/components/copy-month-dialog");

const PREVIEW = { sourceMonth: "2027-02-01", filled: 412, skipped: { alreadyFilled: 5, notInDepartment: 18, shiftNotAllowed: 2, noSource: 40 }, token: null };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  copyPreviousMonthAction.mockImplementation(async ({ dryRun }) => (dryRun ? PREVIEW : { ...PREVIEW, token: "t2" }));
});

const open = (over = {}) => render(<CopyMonthDialog open onOpenChange={vi.fn()} departmentId={30} month="2027-03-01" {...over} />);

describe("CopyMonthDialog", () => {
  it("asks for a dry run when it opens and shows the counts, writing nothing", async () => {
    open();
    expect(await screen.findByText(/412/)).toBeTruthy();
    expect(screen.getByText(/from February 2027/)).toBeTruthy();
    expect(screen.getByText(/5 already filled, 18 not in this department on that day, 2 duty code no longer allowed, 40 nothing to copy/)).toBeTruthy();
    expect(copyPreviousMonthAction).toHaveBeenCalledTimes(1);
    expect(copyPreviousMonthAction).toHaveBeenCalledWith({ departmentId: 30, month: "2027-03-01", dryRun: true });
  });

  it("Copy confirms with dryRun false, then reports and closes", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    open({ onOpenChange });
    await screen.findByText(/412/);
    await user.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(copyPreviousMonthAction).toHaveBeenCalledWith({ departmentId: 30, month: "2027-03-01", dryRun: false }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("412 cells filled from February 2027"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("Cancel closes without writing", async () => {
    const onOpenChange = vi.fn();
    open({ onOpenChange });
    await screen.findByText(/412/);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(copyPreviousMonthAction).toHaveBeenCalledTimes(1); // only the dry run
  });

  it("Copy is disabled when there is nothing to fill", async () => {
    copyPreviousMonthAction.mockResolvedValue({ ...PREVIEW, filled: 0 });
    open();
    await screen.findByText(/Fills/);
    expect(screen.getByRole("button", { name: "Copy" }).disabled).toBe(true);
  });

  it("shows the server's message when the dry run is refused (for example a locked month)", async () => {
    copyPreviousMonthAction.mockResolvedValue({ __actionError: "This month is locked for attendance. Ask HR to correct it." });
    open();
    expect(await screen.findByText("This month is locked for attendance. Ask HR to correct it.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy" }).disabled).toBe(true);
  });

  it("a failed copy shows an error toast and stays open", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    open({ onOpenChange });
    await screen.findByText(/412/);
    copyPreviousMonthAction.mockResolvedValue({ __actionError: "The roster was changed by someone else. Reload and try again." });
    await user.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Couldn't copy the previous month", "The roster was changed by someone else. Reload and try again."));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("offline, Copy is disabled and says a connection is needed", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    open();
    await screen.findByText(/412/);
    expect(screen.getByRole("button", { name: "Copy" }).disabled).toBe(true);
    expect(screen.getByText(/You're offline/)).toBeTruthy();
  });
});
