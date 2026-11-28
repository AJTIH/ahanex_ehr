// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

vi.mock("@/features/leave-balance/actions/leave-ledger-actions", () => ({ carryForwardAction: vi.fn(), lapseAwaitingAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const { carryForwardAction, lapseAwaitingAction } = await import("@/features/leave-balance/actions/leave-ledger-actions");
const { notifyError } = await import("@/lib/notify");
const { toast } = await import("sonner");
const { CarryForwardDialog, LapseDialog } = await import("@/features/leave-balance/components/carry-forward-dialog");

const row = {
  employmentId: 11,
  empNo: 1001,
  fullName: "Anu Thomas",
  leaveTypeId: 7,
  code: "CL",
  cycleStart: "2026-01-01",
  cycleEnd: "2026-12-31",
  remaining: "3.0",
  creditsPending: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

async function openCarry(props = {}) {
  const user = userEvent.setup();
  render(<CarryForwardDialog row={row} {...props} />);
  await user.click(screen.getByRole("button", { name: "Carry forward" }));
  await screen.findByRole("dialog");
  return user;
}

const daysBox = () => screen.getByLabelText("Days to carry forward");
const submit = () => within(screen.getByRole("dialog")).getByRole("button", { name: "Carry forward" });
const typeDays = async (user, text) => {
  await user.clear(daysBox());
  await user.type(daysBox(), text);
};

describe("CarryForwardDialog", () => {
  it("opens with everything that is waiting, named by Emp No, and says none of it lapses", async () => {
    await openCarry();
    expect(daysBox().value).toBe("3.0");
    expect(screen.getByText("3.0 days carried forward, 0.0 lapse")).toBeTruthy();
    expect(screen.getByText(/Emp No 1001 \(Anu Thomas\)/)).toBeTruthy();
    expect(screen.getByText(/CL of 1 Jan 2026 – 31 Dec 2026: 3\.0 days waiting\./)).toBeTruthy();
    expect(screen.queryByText(/emp id/i)).toBeNull();
  });

  it("explains live how many days are carried and how many lapse (exact tenths)", async () => {
    const user = await openCarry();
    await typeDays(user, "2");
    expect(screen.getByText("2.0 days carried forward, 1.0 lapse")).toBeTruthy();
    await typeDays(user, "0.1");
    expect(screen.getByText("0.1 days carried forward, 2.9 lapse")).toBeTruthy();
    await typeDays(user, "2.5");
    expect(screen.getByText("2.5 days carried forward, 0.5 lapse")).toBeTruthy();
  });

  it("cannot carry more than what is waiting: the text turns into the limit and the submit is blocked", async () => {
    const user = await openCarry();
    await typeDays(user, "3.5");
    expect(screen.queryByText(/days carried forward/)).toBeNull();
    expect(screen.getByText("Up to 3.0 days. The rest of the old balance lapses.")).toBeTruthy();
    await user.type(screen.getByLabelText("Reason"), "Agreed by the HR head");
    await user.click(submit());
    expect(await screen.findByText("At most 3.0 days are waiting; enter that or less.")).toBeTruthy();
    expect(carryForwardAction).not.toHaveBeenCalled();
  });

  it("requires more than 0 days", async () => {
    const user = await openCarry();
    await typeDays(user, "0");
    await user.type(screen.getByLabelText("Reason"), "Agreed by the HR head");
    await user.click(submit());
    expect(await screen.findByText("Enter more than 0 days.")).toBeTruthy();
    expect(carryForwardAction).not.toHaveBeenCalled();
  });

  it("requires a reason", async () => {
    const user = await openCarry();
    await user.click(submit());
    expect(await screen.findByText("Enter the reason (at least 3 characters).")).toBeTruthy();
    expect(carryForwardAction).not.toHaveBeenCalled();
  });

  it("sends the leave type, the old year, the days as text and the reason, then reports what was carried and lapsed", async () => {
    carryForwardAction.mockResolvedValue({ carried: "2.0", lapsed: "1.0", capped: false });
    const user = await openCarry();
    await typeDays(user, "2");
    await user.type(screen.getByLabelText("Reason"), "Agreed by the HR head");
    await user.click(submit());
    await waitFor(() => expect(carryForwardAction).toHaveBeenCalledWith(11, { leaveTypeId: 7, cycleStart: "2026-01-01", days: "2", note: "Agreed by the HR head" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toast.success.mock.calls[0][0]).toBe("2.0 days carried forward, 1.0 lapsed");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("tells HR when the new year's maximum balance cut the amount carried", async () => {
    carryForwardAction.mockResolvedValue({ carried: "1.0", lapsed: "2.0", capped: true });
    const user = await openCarry();
    await user.type(screen.getByLabelText("Reason"), "Agreed by the HR head");
    await user.click(submit());
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toast.success.mock.calls[0][1].description).toMatch(/maximum balance/);
  });

  it("keeps the dialog open and shows the server's message when it is refused", async () => {
    carryForwardAction.mockResolvedValue({ __actionError: "Someone else has already decided this old balance. Reload the list." });
    const user = await openCarry();
    await user.type(screen.getByLabelText("Reason"), "Agreed by the HR head");
    await user.click(submit());
    expect(await screen.findByText("Someone else has already decided this old balance. Reload the list.")).toBeTruthy();
    expect(notifyError).toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("is off while the old year still has credits to post", () => {
    render(<CarryForwardDialog row={{ ...row, creditsPending: true }} />);
    expect(isDisabled(screen.getByRole("button", { name: "Carry forward" }))).toBe(true);
  });
});

describe("LapseDialog", () => {
  async function openLapse(props = {}) {
    const user = userEvent.setup();
    render(<LapseDialog row={row} {...props} />);
    await user.click(screen.getByRole("button", { name: "Lapse" }));
    await screen.findByRole("dialog");
    return user;
  }

  it("asks for confirmation naming the employee by Emp No and the days that lapse", async () => {
    await openLapse();
    expect(screen.getByText(/Emp No 1001 \(Anu Thomas\)/)).toBeTruthy();
    expect(screen.getByText(/3\.0 days waiting\. All of it will lapse/)).toBeTruthy();
  });

  it("requires a reason", async () => {
    const user = await openLapse();
    await user.click(screen.getByRole("button", { name: "Lapse the balance" }));
    expect(await screen.findByText("Enter the reason (at least 3 characters).")).toBeTruthy();
    expect(lapseAwaitingAction).not.toHaveBeenCalled();
  });

  it("sends the leave type, the old year and the reason, then reports the days that lapsed", async () => {
    lapseAwaitingAction.mockResolvedValue({ lapsed: "3.0" });
    const user = await openLapse();
    await user.type(screen.getByLabelText("Reason"), "Not carried by policy");
    await user.click(screen.getByRole("button", { name: "Lapse the balance" }));
    await waitFor(() => expect(lapseAwaitingAction).toHaveBeenCalledWith(11, { leaveTypeId: 7, cycleStart: "2026-01-01", note: "Not carried by policy" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("3.0 days lapsed"));
  });

  it("is off while the old year still has credits to post", () => {
    render(<LapseDialog row={{ ...row, creditsPending: true }} />);
    expect(isDisabled(screen.getByRole("button", { name: "Lapse" }))).toBe(true);
  });
});
