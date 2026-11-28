// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }), usePathname: () => "/hr/leave/applications" }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/features/leave-application/actions/leave-application-actions", () => ({
  remindLeaveAction: vi.fn(async () => ({ reminded: 2 })),
  cancelLeaveAction: vi.fn(async () => ({ ok: true, reversed: 1 })),
}));

const { LeaveApplicationsTable } = await import("@/features/leave-application/components/leave-applications-table");
const { remindLeaveAction } = await import("@/features/leave-application/actions/leave-application-actions");
const { notifyError } = await import("@/lib/notify");
const { toast } = await import("sonner");

const waiting = (patch = {}) => ({ stageNo: 1, stageName: "Head of department", held: false, openedOn: "2027-03-05", dueOn: "2027-03-08", approverNames: ["Dr Mathew"], ...patch });
const item = (patch = {}) => ({
  id: 1, applicationNo: "LV-2027-000001", requestId: 90, empNo: 4516, fullName: "Anil K", departmentName: "Nursing", leaveTypeCode: "CL", from: "2027-03-15", to: "2027-03-16",
  leaveDays: "2.0", status: "PENDING", flags: [], debitFailed: false, waiting: waiting(), overdue: true, ...patch,
});
const data = (items, patch = {}) => ({
  items, total: items.length, page: 1, pageSize: 25, today: "2027-03-10", year: 2027, years: [2028, 2027, 2026, 2025], hodApprovalDays: 3, departments: [], leaveTypes: [], ...patch,
});
const rowOf = (no) => screen.getByText(no).closest("tr");

beforeEach(() => vi.clearAllMocks());

describe("LeaveApplicationsTable: waiting, overdue and Remind", () => {
  it("shows where a waiting application is, for whom and since when, with the days it has waited", () => {
    render(<LeaveApplicationsTable data={data([item()])} selected={{}} />);
    const row = within(rowOf("LV-2027-000001"));
    expect(row.getByText("Waiting for Dr Mathew at Head of department since 05-03-2027 (5 days)")).toBeTruthy();
    expect(row.getByText("Overdue")).toBeTruthy();
  });

  it("shows no Overdue badge and no Remind button for an application that is not overdue", () => {
    render(<LeaveApplicationsTable data={data([item({ overdue: false })])} selected={{}} />);
    const row = within(rowOf("LV-2027-000001"));
    expect(row.queryByText("Overdue")).toBeNull();
    expect(row.queryByRole("button", { name: /Remind/ })).toBeNull();
    expect(row.getByText(/Waiting for Dr Mathew/)).toBeTruthy();
  });

  it("shows nothing about a step for an application that is not waiting", () => {
    render(<LeaveApplicationsTable data={data([item({ status: "APPROVED", waiting: null, overdue: false })])} selected={{}} />);
    const row = within(rowOf("LV-2027-000001"));
    expect(row.queryByText(/Waiting for/)).toBeNull();
    expect(row.getByText("Approved")).toBeTruthy();
  });

  it("a step nobody was found for says it is stuck and offers no Remind (there is nobody to remind)", () => {
    render(<LeaveApplicationsTable data={data([item({ waiting: waiting({ held: true, approverNames: [] }) })])} selected={{}} />);
    const row = within(rowOf("LV-2027-000001"));
    expect(row.getByText(/Stuck at Head of department: nobody found to approve since 05-03-2027/)).toBeTruthy();
    expect(row.queryByRole("button", { name: /Remind/ })).toBeNull();
  });

  it("names several approvers, and the Director's and HR's steps read the same way", () => {
    render(<LeaveApplicationsTable data={data([item({ waiting: waiting({ stageNo: 3, stageName: "HR", approverNames: ["Meera", "Ravi"] }) })])} selected={{}} />);
    expect(screen.getByText("Waiting for Meera, Ravi at HR since 05-03-2027 (5 days)")).toBeTruthy();
    expect(within(rowOf("LV-2027-000001")).getByRole("button", { name: "Remind the approvers of LV-2027-000001" })).toBeTruthy();
  });

  it("Remind sends the reminder, says how many people were told and refreshes the list", async () => {
    const user = userEvent.setup();
    render(<LeaveApplicationsTable data={data([item()])} selected={{}} />);
    await user.click(screen.getByRole("button", { name: "Remind the approvers of LV-2027-000001" }));
    await waitFor(() => expect(remindLeaveAction).toHaveBeenCalledWith(1));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Reminder sent for LV-2027-000001 (2 people)"));
    expect(refresh).toHaveBeenCalled();
  });

  it("when the server refuses, the reason is shown and nothing is refreshed", async () => {
    remindLeaveAction.mockResolvedValueOnce({ __actionError: "Already reminded today." });
    const user = userEvent.setup();
    render(<LeaveApplicationsTable data={data([item()])} selected={{}} />);
    await user.click(screen.getByRole("button", { name: /Remind the approvers/ }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Couldn't send the reminder", "Already reminded today."));
    expect(refresh).not.toHaveBeenCalled();
  });

  it("shows employees by Emp No and never an Emp ID", () => {
    render(<LeaveApplicationsTable data={data([item()])} selected={{}} />);
    expect(within(rowOf("LV-2027-000001")).getByText("4516")).toBeTruthy();
    expect(screen.queryByText(/Emp ID/i)).toBeNull();
  });
});

describe("LeaveApplicationsTable: paging keeps the filters", () => {
  it("the next page keeps the chosen filters in the address", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 25 }, (_, i) => item({ id: i + 1, applicationNo: `LV-2027-${String(i + 1).padStart(6, "0")}` }));
    render(<LeaveApplicationsTable data={data(many, { total: 60 })} selected={{ overdue: true, month: 3, departmentId: 2, includeChildren: false }} />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    const url = new URL(push.mock.calls.at(-1)[0], "http://x");
    expect(Object.fromEntries(url.searchParams)).toEqual({ month: "3", department: "2", children: "0", overdue: "1", page: "2" });
    expect(screen.getByText("60 applications · page 1 of 3")).toBeTruthy();
  });

  it("says so when no application matches", () => {
    render(<LeaveApplicationsTable data={data([])} selected={{ overdue: true }} />);
    expect(screen.getByText("No leave application matches.")).toBeTruthy();
  });
});

describe("LeaveApplicationsTable: paging under All years and Overdue only", () => {
  const many = () => Array.from({ length: 25 }, (_, i) => item({ id: i + 1, applicationNo: `LV-2027-${String(i + 1).padStart(6, "0")}` }));

  it("keeps year=all on the next page", async () => {
    const user = userEvent.setup();
    render(<LeaveApplicationsTable data={data(many(), { total: 60 })} selected={{ allYears: true }} />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(Object.fromEntries(new URL(push.mock.calls.at(-1)[0], "http://x").searchParams)).toEqual({ year: "all", page: "2" });
  });

  it("under Overdue only with no year chosen, the next page writes no year", async () => {
    const user = userEvent.setup();
    render(<LeaveApplicationsTable data={data(many(), { total: 60 })} selected={{ overdue: true }} />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(Object.fromEntries(new URL(push.mock.calls.at(-1)[0], "http://x").searchParams)).toEqual({ overdue: "1", page: "2" });
  });
});
