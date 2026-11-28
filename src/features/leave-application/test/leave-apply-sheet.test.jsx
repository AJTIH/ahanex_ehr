// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/features/leave-application/actions/leave-application-actions", () => ({ previewLeaveAction: vi.fn(), submitLeaveAction: vi.fn() }));

const { LeaveApplySheet } = await import("@/features/leave-application/components/leave-apply-sheet");
const { previewLeaveAction, submitLeaveAction } = await import("@/features/leave-application/actions/leave-application-actions");

const TYPES = [{ leaveTypeId: 1, code: "CL", name: "Casual", halfDayAllowed: true }, { leaveTypeId: 2, code: "ML", name: "Maternity", halfDayAllowed: false }];
const preview = (patch = {}) => ({
  employee: { empNo: 4516, fullName: "Anil K" },
  days: [{ date: "2027-03-15", kind: "LEAVE", days: "1.0", leaveTypeCode: "CL", holidayName: null, unrostered: false }, { date: "2027-03-16", kind: "HOLIDAY", days: "0.0", leaveTypeCode: null, holidayName: "Fest", unrostered: false }],
  leaveDays: "1.0",
  perType: [{ leaveTypeId: 1, code: "CL", days: "1.0" }],
  conversion: null,
  balanceAfter: [{ code: "CL", before: "5.0", after: "4.0" }],
  flags: [],
  needsDirector: false,
  kind: "LEAVE",
  steps: [{ stageNo: 1, name: "Head of department", skippable: true }, { stageNo: 2, name: "HR", skippable: false }],
  errors: [],
  warnings: [],
  ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  previewLeaveAction.mockResolvedValue(preview());
  submitLeaveAction.mockResolvedValue({ applicationId: 5, applicationNo: "LV-2027-000005" });
});

async function openAndChoose(user, { today = "2027-03-10" } = {}) {
  render(<LeaveApplySheet types={TYPES} today={today} />);
  await user.click(screen.getByRole("button", { name: /Apply for leave/ }));
  await user.click(screen.getByRole("combobox", { name: /Leave type/ }));
  await user.click(await screen.findByRole("option", { name: /CL - Casual/ }));
}
const setDates = async (user, from, to = from) => {
  const fromInput = screen.getByLabelText("From");
  await user.clear(fromInput);
  await user.type(fromInput, from);
  const toInput = screen.getByLabelText("To");
  await user.clear(toInput);
  await user.type(toInput, to);
};

