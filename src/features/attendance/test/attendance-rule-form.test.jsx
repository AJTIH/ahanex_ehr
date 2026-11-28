// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));
vi.mock("@/features/attendance/actions/attendance-rule-actions", () => ({ createAttendanceRuleAction: vi.fn(), updateAttendanceRuleAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createAttendanceRuleAction, updateAttendanceRuleAction } = await import("@/features/attendance/actions/attendance-rule-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { AttendanceRuleForm } = await import("@/features/attendance/components/attendance-rule-form");
const { DEFAULT_RULE_VALUES } = await import("@/features/attendance/constants/attendance-rule-constants");

const ORGS = [{ id: 3, name: "Hospital" }, { id: 4, name: "Dental College" }];
const SAVED = { id: 9, code: "WARD", name: "Ward staff", organizationId: 3, organizationName: "Hospital", ...DEFAULT_RULE_VALUES, isActive: true, updatedToken: "2026-11-25T10:00:00.000Z" };
const DEFAULT_RULE = { ...SAVED, id: 1, code: "DEFAULT", name: "Default (all organizations)", organizationId: null, organizationName: null };

const setNumber = async (user, label, value) => {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  if (value !== "") await user.type(input, value);
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  createAttendanceRuleAction.mockResolvedValue({ id: 21 });
  updateAttendanceRuleAction.mockResolvedValue({ id: 9, changed: true });
});

describe("AttendanceRuleForm - the values", () => {
  it("a new rule starts with the policy's numbers", () => {
    render(<AttendanceRuleForm organizations={ORGS} />);
    expect(screen.getByLabelText("Grace per day (minutes)").value).toBe("30");
    expect(screen.getByLabelText("Grace per month (minutes)").value).toBe("90");
    expect(screen.getByLabelText("Early-going tolerance (minutes)").value).toBe("0");
    expect(screen.getByLabelText("Punches closer than (minutes) count as one").value).toBe("5");
    expect(screen.getByLabelText("Regularise within (days)").value).toBe("2");
    expect(screen.getByRole("button", { name: "Create rule" })).toBeTruthy();
  });

  it("an existing rule shows its numbers, and its code cannot be changed", () => {
    render(<AttendanceRuleForm rule={{ ...SAVED, lateGraceDayMinutes: 45 }} organizations={ORGS} />);
    expect(screen.getByLabelText("Grace per day (minutes)").value).toBe("45");
    expect(screen.getByLabelText("Code").disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  });
});

describe("AttendanceRuleForm - the live worked examples", () => {
  it("changing the daily grace to 45 changes the examples at once", async () => {
    const user = userEvent.setup();
    render(<AttendanceRuleForm organizations={ORGS} />);
    expect(screen.getByText(/35 min is over the 30-minute daily limit/)).toBeTruthy();
    await setNumber(user, "Grace per day (minutes)", "45");
    expect(await screen.findByText(/50 min is over the 45-minute daily limit/)).toBeTruthy();
    expect(screen.queryByText(/35 min is over the 30-minute daily limit/)).toBeNull();
  });

  it("changing the early-going tolerance to 10 changes the early example to 30 minutes", async () => {
    const user = userEvent.setup();
    render(<AttendanceRuleForm organizations={ORGS} />);
    await setNumber(user, "Early-going tolerance (minutes)", "10");
    expect(await screen.findByText("Early going 30 min. Half-day deduction.")).toBeTruthy();
  });

  it("while a number is blank the examples keep showing (the last good numbers)", async () => {
    const user = userEvent.setup();
    render(<AttendanceRuleForm organizations={ORGS} />);
    await setNumber(user, "Grace per day (minutes)", "");
    expect(document.querySelectorAll("[data-example]").length).toBeGreaterThanOrEqual(6);
  });
});

describe("AttendanceRuleForm - validation", () => {
  async function fillRequired(user) {
    await user.type(screen.getByLabelText("Code"), "ward");
    await user.type(screen.getByLabelText("Name"), "Ward staff");
  }

  it("a daily grace above the monthly one shows the message and does not save", async () => {
    const user = userEvent.setup();
    render(<AttendanceRuleForm organizations={ORGS} />);
    await fillRequired(user);
    await setNumber(user, "Grace per day (minutes)", "100");
    await user.click(screen.getByRole("button", { name: "Create rule" }));
    expect(await screen.findByText("The daily grace cannot be more than the monthly grace.")).toBeTruthy();
    expect(createAttendanceRuleAction).not.toHaveBeenCalled();
  });

  it("a blank number is an error, not 0", async () => {
    const user = userEvent.setup();
    render(<AttendanceRuleForm organizations={ORGS} />);
    await fillRequired(user);
    await setNumber(user, "Punches closer than (minutes) count as one", "");
    await user.click(screen.getByRole("button", { name: "Create rule" }));
    expect(await screen.findByText("Enter the minutes for a double tap.")).toBeTruthy();
    expect(createAttendanceRuleAction).not.toHaveBeenCalled();
  });

  it("a number out of range shows its bounds", async () => {
    const user = userEvent.setup();
    render(<AttendanceRuleForm organizations={ORGS} />);
    await fillRequired(user);
    await setNumber(user, "Early-going tolerance (minutes)", "241");
    await user.click(screen.getByRole("button", { name: "Create rule" }));
    expect(await screen.findByText("Enter the early-going tolerance in minutes from 0 to 240.")).toBeTruthy();
  });

  it("the code and the name are required", async () => {
    const user = userEvent.setup();
    render(<AttendanceRuleForm organizations={ORGS} />);
    await user.click(screen.getByRole("button", { name: "Create rule" }));
    expect(await screen.findByText("Enter a code.")).toBeTruthy();
    expect(screen.getByText("Enter a name.")).toBeTruthy();
  });
});

describe("AttendanceRuleForm - saving", () => {
  it("a new default-scope rule is created once, with numbers (not text) and no organization", async () => {
    const user = userEvent.setup();
    render(<AttendanceRuleForm organizations={ORGS} />);
    await user.type(screen.getByLabelText("Code"), "ward");
    await user.type(screen.getByLabelText("Name"), "Ward staff");
    await user.click(screen.getByRole("button", { name: "Create rule" }));
    await waitFor(() => expect(createAttendanceRuleAction).toHaveBeenCalledTimes(1));
    expect(createAttendanceRuleAction).toHaveBeenCalledWith(
      expect.objectContaining({ code: "WARD", name: "Ward staff", organizationId: null, lateGraceDayMinutes: 30, lateGraceMonthMinutes: 90, latePenalty: "HALF_DAY", earlyToleranceMinutes: 0, doubleTapMinutes: 5, isActive: true }),
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith("/settings/hrm/attendance-rules"));
    expect(notifySaved).toHaveBeenCalled();
  });

  it("the organization chosen is sent as a number", async () => {
    const user = userEvent.setup();
    render(<AttendanceRuleForm organizations={ORGS} />);
    await user.type(screen.getByLabelText("Code"), "dental");
    await user.type(screen.getByLabelText("Name"), "Dental staff");
    await user.click(screen.getByRole("combobox", { name: "Applies to" }));
    await user.click(await screen.findByRole("option", { name: "Dental College" }));
    await user.click(screen.getByRole("button", { name: "Create rule" }));
    await waitFor(() => expect(createAttendanceRuleAction).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 4, code: "DENTAL" })));
  });

  it("an edit sends the token of the rule it loaded, never the code", async () => {
    const user = userEvent.setup();
    render(<AttendanceRuleForm rule={SAVED} organizations={ORGS} />);
    await setNumber(user, "Grace per day (minutes)", "45");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateAttendanceRuleAction).toHaveBeenCalledTimes(1));
    const [id, payload] = updateAttendanceRuleAction.mock.calls[0];
    expect(id).toBe(9);
    expect(payload).toMatchObject({ lateGraceDayMinutes: 45, organizationId: 3, expectedUpdatedAt: "2026-11-25T10:00:00.000Z" });
    expect(payload).not.toHaveProperty("code");
  });

  it("a conflict from the server is shown and the values stay", async () => {
    createAttendanceRuleAction.mockResolvedValue({ __actionError: "An active rule already exists for this organization." });
    const user = userEvent.setup();
    render(<AttendanceRuleForm organizations={ORGS} />);
    await user.type(screen.getByLabelText("Code"), "ward");
    await user.type(screen.getByLabelText("Name"), "Ward staff");
    await setNumber(user, "Grace per day (minutes)", "20");
    await user.click(screen.getByRole("button", { name: "Create rule" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "An active rule already exists for this organization.");
    expect(notifyError).toHaveBeenCalledWith("Couldn't save the attendance rule", "An active rule already exists for this organization.");
    expect(screen.getByLabelText("Grace per day (minutes)").value).toBe("20");
    expect(push).not.toHaveBeenCalled();
  });

  it("offline: Save is disabled and a connection is asked for", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<AttendanceRuleForm organizations={ORGS} />);
    expect(screen.getByRole("button", { name: "Create rule" }).disabled).toBe(true);
    expect(screen.getByText(/You're offline/)).toBeTruthy();
  });
});

