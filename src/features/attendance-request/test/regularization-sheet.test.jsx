// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/features/attendance-request/actions/attendance-request-actions", () => ({ previewRegularizationAction: vi.fn(), submitRegularizationAction: vi.fn() }));

const { RegularizationSheet } = await import("@/features/attendance-request/components/regularization-sheet");
const { previewRegularizationAction, submitRegularizationAction } = await import("@/features/attendance-request/actions/attendance-request-actions");
const { toast } = await import("sonner");
const { notifyError } = await import("@/lib/notify");

const preview = (patch = {}) => ({
  employee: { empNo: "4516", fullName: "Anil K" },
  date: "2027-03-19",
  dayText: "Missed punch",
  nth: 1,
  monthNth: 1,
  level1Max: 3,
  limit: 6,
  deadline: "2027-03-21",
  kind: "MISSED_PUNCH",
  steps: [{ stageNo: 1, name: "Head of department", skippable: true }, { stageNo: 2, name: "HR", skippable: false }],
  noWorkflow: false,
  errors: [],
  warnings: [],
  ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  previewRegularizationAction.mockResolvedValue(preview());
  submitRegularizationAction.mockResolvedValue({ requestId: 5, requestNo: "MP-2027-000005" });
});

// Opens the sheet and gives the day, the missed punch (the out punch) and the time left; the reason is typed only when asked for.
async function fill(user, { date = "2027-03-19", reason = "Forgot to punch out" } = {}) {
  if (!screen.queryByLabelText(/Day of the missed punch/)) await user.click(screen.getByRole("button", { name: /Missed-punch request/ }));
  const dateInput = screen.getByLabelText(/Day of the missed punch/);
  await user.clear(dateInput);
  await user.type(dateInput, date);
  await user.click(screen.getByRole("combobox", { name: /Which punch did you miss/ }));
  await user.click(await screen.findByRole("option", { name: /The out punch/ }));
  await user.type(screen.getByLabelText(/Time you left/), "17:00");
  if (reason) await user.type(screen.getByLabelText(/Reason/), reason);
}

describe("RegularizationSheet", () => {
  it("asks only for the time that was missed: the out punch asks for the time left, both punches ask for both", async () => {
    const user = userEvent.setup();
    render(<RegularizationSheet />);
    await user.click(screen.getByRole("button", { name: /Missed-punch request/ }));
    expect(screen.queryByLabelText(/Time you left/)).toBeNull();
    await user.click(screen.getByRole("combobox", { name: /Which punch did you miss/ }));
    await user.click(await screen.findByRole("option", { name: /Both punches/ }));
    expect(screen.getByLabelText(/Time you came/)).toBeTruthy();
    expect(screen.getByLabelText(/Time you left/)).toBeTruthy();
  });

  it("checks nothing until the day, the punch and the time are given, then asks the server what would happen and shows the deadline, the number and the steps", async () => {
    const user = userEvent.setup();
    render(<RegularizationSheet />);
    await user.click(screen.getByRole("button", { name: /Missed-punch request/ }));
    expect(screen.getByText(/Choose the day, which punch you missed and the time/)).toBeTruthy();
    expect(previewRegularizationAction).not.toHaveBeenCalled();
    await fill(user, { reason: "" });
    expect(await screen.findByText("Head of department → HR", { exact: false })).toBeTruthy();
    expect(previewRegularizationAction).toHaveBeenCalledWith(expect.objectContaining({ date: "2027-03-19", missing: "OUT", claimedIn: "", claimedOut: "17:00" }));
    expect(screen.getByText("Missed punch")).toBeTruthy();
    expect(screen.getByText("21-03-2027")).toBeTruthy();
    expect(screen.getByText(/missed-punch request in your employee year/)).toBeTruthy();
  });

  it("keeps Send for approval off until a reason is typed, then sends it, thanks with the request number and refreshes", async () => {
    const user = userEvent.setup();
    render(<RegularizationSheet />);
    await fill(user, { reason: "" });
    const send = await screen.findByRole("button", { name: "Send for approval" });
    await screen.findByText("Head of department → HR", { exact: false });
    expect(send.disabled).toBe(true);
    await user.type(screen.getByLabelText(/Reason/), "Forgot to punch out");
    await waitFor(() => expect(send.disabled).toBe(false));
    await user.click(send);
    await waitFor(() => expect(submitRegularizationAction).toHaveBeenCalledWith(expect.objectContaining({ date: "2027-03-19", missing: "OUT", claimedOut: "17:00", reason: "Forgot to punch out" })));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Missed-punch request MP-2027-000005 sent for approval"));
    expect(refresh).toHaveBeenCalled();
  });

  it("shows what stops the request and keeps Send off: a day past its deadline, no workflow", async () => {
    previewRegularizationAction.mockResolvedValue(preview({ errors: ["The last day to ask for 10-03-2027 was 12-03-2027."], noWorkflow: true, steps: [] }));
    const user = userEvent.setup();
    render(<RegularizationSheet />);
    await fill(user);
    expect(await screen.findByText("This request cannot be sent yet")).toBeTruthy();
    expect(screen.getByText(/The last day to ask for 10-03-2027 was 12-03-2027/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send for approval" }).disabled).toBe(true);
  });

  it("shows the warnings (a month's second request goes to management too)", async () => {
    previewRegularizationAction.mockResolvedValue(preview({ warnings: ["This is request 2 in March: management also has to approve it."] }));
    const user = userEvent.setup();
    render(<RegularizationSheet />);
    await fill(user);
    expect(await screen.findByText("Please note")).toBeTruthy();
    expect(screen.getByText(/management also has to approve it/)).toBeTruthy();
  });

  it("shows the message when the check itself fails", async () => {
    previewRegularizationAction.mockRejectedValue(new Error("Something went wrong on the server."));
    const user = userEvent.setup();
    render(<RegularizationSheet />);
    await fill(user);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Something went wrong on the server/);
    expect(screen.getByRole("button", { name: "Send for approval" }).disabled).toBe(true);
  });

  it("opens from a day with the day filled in, and reports when it closes", async () => {
    const onOpenChange = vi.fn();
    render(<RegularizationSheet defaultDate="2027-03-19" open onOpenChange={onOpenChange} hideTrigger />);
    expect(screen.getByLabelText(/Day of the missed punch/).value).toBe("2027-03-19");
    await userEvent.setup().click(screen.getAllByRole("button", { name: "Close" })[0]); // the footer button and the corner cross both close it
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("when the server refuses to send, tells the person and does not claim it was sent", async () => {
    submitRegularizationAction.mockRejectedValue(new Error("There is already a request for this day."));
    const user = userEvent.setup();
    render(<RegularizationSheet />);
    await fill(user);
    const send = await screen.findByRole("button", { name: "Send for approval" });
    await waitFor(() => expect(send.disabled).toBe(false));
    await user.click(send);
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Couldn't send the request", "There is already a request for this day."));
    expect(toast.success).not.toHaveBeenCalled();
  });
});