describe("LeaveApplySheet", () => {
  it("asks the server what would happen once the type and the dates are chosen, and shows the days, the balance and the approval steps", async () => {
    const user = userEvent.setup();
    await openAndChoose(user);
    await setDates(user, "2027-03-15", "2027-03-16");
    expect(await screen.findByText("Holiday - Fest")).toBeTruthy();
    expect(previewLeaveAction).toHaveBeenCalledWith(expect.objectContaining({ leaveTypeId: "1", from: "2027-03-15", to: "2027-03-16", session: "FULL" }));
    expect(screen.getByText(/CL balance/)).toBeTruthy();
    expect(screen.getByText(/Head of department → HR/)).toBeTruthy();
  });

  it("keeps Send disabled while the server reports an error and until a reason is typed, then sends with the application number toast", async () => {
    const user = userEvent.setup();
    await openAndChoose(user);
    await setDates(user, "2027-03-15");
    const send = await screen.findByRole("button", { name: "Send for approval" });
    await screen.findByText("Head of department → HR", { exact: false });
    expect(send.disabled).toBe(true); // no reason yet
    await user.type(screen.getByLabelText(/Reason/), "Family event");
    await waitFor(() => expect(send.disabled).toBe(false));
    await user.click(send);
    await waitFor(() => expect(submitLeaveAction).toHaveBeenCalledWith(expect.objectContaining({ leaveTypeId: "1", from: "2027-03-15", to: "2027-03-15", reason: "Family event" })));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("LV-2027-000005")));
  });

  it("disables Send and lists the problems when the preview has an error", async () => {
    previewLeaveAction.mockResolvedValue(preview({ errors: ["You already have leave applied for on 2027-03-15."] }));
    const user = userEvent.setup();
    await openAndChoose(user);
    await setDates(user, "2027-03-15");
    await user.type(screen.getByLabelText(/Reason/), "Family event");
    expect(await screen.findByText("You already have leave applied for on 2027-03-15.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send for approval" }).disabled).toBe(true);
  });

  it("shows the conversion sentence and the warnings the server sent", async () => {
    previewLeaveAction.mockResolvedValue(preview({ conversion: { from: "CL", to: "AL", days: "2.0" }, warnings: ["This is a long leave: the Director will also approve it."] }));
    const user = userEvent.setup();
    await openAndChoose(user);
    await setDates(user, "2027-03-15", "2027-03-16");
    expect(await screen.findByText(/count as AL because annual leave is available/)).toBeTruthy();
    expect(screen.getByText("This is a long leave: the Director will also approve it.")).toBeTruthy();
  });

  it("asks for who sanctioned it only when the leave starts before today", async () => {
    const user = userEvent.setup();
    await openAndChoose(user);
    await setDates(user, "2027-03-15");
    expect(screen.queryByLabelText(/Who sanctioned it by phone/)).toBeNull();
    await setDates(user, "2027-03-08");
    expect(await screen.findByLabelText(/Who sanctioned it by phone/)).toBeTruthy();
  });

  it("offers a half day only for one day of a type that allows it", async () => {
    const user = userEvent.setup();
    await openAndChoose(user);
    await setDates(user, "2027-03-15");
    expect(await screen.findByRole("combobox", { name: /Full day or half day/ })).toBeTruthy();
    await setDates(user, "2027-03-15", "2027-03-16");
    expect(screen.queryByRole("combobox", { name: /Full day or half day/ })).toBeNull();
  });
});

describe("LeaveApplySheet: HR applying for another employee", () => {
  const EMPLOYEE = { employmentId: 55, empNo: 4516, fullName: "Anil K" };

  it("names the employee, sends their employment with the preview and the application, and pre-fills the first day", async () => {
    const user = userEvent.setup();
    render(<LeaveApplySheet types={TYPES} today="2027-03-10" employee={EMPLOYEE} defaultFrom="2027-03-15" open onOpenChange={vi.fn()} hideTrigger />);
    expect(screen.getByText("Apply for leave for Emp No 4516")).toBeTruthy();
    expect(screen.getByText(/Anil K\. You are applying on their behalf/)).toBeTruthy();
    expect(screen.getByLabelText("From").value).toBe("2027-03-15");
    expect(screen.getByLabelText("To").value).toBe("2027-03-15");
    await user.click(screen.getByRole("combobox", { name: /Leave type/ }));
    await user.click(await screen.findByRole("option", { name: /CL - Casual/ }));
    await waitFor(() => expect(previewLeaveAction).toHaveBeenCalledWith(expect.objectContaining({ employmentId: 55, leaveTypeId: "1", from: "2027-03-15", to: "2027-03-15" })));
    await user.type(screen.getByLabelText("Reason"), "Called by the HOD");
    await user.click(await screen.findByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(submitLeaveAction).toHaveBeenCalledWith(expect.objectContaining({ employmentId: 55, reason: "Called by the HOD" })));
  });

  it("shows no Apply button of its own when a parent controls it, and the plain My leave sheet sends no employment", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<LeaveApplySheet types={TYPES} today="2027-03-10" employee={EMPLOYEE} open={false} onOpenChange={vi.fn()} hideTrigger />);
    expect(screen.queryByRole("button", { name: /Apply for leave/ })).toBeNull();
    unmount();
    await openAndChoose(user);
    await setDates(user, "2027-03-15");
    await waitFor(() => expect(previewLeaveAction).toHaveBeenCalled());
    expect(previewLeaveAction.mock.calls.at(-1)[0]).not.toHaveProperty("employmentId");
  });

  it("tells the parent when it is closed", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<LeaveApplySheet types={TYPES} today="2027-03-10" employee={EMPLOYEE} open onOpenChange={onOpenChange} hideTrigger />);
    await user.click(screen.getAllByRole("button", { name: "Close" })[0]); // the footer button and the corner X both close it
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
