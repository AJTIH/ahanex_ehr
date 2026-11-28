// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";
import { YEAR_BASIS_CHOICES } from "@/features/leave-balance/constants/leave-balance-constants";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/leave-type/actions/leave-type-actions", () => ({ createLeaveTypeAction: vi.fn(), updateLeaveTypeAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createLeaveTypeAction, updateLeaveTypeAction } = await import("@/features/leave-type/actions/leave-type-actions");
const { notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { LeaveTypeForm } = await import("@/features/leave-type/components/leave-type-form");

const record = { id: 7, campus_id: 1, code: "ML", name: "Maternity", is_paid: 1, half_day_allowed: 0, counts_for_weekly_off: 1, gender_restriction: "FEMALE", doctors_only: 0, year_basis: "COMMON_DATE", is_active: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("LeaveTypeForm attendance sheet codes", () => {
  it("sends the three codes upper-cased (an empty box as none) when creating", async () => {
    createLeaveTypeAction.mockResolvedValue({ id: 9 });
    const user = userEvent.setup();
    render(<LeaveTypeForm />);
    await user.type(screen.getByLabelText("Code"), "sp");
    await user.type(screen.getByLabelText("Name"), "Study leave");
    await user.type(screen.getByLabelText("Full day"), "stl");
    await user.type(screen.getByLabelText("Half day, no punch"), "hdst");
    await user.click(screen.getByRole("button", { name: "Create leave type" }));
    await waitFor(() => expect(createLeaveTypeAction).toHaveBeenCalledWith(expect.objectContaining({ attendanceCode: "STL", halfDayCode: null, halfDayNoPunchCode: "HDST" })));
  });

  it("shows a FieldError for a code that is not allowed, and does not submit", async () => {
    const user = userEvent.setup();
    render(<LeaveTypeForm />);
    await user.type(screen.getByLabelText("Code"), "sp");
    await user.type(screen.getByLabelText("Name"), "Study leave");
    await user.type(screen.getByLabelText("Half day, worked the rest"), "A B");
    await user.click(screen.getByRole("button", { name: "Create leave type" }));
    expect(await screen.findByText("Use up to 8 capital letters, digits or hyphens.")).toBeTruthy();
    expect(createLeaveTypeAction).not.toHaveBeenCalled();
  });
});

describe("LeaveTypeForm", () => {
  it("shows FieldError messages for a blank code and name, and does not submit", async () => {
    const user = userEvent.setup();
    render(<LeaveTypeForm />);
    await user.click(screen.getByRole("button", { name: "Create leave type" }));
    expect(slotOf(await screen.findByText("Enter a name."))).toBe("field-error");
    expect(await screen.findByText("Enter a code.")).toBeTruthy();
    expect(createLeaveTypeAction).not.toHaveBeenCalled();
  });

  it("creates with the upper-cased code and the defaults, then returns to the list", async () => {
    createLeaveTypeAction.mockResolvedValue({ id: 9 });
    const user = userEvent.setup();
    render(<LeaveTypeForm />);
    await user.type(screen.getByLabelText("Code"), "sp");
    await user.type(screen.getByLabelText("Name"), "Study leave");
    await user.click(screen.getByRole("button", { name: "Create leave type" }));
    await waitFor(() =>
      expect(createLeaveTypeAction).toHaveBeenCalledWith({ code: "SP", name: "Study leave", isPaid: true, halfDayAllowed: false, countsForWeeklyOff: false, doctorsOnly: false, exemptFromDayLimits: false, requiresDirector: false, attendanceCode: null, halfDayCode: null, halfDayNoPunchCode: null, genderRestriction: "ANY", yearBasis: "COMMON_DATE" }),
    );
    expect(notifySaved).toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/settings/hrm/leave-types");
  });

  it("has the Who can take it select and the Doctors only box", () => {
    render(<LeaveTypeForm />);
    expect(screen.getByRole("combobox", { name: "Who can take it" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Doctors only" })).toBeTruthy();
  });

  it("edits: stored values are shown, the code is locked and the code is not sent", async () => {
    updateLeaveTypeAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<LeaveTypeForm record={record} />);
    expect(screen.getByLabelText("Code").value).toBe("ML");
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    expect(isChecked(screen.getByRole("checkbox", { name: "Active" }))).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Doctors only" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(updateLeaveTypeAction).toHaveBeenCalledWith(7, { name: "Maternity", isPaid: true, halfDayAllowed: false, countsForWeeklyOff: true, doctorsOnly: true, exemptFromDayLimits: false, requiresDirector: false, attendanceCode: null, halfDayCode: null, halfDayNoPunchCode: null, genderRestriction: "FEMALE", yearBasis: "COMMON_DATE", isActive: true }),
    );
  });

  it("shows the Year basis choices, each with its explanation and example, Common date selected by default", () => {
    render(<LeaveTypeForm />);
    expect(screen.getByRole("radiogroup", { name: "Year basis" })).toBeTruthy();
    for (const choice of YEAR_BASIS_CHOICES) {
      expect(screen.getByRole("radio", { name: choice.label })).toBeTruthy();
      expect(screen.getByText(choice.description)).toBeTruthy();
      expect(screen.getByText(choice.example)).toBeTruthy();
    }
    expect(isChecked(screen.getByRole("radio", { name: "Common date for everyone" }))).toBe(true);
    expect(isChecked(screen.getByRole("radio", { name: "Each person's own service year" }))).toBe(false);
  });

  it("creates with the chosen Year basis", async () => {
    createLeaveTypeAction.mockResolvedValue({ id: 9 });
    const user = userEvent.setup();
    render(<LeaveTypeForm />);
    await user.type(screen.getByLabelText("Code"), "sp");
    await user.type(screen.getByLabelText("Name"), "Study leave");
    await user.click(screen.getByRole("radio", { name: "Each person's own service year" }));
    await user.click(screen.getByRole("button", { name: "Create leave type" }));
    await waitFor(() =>
      expect(createLeaveTypeAction).toHaveBeenCalledWith({ code: "SP", name: "Study leave", isPaid: true, halfDayAllowed: false, countsForWeeklyOff: false, doctorsOnly: false, exemptFromDayLimits: false, requiresDirector: false, attendanceCode: null, halfDayCode: null, halfDayNoPunchCode: null, genderRestriction: "ANY", yearBasis: "SERVICE_YEAR" }),
    );
  });

  it("edits: the stored Year basis is selected and a change is sent", async () => {
    updateLeaveTypeAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<LeaveTypeForm record={{ ...record, year_basis: "SERVICE_YEAR" }} />);
    expect(isChecked(screen.getByRole("radio", { name: "Each person's own service year" }))).toBe(true);
    await user.click(screen.getByRole("radio", { name: "Common date for everyone" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(updateLeaveTypeAction).toHaveBeenCalledWith(7, { name: "Maternity", isPaid: true, halfDayAllowed: false, countsForWeeklyOff: true, doctorsOnly: false, exemptFromDayLimits: false, requiresDirector: false, attendanceCode: null, halfDayCode: null, halfDayNoPunchCode: null, genderRestriction: "FEMALE", yearBasis: "COMMON_DATE", isActive: true }),
    );
  });

  it("says under the Year basis that it cannot be changed once credits are posted, but leaves the choice open (the server guards it)", () => {
    render(<LeaveTypeForm record={record} />);
    expect(screen.getByText("Cannot be changed once credits are posted.")).toBeTruthy();
    expect(isDisabled(screen.getByRole("radio", { name: "Each person's own service year" }))).toBe(false);
  });

  it("shows the server's refusal of a year basis change and stays on the form", async () => {
    const message = "The year basis cannot be changed after credits have been posted for this leave type.";
    updateLeaveTypeAction.mockResolvedValue(actionError(errors.validation(message, { yearBasis: [message] })));
    const user = userEvent.setup();
    render(<LeaveTypeForm record={record} />);
    await user.click(screen.getByRole("radio", { name: "Each person's own service year" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
    expect(push).not.toHaveBeenCalled();
  });

  it("shows the server message and stays on the form when the save is refused", async () => {
    updateLeaveTypeAction.mockResolvedValue(actionError(errors.conflict("A leave type with this name already exists.")));
    const user = userEvent.setup();
    render(<LeaveTypeForm record={record} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/already exists/)).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it("has the info dialog button in the card header", () => {
    render(<LeaveTypeForm />);
    expect(screen.getByRole("button", { name: "About Leave types" })).toBeTruthy();
  });

  it("is read only without the Edit right", () => {
    render(<LeaveTypeForm record={record} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(isDisabled(screen.getByRole("radio", { name: "Common date for everyone" }))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });
});
