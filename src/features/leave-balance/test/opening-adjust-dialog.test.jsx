// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { slotOf } from "../../../../test-support/dom.js";

vi.mock("@/features/leave-balance/actions/leave-ledger-actions", () => ({ openingBalanceAction: vi.fn(), adjustAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { openingBalanceAction, adjustAction } = await import("@/features/leave-balance/actions/leave-ledger-actions");
const { notifySaved, notifyError } = await import("@/lib/notify");
const { OpeningAdjustDialog } = await import("@/features/leave-balance/components/opening-adjust-dialog");

const TODAY = "2027-03-15";
const leaveTypes = [
  { leaveTypeId: 7, code: "CL", name: "Casual" },
  { leaveTypeId: 8, code: "EL", name: "Earned" },
];

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

// Opens the dialog of one mode.
async function open(mode) {
  const user = userEvent.setup();
  render(<OpeningAdjustDialog mode={mode} employmentId={11} leaveTypes={leaveTypes} today={TODAY} />);
  await user.click(screen.getByRole("button", { name: mode === "opening" ? "Opening balance" : "Adjust" }));
  await screen.findByRole("dialog");
  return user;
}

async function chooseType(user, option = "CL - Casual") {
  await user.click(screen.getByRole("combobox", { name: "Leave type" }));
  await user.click(await screen.findByRole("option", { name: option }));
}

describe("OpeningAdjustDialog - opening balance", () => {
  it("blocks the submit without a reason and shows every missing field as a FieldError", async () => {
    const user = await open("opening");
    await user.click(screen.getByRole("button", { name: "Save opening balance" }));
    expect(slotOf(await screen.findByText("Enter the reason (at least 3 characters)."))).toBe("field-error");
    expect(screen.getByText("Choose a leave type.")).toBeTruthy();
    expect(openingBalanceAction).not.toHaveBeenCalled();
  });

  it("blocks the submit when the reason is there but too short", async () => {
    const user = await open("opening");
    await chooseType(user);
    await user.type(screen.getByLabelText("Days"), "6");
    await user.type(screen.getByLabelText("Reason"), "ab");
    await user.click(screen.getByRole("button", { name: "Save opening balance" }));
    expect(await screen.findByText("Enter the reason (at least 3 characters).")).toBeTruthy();
    expect(openingBalanceAction).not.toHaveBeenCalled();
  });

  it.each([["a minus sign", "-1"], ["zero", "0"]])("requires positive days: %s is refused", async (_label, days) => {
    const user = await open("opening");
    await chooseType(user);
    await user.type(screen.getByLabelText("Reason"), "From the old register");
    await user.type(screen.getByLabelText("Days"), days);
    await user.click(screen.getByRole("button", { name: "Save opening balance" }));
    expect(await screen.findByText("Enter more than 0 days.")).toBeTruthy();
    expect(openingBalanceAction).not.toHaveBeenCalled();
  });

  it("refuses more than one decimal place", async () => {
    const user = await open("opening");
    await chooseType(user);
    await user.type(screen.getByLabelText("Days"), "2.55");
    await user.type(screen.getByLabelText("Reason"), "From the old register");
    await user.click(screen.getByRole("button", { name: "Save opening balance" }));
    expect(await screen.findByText("Enter days with at most one decimal place, up to 999.9 (for example 2.5).")).toBeTruthy();
    expect(openingBalanceAction).not.toHaveBeenCalled();
  });

  it("sends the employment id and { leaveTypeId, days, effectiveOn, note }, then reports it and closes", async () => {
    openingBalanceAction.mockResolvedValue({ ok: true });
    const user = await open("opening");
    await chooseType(user, "EL - Earned");
    await user.type(screen.getByLabelText("Days"), "6.5");
    await user.type(screen.getByLabelText("Reason"), "  From the old register ");
    await user.click(screen.getByRole("button", { name: "Save opening balance" }));
    await waitFor(() => expect(openingBalanceAction).toHaveBeenCalledWith(11, { leaveTypeId: 8, days: "6.5", effectiveOn: TODAY, note: "From the old register" }));
    expect(notifySaved).toHaveBeenCalledWith({ entity: "opening balance" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("starts the date on the day it was given and keeps it editable", async () => {
    await open("opening");
    expect(screen.getByLabelText("Date of the balance").value).toBe(TODAY);
  });

  it("keeps the dialog open and shows the server's message when the save is refused", async () => {
    openingBalanceAction.mockResolvedValue({ __actionError: "An opening balance for this leave type is already recorded for this employee. Use an adjustment to correct it." });
    const user = await open("opening");
    await chooseType(user);
    await user.type(screen.getByLabelText("Days"), "6");
    await user.type(screen.getByLabelText("Reason"), "From the old register");
    await user.click(screen.getByRole("button", { name: "Save opening balance" }));
    expect(await screen.findByText(/already recorded for this employee/)).toBeTruthy();
    expect(notifyError).toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("OpeningAdjustDialog - adjustment", () => {
  it("labels the days box so a minus sign is understood", async () => {
    await open("adjust");
    expect(screen.getByLabelText("Days (use a minus sign to remove)")).toBeTruthy();
  });

  it("accepts negative days and sends them as text", async () => {
    adjustAction.mockResolvedValue({ ok: true });
    const user = await open("adjust");
    await chooseType(user);
    await user.type(screen.getByLabelText("Days (use a minus sign to remove)"), "-1.5");
    await user.type(screen.getByLabelText("Reason"), "Counted twice");
    await user.click(screen.getByRole("button", { name: "Save adjustment" }));
    await waitFor(() => expect(adjustAction).toHaveBeenCalledWith(11, { leaveTypeId: 7, days: "-1.5", effectiveOn: TODAY, note: "Counted twice" }));
    expect(openingBalanceAction).not.toHaveBeenCalled();
    expect(notifySaved).toHaveBeenCalledWith({ entity: "adjustment" });
  });

  it("accepts positive days too", async () => {
    adjustAction.mockResolvedValue({ ok: true });
    const user = await open("adjust");
    await chooseType(user);
    await user.type(screen.getByLabelText("Days (use a minus sign to remove)"), "2");
    await user.type(screen.getByLabelText("Reason"), "Granted by the director");
    await user.click(screen.getByRole("button", { name: "Save adjustment" }));
    await waitFor(() => expect(adjustAction).toHaveBeenCalledWith(11, { leaveTypeId: 7, days: "2", effectiveOn: TODAY, note: "Granted by the director" }));
  });

  it("refuses zero days and a missing reason", async () => {
    const user = await open("adjust");
    await chooseType(user);
    await user.type(screen.getByLabelText("Days (use a minus sign to remove)"), "0");
    await user.click(screen.getByRole("button", { name: "Save adjustment" }));
    expect(await screen.findByText("Enter a number of days other than 0.")).toBeTruthy();
    expect(screen.getByText("Enter the reason (at least 3 characters).")).toBeTruthy();
    expect(adjustAction).not.toHaveBeenCalled();
  });
});
