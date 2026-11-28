// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }), usePathname: () => "/hr/attendance/requests" }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/features/attendance-request/actions/attendance-request-actions", () => ({
  withdrawRegularizationAction: vi.fn(),
  withdrawOneHourAction: vi.fn(),
  cancelOneHourAction: vi.fn(),
}));

const { MyRequestsTable } = await import("@/features/attendance-request/components/my-requests-table");
const actions = await import("@/features/attendance-request/actions/attendance-request-actions");
const { toast } = await import("sonner");
const { notifyError } = await import("@/lib/notify");

const reg = (over = {}) => ({
  kind: "regularization",
  id: 1,
  requestId: 40,
  label: "MP-2027-000001",
  date: "2027-03-19",
  missing: "OUT",
  claimedIn: null,
  claimedOut: "17:00",
  status: "PENDING",
  waiting: { stageName: "Head of department", approverNames: ["Dr Head"], held: false },
  canWithdraw: true,
  canCancel: false,
  ...over,
});
const perm = (over = {}) => ({
  kind: "oneHour",
  id: 2,
  requestId: 41,
  label: "OH-2027-000002",
  date: "2027-03-22",
  permittedFrom: "16:00",
  permittedTo: "17:00",
  status: "APPROVED",
  waiting: null,
  canWithdraw: false,
  canCancel: true,
  ...over,
});
const data = (patch = {}) => ({
  state: "OK",
  today: "2027-03-20",
  year: 2027,
  years: [2027, 2026],
  regularizations: { items: [reg()], total: 1, page: 1, pageSize: 10 },
  permissions: { items: [perm()], total: 1, page: 1, pageSize: 10 },
  ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  actions.withdrawRegularizationAction.mockResolvedValue({ ok: true });
  actions.withdrawOneHourAction.mockResolvedValue({ ok: true });
  actions.cancelOneHourAction.mockResolvedValue({ ok: true });
});

describe("MyRequestsTable", () => {
  it("lists the missed-punch requests with the day, what was missed, the time given, the status and where it waits", () => {
    render(<MyRequestsTable data={data()} />);
    const row = screen.getByText("MP-2027-000001").closest("tr");
    expect(within(row).getByText("19-03-2027")).toBeTruthy();
    expect(within(row).getByText("The out punch (when I left)")).toBeTruthy();
    expect(within(row).getByText("out 17:00")).toBeTruthy();
    expect(within(row).getByText("Waiting for Dr Head at Head of department")).toBeTruthy();
    expect(screen.getByText("MP-2027-000001").closest("a").getAttribute("href")).toBe("/approvals/40");
  });

  it("lists the one-hour requests with the permitted hour", () => {
    render(<MyRequestsTable data={data()} />);
    const row = screen.getByText("OH-2027-000002").closest("tr");
    expect(within(row).getByText("22-03-2027")).toBeTruthy();
    expect(within(row).getByText(/16:00/)).toBeTruthy();
  });

  it("says so when a list is empty for the year", () => {
    render(<MyRequestsTable data={data({ regularizations: { items: [], total: 0, page: 1, pageSize: 10 }, permissions: { items: [], total: 0, page: 1, pageSize: 10 } })} />);
    expect(screen.getByText("No missed-punch request in 2027.")).toBeTruthy();
    expect(screen.getByText("No one-hour request in 2027.")).toBeTruthy();
  });

  it("a step nobody could be found for says so", () => {
    render(<MyRequestsTable data={data({ regularizations: { items: [reg({ waiting: { stageName: "HR", approverNames: [], held: true } })], total: 1, page: 1, pageSize: 10 } })} />);
    expect(screen.getByText(/Stuck at HR: nobody found to approve/)).toBeTruthy();
  });

  it("shows Withdraw only on a waiting request and Cancel only on an approved permission that can still be cancelled", () => {
    render(<MyRequestsTable data={data({ regularizations: { items: [reg({ canWithdraw: false, status: "APPROVED", waiting: null })], total: 1, page: 1, pageSize: 10 }, permissions: { items: [perm({ canCancel: false })], total: 1, page: 1, pageSize: 10 } })} />);
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("Withdraw ends the waiting request through its own action, thanks and refreshes", async () => {
    const user = userEvent.setup();
    render(<MyRequestsTable data={data()} />);
    await user.click(screen.getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(actions.withdrawRegularizationAction).toHaveBeenCalledWith(1));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("MP-2027-000001 withdrawn"));
    expect(actions.withdrawOneHourAction).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it("a one-hour request is withdrawn through the one-hour action", async () => {
    const user = userEvent.setup();
    render(<MyRequestsTable data={data({ regularizations: { items: [], total: 0, page: 1, pageSize: 10 }, permissions: { items: [perm({ status: "PENDING", canWithdraw: true, canCancel: false })], total: 1, page: 1, pageSize: 10 } })} />);
    await user.click(screen.getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(actions.withdrawOneHourAction).toHaveBeenCalledWith(2));
    expect(actions.withdrawRegularizationAction).not.toHaveBeenCalled();
  });

  it("Cancel takes back an approved permission, and a refusal from the server is shown, not hidden", async () => {
    const user = userEvent.setup();
    render(<MyRequestsTable data={data()} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(actions.cancelOneHourAction).toHaveBeenCalledWith(2, {}));
    actions.cancelOneHourAction.mockRejectedValueOnce(new Error("A permission can be cancelled only before its day."));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Couldn't cancel the permission", "A permission can be cancelled only before its day."));
  });

  it("puts the year and the page in the address, leaving the current year and the first page out", async () => {
    const user = userEvent.setup();
    const many = data({ regularizations: { items: [reg()], total: 25, page: 1, pageSize: 10 } });
    render(<MyRequestsTable data={many} />);
    expect(screen.getByText(/25 requests · page 1 of 3/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(push).toHaveBeenLastCalledWith("/hr/attendance/requests?rp=2");
  });

  it("does not show a pager when everything fits on one page", () => {
    render(<MyRequestsTable data={data()} />);
    expect(screen.queryByText(/page 1 of/)).toBeNull();
  });
});
