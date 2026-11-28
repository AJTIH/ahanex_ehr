// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/holiday/actions/holiday-actions", () => ({ createHolidayAction: vi.fn(), updateHolidayAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createHolidayAction, updateHolidayAction } = await import("@/features/holiday/actions/holiday-actions");
const { notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { HolidayForm } = await import("@/features/holiday/components/holiday-form");

const record = { id: 7, campus_id: 1, holiday_date: "2026-01-26", name: "Republic Day", holiday_type: "NATIONAL", is_active: 1 };
// A date input is filled with a change event (jsdom has no date picker to type into).
const setDate = (value) => fireEvent.change(screen.getByLabelText("Date"), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("HolidayForm", () => {
  it("shows FieldError messages for a blank date and name, and does not submit", async () => {
    const user = userEvent.setup();
    render(<HolidayForm />);
    await user.click(screen.getByRole("button", { name: "Create holiday" }));
    expect(slotOf(await screen.findByText("Enter a name."))).toBe("field-error");
    expect(await screen.findByText("Enter the date.")).toBeTruthy();
    expect(createHolidayAction).not.toHaveBeenCalled();
  });

  it("preselects 1 January of the year chosen on the list", () => {
    render(<HolidayForm defaultYear={2027} />);
    expect(screen.getByLabelText("Date").value).toBe("2027-01-01");
  });

  it("shows the weekday of the chosen date", async () => {
    render(<HolidayForm />);
    setDate("2026-01-26");
    expect(await screen.findByText("Monday")).toBeTruthy();
  });

  it("refuses a date that does not exist and does not submit", async () => {
    const user = userEvent.setup();
    render(<HolidayForm />);
    await user.type(screen.getByLabelText("Name"), "Odd day");
    // jsdom drops an impossible value from a date input, so the field reads as empty here; the schema's own message for a
    // non-existent day is covered in the validation test.
    setDate("2026-02-30");
    await user.click(screen.getByRole("button", { name: "Create holiday" }));
    expect(await screen.findByText(/Enter the date\.|does not exist|valid date/)).toBeTruthy();
    expect(createHolidayAction).not.toHaveBeenCalled();
  });

  it("creates with the date, name and type, then returns to the list of that year", async () => {
    createHolidayAction.mockResolvedValue({ id: 9 });
    const user = userEvent.setup();
    render(<HolidayForm />);
    setDate("2026-08-26");
    await user.type(screen.getByLabelText("Name"), "Onam");
    await user.click(screen.getByRole("button", { name: "Create holiday" }));
    await waitFor(() => expect(createHolidayAction).toHaveBeenCalledWith({ holidayDate: "2026-08-26", name: "Onam", holidayType: "FESTIVAL" }));
    expect(notifySaved).toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/settings/hrm/holidays?year=2026");
  });

  it("has the type as a labelled select showing the plain label", () => {
    render(<HolidayForm />);
    const type = screen.getByRole("combobox", { name: "Type" });
    expect(type.textContent).toContain("Festival");
  });

  it("edits: stored values are shown, and Active is sent", async () => {
    updateHolidayAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<HolidayForm record={record} />);
    expect(screen.getByLabelText("Date").value).toBe("2026-01-26");
    expect(screen.getByLabelText("Name").value).toBe("Republic Day");
    expect(isChecked(screen.getByRole("checkbox", { name: "Active" }))).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateHolidayAction).toHaveBeenCalledWith(7, { holidayDate: "2026-01-26", name: "Republic Day", holidayType: "NATIONAL", isActive: false }));
  });

  it("shows the server message and stays on the form when the save is refused", async () => {
    updateHolidayAction.mockResolvedValue(actionError(errors.conflict("A holiday with this date and name already exists.")));
    const user = userEvent.setup();
    render(<HolidayForm record={record} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByRole("alert")).textContent).toContain("already exists");
    expect(push).not.toHaveBeenCalled();
  });

  it("has the info dialog button in the card header", () => {
    render(<HolidayForm />);
    expect(screen.getByRole("button", { name: "About Holidays" })).toBeTruthy();
  });

  it("is read only without the Edit right", () => {
    render(<HolidayForm record={record} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Date"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });
});
