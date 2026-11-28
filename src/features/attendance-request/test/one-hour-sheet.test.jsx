// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/features/attendance-request/actions/attendance-request-actions", () => ({ previewOneHourAction: vi.fn(), submitOneHourAction: vi.fn() }));

const { OneHourSheet } = await import("@/features/attendance-request/components/one-hour-sheet");
const { previewOneHourAction, submitOneHourAction } = await import("@/features/attendance-request/actions/attendance-request-actions");
const { toast } = await import("sonner");
const { notifyError } = await import("@/lib/notify");

const preview = (patch = {}) => ({
  employee: { empNo: "4516", fullName: "Anil K" },
  date: "2027-03-22",
  nth: 1,
  monthNth: 1,
  limit: 6,
  monthLimit: 1,
  shiftEnd: "17:00",
  permittedFrom: "16:00",
  permittedTo: "17:00",
  steps: [{ stageNo: 1, name: "Incharge, or the HoD", skippable: false }],
  noWorkflow: false,
  errors: [],
  warnings: [],
  ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  previewOneHourAction.mockResolvedValue(preview());
  submitOneHourAction.mockResolvedValue({ requestId: 8, requestNo: "OH-2027-000008" });
});

async function fill(user, { date = "2027-03-22", reason = "Family matter" } = {}) {
  if (!screen.queryByLabelText(/Working day/)) await user.click(screen.getByRole("button", { name: /One-hour request/ }));
  const dateInput = screen.getByLabelText(/Working day/);
  await user.clear(dateInput);
  await user.type(dateInput, date);
  if (reason) await user.type(screen.getByLabelText(/Reason/), reason);
}

describe("OneHourSheet", () => {
  it("checks nothing until a working day is chosen, then shows the permitted hour, which one of the year and the month this is, and who approves", async () => {
    const user = userEvent.setup();
    render(<OneHourSheet />);
    await user.click(screen.getByRole("button", { name: /One-hour request/ }));
    expect(screen.getByText("Choose the working day.")).toBeTruthy();
    expect(previewOneHourAction).not.toHaveBeenCalled();
    await fill(user, { reason: "" });
    expect(await screen.findByText(/Incharge, or the HoD/)).toBeTruthy();
    expect(previewOneHourAction).toHaveBeenCalledWith(expect.objectContaining({ date: "2027-03-22" }));
    expect(screen.getByText("16:00")).toBeTruthy(); // may leave from
    expect(screen.getByText(/permission/).textContent).toMatch(/1 of 6 in your year of service/);
    expect(screen.getByText(/of 1 this month/)).toBeTruthy();
  });

  it("keeps Send for approval off until a reason is typed, then sends it, thanks with the request number and refreshes", async () => {
    const user = userEvent.setup();
    render(<OneHourSheet />);
    await fill(user, { reason: "" });
    const send = await screen.findByRole("button", { name: "Send for approval" });
    await screen.findByText(/Incharge, or the HoD/);
    expect(send.disabled).toBe(true);
    await user.type(screen.getByLabelText(/Reason/), "Family matter");
    await waitFor(() => expect(send.disabled).toBe(false));
    await user.click(send);
    await waitFor(() => expect(submitOneHourAction).toHaveBeenCalledWith(expect.objectContaining({ date: "2027-03-22", reason: "Family matter" })));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("One-hour request OH-2027-000008 sent for approval"));
    expect(refresh).toHaveBeenCalled();
  });

  it("shows what stops it and keeps Send off: a day that has passed, the month's limit already used", async () => {
    previewOneHourAction.mockResolvedValue(preview({ permittedFrom: null, errors: ["A one-hour permission must be asked for before the day starts."] }));
    const user = userEvent.setup();
    render(<OneHourSheet />);
    await fill(user);
    expect(await screen.findByText("This request cannot be sent yet")).toBeTruthy();
    expect(screen.getByText(/must be asked for before the day starts/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send for approval" }).disabled).toBe(true);
  });

  it("shows the warnings", async () => {
    previewOneHourAction.mockResolvedValue(preview({ warnings: ["As a head of department your request is approved by the Head of HR."] }));
    const user = userEvent.setup();
    render(<OneHourSheet />);
    await fill(user);
    expect(await screen.findByText("Please note")).toBeTruthy();
    expect(screen.getByText(/Head of HR/)).toBeTruthy();
  });

  it("shows the message when the check fails", async () => {
    previewOneHourAction.mockRejectedValue(new Error("Something went wrong on the server."));
    const user = userEvent.setup();
    render(<OneHourSheet />);
    await fill(user);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Something went wrong on the server/);
  });

  it("opens from a day with the day filled in, and reports when it closes", async () => {
    const onOpenChange = vi.fn();
    render(<OneHourSheet defaultDate="2027-03-22" open onOpenChange={onOpenChange} hideTrigger />);
    expect(screen.getByLabelText(/Working day/).value).toBe("2027-03-22");
    await userEvent.setup().click(screen.getAllByRole("button", { name: "Close" })[0]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("when the server refuses to send, tells the person and does not claim it was sent", async () => {
    submitOneHourAction.mockRejectedValue(new Error("The limit is 1 a month."));
    const user = userEvent.setup();
    render(<OneHourSheet />);
    await fill(user);
    const send = await screen.findByRole("button", { name: "Send for approval" });
    await waitFor(() => expect(send.disabled).toBe(false));
    await user.click(send);
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Couldn't send the request", "The limit is 1 a month."));
    expect(toast.success).not.toHaveBeenCalled();
  });
});
