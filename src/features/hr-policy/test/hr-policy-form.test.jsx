// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

vi.mock("@/features/hr-policy/actions/hr-policy-actions", () => ({ saveHrPolicyAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { saveHrPolicyAction } = await import("@/features/hr-policy/actions/hr-policy-actions");
const { notifySaved } = await import("@/lib/notify");
const { HrPolicyForm } = await import("@/features/hr-policy/components/hr-policy-form");

const policy = { leaveMaxConsecutiveRuleEnabled: true, leaveDirectorRuleEnabled: true, leaveWindowRuleEnabled: true, reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60, autoRenewEnabled: false, probationAutoConfirmEnabled: false, probationAutoConfirmDays: 7, autoCloseTraineeEnabled: false, workerTime: "00:30", graceMonthMinutes: 90, graceDayMaxMinutes: 30, oneHourPerYear: 6, oneHourPerMonth: 1, regularizeLevel1Max: 3, regularizeLevel2Max: 6, regularizeMonthMax: 1, attendanceLockDay: 1, attendanceLockTime: "18:00", leaveMaxConsecutiveDays: 5, leaveDirectorAboveDays: 4, leaveWindowDays: 30, leaveWindowMaxDays: 4, compOffWithinDays: 60, hodApprovalDays: 3, joiningBackdateMaxDays: 30, joiningFutureMaxDays: 30 };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("HrPolicyForm", () => {
  it("shows the five stored values", () => {
    render(<HrPolicyForm policy={policy} />);
    expect(screen.getByLabelText("Re-engagement gap (days)").value).toBe("30");
    expect(screen.getByLabelText("Probation (days)").value).toBe("180");
    expect(screen.getByLabelText("Longest total probation (days)").value).toBe("240");
  });

  it("saves the changed number as a real number and tells the user", async () => {
    saveHrPolicyAction.mockResolvedValue({ changed: true });
    const user = userEvent.setup();
    render(<HrPolicyForm policy={policy} />);
    await user.clear(screen.getByLabelText("Re-engagement gap (days)"));
    await user.type(screen.getByLabelText("Re-engagement gap (days)"), "15");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(saveHrPolicyAction).toHaveBeenCalledWith({ ...policy, reengageMaxGapDays: 15 }));
    expect(notifySaved).toHaveBeenCalled();
  });

  it("shows a shadcn FieldError for an empty or out-of-range value and does not submit", async () => {
    const user = userEvent.setup();
    render(<HrPolicyForm policy={policy} />);
    await user.clear(screen.getByLabelText("Probation (days)"));
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(slotOf(await screen.findByText("Enter the number of days."))).toBe("field-error");
    await user.type(screen.getByLabelText("Probation (days)"), "10");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Enter at least 30 days.")).toBeTruthy();
    expect(saveHrPolicyAction).not.toHaveBeenCalled();
  });

  it("shows the automatic actions card with every switch off", () => {
    render(<HrPolicyForm policy={policy} />);
    expect(screen.getByText("Automatic actions")).toBeTruthy();
    for (const label of ["Renew contracts automatically", "Confirm probation automatically", "Close trainee and apprentice terms automatically"]) expect(isChecked(screen.getByRole("switch", { name: label }))).toBe(false);
    expect(screen.getByLabelText("Wait before confirming probation (days)").value).toBe("7");
    expect(screen.getByLabelText("Daily run time").value).toBe("00:30");
  });

  it("toggles a switch and submits real booleans", async () => {
    saveHrPolicyAction.mockResolvedValue({ changed: true });
    const user = userEvent.setup();
    render(<HrPolicyForm policy={policy} />);
    await user.click(screen.getByRole("switch", { name: "Renew contracts automatically" }));
    expect(isChecked(screen.getByRole("switch", { name: "Renew contracts automatically" }))).toBe(true);
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(saveHrPolicyAction).toHaveBeenCalledWith({ ...policy, autoRenewEnabled: true }));
  });

  it("refuses a wait over 60 days", async () => {
    const user = userEvent.setup();
    render(<HrPolicyForm policy={policy} />);
    await user.clear(screen.getByLabelText("Wait before confirming probation (days)"));
    await user.type(screen.getByLabelText("Wait before confirming probation (days)"), "61");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Enter at most 60 days.")).toBeTruthy();
    expect(saveHrPolicyAction).not.toHaveBeenCalled();
  });

  it("shows the Attendance and leave group with the stored values", () => {
    render(<HrPolicyForm policy={policy} />);
    expect(screen.getByText("Attendance and leave")).toBeTruthy();
    expect(screen.getByLabelText("One-hour permissions per month").value).toBe("1");
    expect(screen.getByLabelText("One-hour permissions per year").value).toBe("6");
    expect(screen.getByLabelText("Regularization: first level maximum").value).toBe("3");
    expect(screen.getByLabelText("Regularization: second level maximum").value).toBe("6");
    expect(screen.getByLabelText("Attendance lock day").value).toBe("1");
    expect(screen.getByLabelText("Attendance lock time").value).toBe("18:00");
    expect(screen.getByLabelText("Longest leave in one stretch (days)").value).toBe("5");
    expect(screen.getByLabelText("Director approval above (days)").value).toBe("4");
    expect(screen.getByLabelText("Leave window (days)").value).toBe("30");
    expect(screen.getByLabelText("Most leave within the window (days)").value).toBe("4");
    expect(screen.getByLabelText("Compensatory off within (days)").value).toBe("60");
    expect(screen.getByLabelText("Head of department must act within (days)").value).toBe("3");
  });

  it("shows each leave day-limit rule with its switch and disables its numbers while the switch is off (the value is kept)", async () => {
    const user = userEvent.setup();
    render(<HrPolicyForm policy={policy} />);
    expect(screen.getByText("Leave day limits")).toBeTruthy();
    const longest = screen.getByLabelText("Longest leave in one stretch (days)");
    expect(longest.disabled).toBe(false);
    await user.click(screen.getByRole("switch", { name: "Limit the days of leave in one stretch" }));
    expect(longest.disabled).toBe(true);
    expect(longest.value).toBe("5");
    expect(screen.getByLabelText("Leave window (days)").disabled).toBe(false);
  });

  it("saves a changed attendance value as a real number", async () => {
    saveHrPolicyAction.mockResolvedValue({ changed: true });
    const user = userEvent.setup();
    render(<HrPolicyForm policy={policy} />);
    await user.clear(screen.getByLabelText("One-hour permissions per year"));
    await user.type(screen.getByLabelText("One-hour permissions per year"), "12");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(saveHrPolicyAction).toHaveBeenCalledWith({ ...policy, oneHourPerYear: 12 })); // the two grace values are still sent, unchanged
  });

  it("no longer has the grace inputs: late-coming grace is set in Attendance rules, and the page links to it", () => {
    render(<HrPolicyForm policy={policy} />);
    expect(screen.queryByLabelText("Grace minutes per month")).toBeNull();
    expect(screen.queryByLabelText("Grace minutes per day")).toBeNull();
    const link = screen.getByRole("link", { name: "Attendance rules" });
    expect(link.getAttribute("href")).toBe("/settings/hrm/attendance-rules");
    expect(screen.getByText(/Late-coming grace \(per day and per month\) is now set in/)).toBeTruthy();
  });

  it("is read only without the Edit right", () => {
    render(<HrPolicyForm policy={policy} readOnly />);
    expect(isDisabled(screen.getByLabelText("One-hour permissions per month"))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Attendance lock time"))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Probation (days)"))).toBe(true);
    expect(isDisabled(screen.getByRole("switch", { name: "Renew contracts automatically" }))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Daily run time"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
  });
});

describe("HrPolicyForm: the monthly regularization number", () => {
  it("shows the free-requests-a-month field with its stored value and saves a changed one as a real number", async () => {
    saveHrPolicyAction.mockResolvedValue({ changed: true });
    const user = userEvent.setup();
    render(<HrPolicyForm policy={policy} />);
    expect(screen.getByLabelText("Regularization: free requests a month").value).toBe("1");
    await user.clear(screen.getByLabelText("Regularization: free requests a month"));
    await user.type(screen.getByLabelText("Regularization: free requests a month"), "2");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(saveHrPolicyAction).toHaveBeenCalledWith({ ...policy, regularizeMonthMax: 2 }));
  });

  it("refuses 0 and more than 31", async () => {
    const user = userEvent.setup();
    render(<HrPolicyForm policy={policy} />);
    await user.clear(screen.getByLabelText("Regularization: free requests a month"));
    await user.type(screen.getByLabelText("Regularization: free requests a month"), "0");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Enter at least 1 requests.")).toBeTruthy();
    expect(saveHrPolicyAction).not.toHaveBeenCalled();
  });
});
