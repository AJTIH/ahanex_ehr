// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/shift/actions/shift-actions", () => ({ createShiftAction: vi.fn(), updateShiftAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createShiftAction, updateShiftAction } = await import("@/features/shift/actions/shift-actions");
const { notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { ShiftForm } = await import("@/features/shift/components/shift-form");

const record = {
  id: 7, campus_id: 1, code: "M", name: "Morning", kind: "WORK", start_time: "07:00", end_time: "15:00", crosses_midnight: 0, break_start: "11:00", break_end: "11:30",
  in_window_start: null, in_window_end: null, out_window_start: null, out_window_end: null, is_night_shift: 0, is_active: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("ShiftForm", () => {
  it("shows FieldError messages for a blank code, name and times, and does not submit", async () => {
    const user = userEvent.setup();
    render(<ShiftForm />);
    await user.click(screen.getByRole("button", { name: "Create shift" }));
    expect(slotOf(await screen.findByText("Enter a name."))).toBe("field-error");
    expect(await screen.findByText("Enter a code.")).toBeTruthy();
    expect(await screen.findByText("Enter the start time.")).toBeTruthy();
    expect(createShiftAction).not.toHaveBeenCalled();
  });

  it("shows the time fields for a work shift", () => {
    render(<ShiftForm />);
    for (const label of ["Start time", "End time", "Break start", "Break end", "Punch-in window from", "Punch-out window until"]) expect(screen.getByLabelText(label)).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Ends after midnight" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Night shift" })).toBeTruthy();
  });

  it("hides the time fields for the off kinds", () => {
    render(<ShiftForm record={{ ...record, kind: "WEEKLY_OFF", start_time: null, end_time: null, break_start: null, break_end: null }} />);
    expect(screen.queryByLabelText("Start time")).toBeNull();
    expect(screen.queryByLabelText("Break start")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Ends after midnight" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Night shift" })).toBeNull();
  });

  it("creates with the upper-cased code and the times, then returns to the list", async () => {
    createShiftAction.mockResolvedValue({ id: 9 });
    const user = userEvent.setup();
    render(<ShiftForm />);
    await user.type(screen.getByLabelText("Code"), "ev");
    await user.type(screen.getByLabelText("Name"), "Evening");
    await user.type(screen.getByLabelText("Start time"), "1500");
    await user.type(screen.getByLabelText("End time"), "2300");
    await user.click(screen.getByRole("button", { name: "Create shift" }));
    await waitFor(() =>
      expect(createShiftAction).toHaveBeenCalledWith(
        expect.objectContaining({ code: "EV", name: "Evening", kind: "WORK", startTime: "15:00", endTime: "23:00", crossesMidnight: false, breakStart: null, isNightShift: false }),
      ),
    );
    expect(notifySaved).toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/settings/hrm/shifts");
  });

  it("says so when the end is not after the start", async () => {
    const user = userEvent.setup();
    render(<ShiftForm />);
    await user.type(screen.getByLabelText("Code"), "x");
    await user.type(screen.getByLabelText("Name"), "Odd");
    await user.type(screen.getByLabelText("Start time"), "1900");
    await user.type(screen.getByLabelText("End time"), "0700");
    await user.click(screen.getByRole("button", { name: "Create shift" }));
    expect(await screen.findByText(/must be after the start time/)).toBeTruthy();
    expect(createShiftAction).not.toHaveBeenCalled();
  });

  it("edits: stored values are shown, the code is locked and the code is not sent", async () => {
    updateShiftAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<ShiftForm record={record} />);
    expect(screen.getByLabelText("Code").value).toBe("M");
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    expect(screen.getByLabelText("Start time").value).toBe("07:00");
    expect(isChecked(screen.getByRole("checkbox", { name: "Active" }))).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Night shift" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(updateShiftAction).toHaveBeenCalledWith(
        7,
        expect.objectContaining({ name: "Morning", kind: "WORK", startTime: "07:00", endTime: "15:00", breakStart: "11:00", breakEnd: "11:30", isNightShift: true, isActive: true }),
      ),
    );
    expect(updateShiftAction.mock.calls[0][1]).not.toHaveProperty("code");
  });

  it("shows the server message and stays on the form when the save is refused", async () => {
    updateShiftAction.mockResolvedValue(actionError(errors.conflict("Shift not saved: already exists.")));
    const user = userEvent.setup();
    render(<ShiftForm record={record} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it("has the info dialog button in the card header", () => {
    render(<ShiftForm />);
    expect(screen.getByRole("button", { name: "About Shifts" })).toBeTruthy();
  });

  it("is read only without the Edit right", () => {
    render(<ShiftForm record={record} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Start time"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });
});
