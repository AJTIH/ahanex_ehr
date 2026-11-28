// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }), usePathname: () => "/hr/leave/my" }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/features/leave-application/actions/leave-application-actions", () => ({
  withdrawLeaveAction: vi.fn(async () => ({ ok: true })),
  cancelLeaveAction: vi.fn(async () => ({ ok: true, reversed: 1 })),
}));

const { MyApplicationsTable } = await import("@/features/leave-application/components/my-applications-table");
const { CancelLeaveDialog } = await import("@/features/leave-application/components/cancel-leave-dialog");
const { withdrawLeaveAction, cancelLeaveAction } = await import("@/features/leave-application/actions/leave-application-actions");

const item = (patch = {}) => ({ id: 1, applicationNo: "LV-2027-000001", leaveTypeCode: "CL", from: "2027-03-15", to: "2027-03-16", leaveDays: "2.0", status: "PENDING", flags: ["OVER_WINDOW"], requestId: 90, canWithdraw: false, canCancel: false, ...patch });
const data = (items) => ({ items, total: items.length, page: 1, pageSize: 25, year: 2027, years: [2027, 2026] });

beforeEach(() => vi.clearAllMocks());

describe("MyApplicationsTable", () => {
  it("shows the number as a link to the request, the status and the notes, and says so when there is nothing", () => {
    const { unmount } = render(<MyApplicationsTable data={data([item()])} />);
    expect(screen.getByRole("link", { name: "LV-2027-000001" }).getAttribute("href")).toBe("/approvals/90");
    expect(screen.getByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByText("Over the window limit")).toBeTruthy();
    unmount();
    render(<MyApplicationsTable data={data([])} />);
    expect(screen.getByText("No leave application in 2027.")).toBeTruthy();
  });

  it("offers Withdraw only on a waiting application and Cancel leave only when it can still be cancelled", () => {
    render(<MyApplicationsTable data={data([item({ id: 1, canWithdraw: true }), item({ id: 2, applicationNo: "LV-2027-000002", status: "APPROVED", canCancel: true }), item({ id: 3, applicationNo: "LV-2027-000003", status: "REJECTED" })])} />);
    expect(screen.getAllByRole("button", { name: "Withdraw" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Cancel leave" })).toHaveLength(1);
  });

  it("withdraws after the confirmation", async () => {
    const user = userEvent.setup();
    render(<MyApplicationsTable data={data([item({ canWithdraw: true })])} />);
    await user.click(screen.getByRole("button", { name: "Withdraw" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(withdrawLeaveAction).toHaveBeenCalledWith(1));
  });

  it("changes the year through the address", async () => {
    const user = userEvent.setup();
    render(<MyApplicationsTable data={data([item()])} />);
    await user.click(screen.getByRole("combobox", { name: "Year" }));
    await user.click(await screen.findByRole("option", { name: "2026" }));
    expect(push).toHaveBeenCalledWith("/hr/leave/my?year=2026");
  });
});

describe("CancelLeaveDialog", () => {
  it("lets the employee cancel with no reason", async () => {
    const user = userEvent.setup();
    render(<CancelLeaveDialog applicationId={2} applicationNo="LV-2027-000002" />);
    await user.click(screen.getByRole("button", { name: "Cancel leave" }));
    await user.click(await screen.findByRole("button", { name: "Cancel the leave" }));
    await waitFor(() => expect(cancelLeaveAction).toHaveBeenCalledWith(2, { reason: "" }));
  });

  it("makes HR give a reason of at least 3 characters before it cancels", async () => {
    const user = userEvent.setup();
    render(<CancelLeaveDialog applicationId={2} applicationNo="LV-2027-000002" reasonRequired />);
    await user.click(screen.getByRole("button", { name: "Cancel leave" }));
    await user.click(await screen.findByRole("button", { name: "Cancel the leave" }));
    expect(await screen.findByText("Enter the reason (at least 3 characters).")).toBeTruthy();
    expect(cancelLeaveAction).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Reason"), "Called back on duty");
    await user.click(screen.getByRole("button", { name: "Cancel the leave" }));
    await waitFor(() => expect(cancelLeaveAction).toHaveBeenCalledWith(2, { reason: "Called back on duty" }));
  });
});
