// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/wage/actions/wage-actions", () => ({
  addPayLineAction: vi.fn(),
  changePayLineAction: vi.fn(),
  endPayLineAction: vi.fn(),
  voidPayLineAction: vi.fn(),
  copyPayLinesAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: vi.fn(() => true) }));

const { addPayLineAction, changePayLineAction, voidPayLineAction } = await import("@/features/wage/actions/wage-actions");
const { useOnlineStatus } = await import("@/hooks/use-online-status");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { AddPayLineDialog } = await import("@/features/wage/components/add-pay-line-dialog");
const { ChangePayLineDialog } = await import("@/features/wage/components/change-pay-line-dialog");
const { VoidPayLineDialog } = await import("@/features/wage/components/void-pay-line-dialog");

const heads = [{ id: 5, name: "Basic + DA", kind: "EARNING" }, { id: 7, name: "Hostel fee", kind: "DEDUCTION" }];
const line = { id: 10, employeeId: 41, payHeadId: 5, headName: "Basic + DA", kind: "EARNING", isCodeWage: true, amount: "1500.10", effectiveFrom: "2026-02-01", effectiveTo: null, voidedAt: null, canChange: true, canVoid: true };

beforeEach(() => {
  vi.clearAllMocks();
  useOnlineStatus.mockReturnValue(true);
});

describe("AddPayLineDialog", () => {
  const open = async () => {
    const user = userEvent.setup();
    render(<AddPayLineDialog employeeId={41} heads={heads} />);
    await user.click(screen.getByRole("button", { name: "Add pay line" }));
    return user;
  };
  const submit = (user) => user.click(screen.getAllByRole("button", { name: "Add pay line" }).at(-1));

  it("offers only the heads it was given, naming a deduction as one", async () => {
    const user = await open();
    await user.click(screen.getByLabelText("Pay head"));
    expect(await screen.findByRole("option", { name: "Basic + DA" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Hostel fee (deduction)" })).toBeTruthy();
  });

  it("will not submit without a head, then without a valid amount", async () => {
    const user = await open();
    await submit(user);
    expect(await screen.findByText("Choose a pay head.")).toBeTruthy();
    await user.click(screen.getByLabelText("Pay head"));
    await user.click(await screen.findByRole("option", { name: "Basic + DA" }));
    await user.type(screen.getByLabelText("Amount (₹ per month)"), "12.345");
    await submit(user);
    expect(await screen.findByText("Enter a monthly amount greater than 0, with up to 2 decimals.")).toBeTruthy();
    expect(addPayLineAction).not.toHaveBeenCalled();
  });

  it("sends the head as a number and the amount as the typed string", async () => {
    addPayLineAction.mockResolvedValue({ id: 100, employeeId: 41 });
    const user = await open();
    await user.click(screen.getByLabelText("Pay head"));
    await user.click(await screen.findByRole("option", { name: "Basic + DA" }));
    await user.type(screen.getByLabelText("Amount (₹ per month)"), "1500.10");
    const day = screen.getByLabelText("Starts on");
    await user.clear(day);
    await user.type(day, "2026-03-01");
    await submit(user);
    await waitFor(() => expect(addPayLineAction).toHaveBeenCalledWith(41, { payHeadId: 5, amount: "1500.10", effectiveFrom: "2026-03-01" }));
  });

  it("shows the server's message when the line is refused", async () => {
    addPayLineAction.mockResolvedValue(actionError(errors.conflict("This employee already has a pay line for this head from 2026-02-01.")));
    const user = await open();
    await user.click(screen.getByLabelText("Pay head"));
    await user.click(await screen.findByRole("option", { name: "Basic + DA" }));
    await user.type(screen.getByLabelText("Amount (₹ per month)"), "1500");
    await submit(user);
    expect(await screen.findByText("This employee already has a pay line for this head from 2026-02-01.")).toBeTruthy();
  });

  it("cannot be submitted while offline", async () => {
    useOnlineStatus.mockReturnValue(false);
    await open();
    expect(screen.getByText(/needs a connection/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Add pay line" }).at(-1).disabled).toBe(true);
  });
});

describe("ChangePayLineDialog", () => {
  it("proposes a day after the line's start and sends the new amount as typed", async () => {
    changePayLineAction.mockResolvedValue({ id: 11, employeeId: 41 });
    const user = userEvent.setup();
    render(<ChangePayLineDialog line={line} />);
    await user.click(screen.getByRole("button", { name: "Change Basic + DA" }));
    const day = screen.getByLabelText("Takes effect on");
    expect(day.value > "2026-02-01").toBe(true);
    await user.clear(day);
    await user.type(day, "2026-05-01");
    await user.type(screen.getByLabelText("New amount (₹ per month)"), "1700");
    await user.click(screen.getByRole("button", { name: "Change amount" }));
    await waitFor(() => expect(changePayLineAction).toHaveBeenCalledWith(10, { amount: "1700", effectiveFrom: "2026-05-01" }));
  });

  it("will not submit an invalid amount", async () => {
    const user = userEvent.setup();
    render(<ChangePayLineDialog line={line} />);
    await user.click(screen.getByRole("button", { name: "Change Basic + DA" }));
    await user.type(screen.getByLabelText("New amount (₹ per month)"), "0");
    await user.click(screen.getByRole("button", { name: "Change amount" }));
    expect(await screen.findByText("Enter a monthly amount greater than 0, with up to 2 decimals.")).toBeTruthy();
    expect(changePayLineAction).not.toHaveBeenCalled();
  });
});

describe("VoidPayLineDialog", () => {
  it("stays open and shows the server's message when the void is refused", async () => {
    voidPayLineAction.mockResolvedValue(actionError(errors.validation("Only the latest pay line of a head can be voided.")));
    const user = userEvent.setup();
    render(<VoidPayLineDialog line={line} />);
    await user.click(screen.getByRole("button", { name: "Void Basic + DA" }));
    await user.click(screen.getByRole("button", { name: "Void pay line" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Only the latest pay line of a head can be voided.");
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(voidPayLineAction).toHaveBeenCalledWith(10);
  });

  it("closes after a successful void", async () => {
    voidPayLineAction.mockResolvedValue({ id: 10, employeeId: 41 });
    const user = userEvent.setup();
    render(<VoidPayLineDialog line={line} />);
    await user.click(screen.getByRole("button", { name: "Void Basic + DA" }));
    await user.click(screen.getByRole("button", { name: "Void pay line" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});