describe("AttendanceRuleForm - read-only and the default rule", () => {
  it("without the Edit right everything is disabled and there is no Save, but the examples still work", () => {
    render(<AttendanceRuleForm rule={SAVED} organizations={ORGS} readOnly />);
    expect(screen.getByLabelText("Grace per day (minutes)").disabled).toBe(true);
    expect(screen.getByLabelText("Name").disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    expect(document.querySelectorAll("[data-example]").length).toBe(8);
  });

  it("the default rule: the organization is fixed to all organizations and it cannot be switched off", () => {
    render(<AttendanceRuleForm rule={DEFAULT_RULE} organizations={ORGS} />);
    expect(screen.getByRole("combobox", { name: "Applies to" }).disabled).toBe(true);
    expect(screen.getByText("The default rule applies to every organization.")).toBeTruthy();
    const active = screen.getByRole("checkbox", { name: /Active/ });
    expect(isChecked(active)).toBe(true);
    expect(active.disabled).toBe(true);
  });

  it("an organization's rule can be switched off", async () => {
    const user = userEvent.setup();
    render(<AttendanceRuleForm rule={SAVED} organizations={ORGS} />);
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateAttendanceRuleAction).toHaveBeenCalledWith(9, expect.objectContaining({ isActive: false })));
  });
});
