// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked } from "../../../../test-support/dom.js";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
const { toast } = await import("sonner");
const { FillDialog } = await import("@/features/roster/components/fill-dialog");

const SHIFTS = [
  { id: 7, code: "M", name: "Morning", kind: "WORK" },
  { id: 8, code: "N", name: "Night", kind: "WORK" },
  { id: 9, code: "WO", name: "Weekly off", kind: "WEEKLY_OFF" },
  { id: 10, code: "NO", name: "Night off", kind: "OTHER_OFF" },
];
// 5 March 2027 is a Friday; the 7th and the 14th are Sundays.
const DATES = ["2027-03-05", "2027-03-06", "2027-03-07", "2027-03-08", "2027-03-14"];
const CELLS = DATES.map((date) => ({ employmentId: 1, date }));

const open = (over = {}) => {
  const props = { open: true, onOpenChange: vi.fn(), title: "Choose a duty for all days", description: "Emp No 1001 · Anu Thomas: 5 editable days", shifts: SHIFTS, cells: CELLS, valueOf: () => null, onApply: vi.fn(), ...over };
  render(<FillDialog {...props} />);
  return props;
};
async function chooseDuty(user, optionName) {
  await user.click(screen.getByRole("combobox", { name: "Duty plan" }));
  await user.click(await screen.findByRole("option", { name: optionName }));
}

beforeEach(() => vi.clearAllMocks());

describe("FillDialog", () => {
  it("shows the title and description, and asks to choose a duty before anything can be set", () => {
    open();
    expect(screen.getByText("Choose a duty for all days")).toBeTruthy();
    expect(screen.getByText("Emp No 1001 · Anu Thomas: 5 editable days")).toBeTruthy();
    expect(screen.getByText("Choose a duty plan to see how many days it will set.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set duty" }).disabled).toBe(true);
  });

  it("lists duty codes, the week off and the night off, the last two marked by their kind", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("combobox", { name: "Duty plan" }));
    const options = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(options).toEqual(["M — Morning", "N — Night", "WO — Weekly off · Week off", "NO — Night off · Night / other off"]);
  });

  it("with Sunday as a week off (on by default when a week-off code exists) Sundays get the week-off code, and says so", async () => {
    const user = userEvent.setup();
    const props = open();
    expect(isChecked(screen.getByRole("switch", { name: "Sunday is a week off" }))).toBe(true);
    await chooseDuty(user, "M — Morning");
    expect(screen.getByText("Sets 5 days, 2 Sundays as WO.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Set duty" }));
    const changes = props.onApply.mock.calls[0][0];
    expect(changes.filter((c) => c.shiftId === 9).map((c) => c.date)).toEqual(["2027-03-07", "2027-03-14"]);
    expect(changes.filter((c) => c.shiftId === 7)).toHaveLength(3);
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
    expect(toast.success).toHaveBeenCalledWith("5 days set", { description: "Press Save to keep them." });
  });

  it("with the Sunday switch off every day gets the chosen duty", async () => {
    const user = userEvent.setup();
    const props = open();
    await user.click(screen.getByRole("switch", { name: "Sunday is a week off" }));
    await chooseDuty(user, "N — Night");
    expect(screen.getByText("Sets 5 days.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Set duty" }));
    expect(props.onApply.mock.calls[0][0].every((c) => c.shiftId === 8)).toBe(true);
  });

  it("a night off or a week off can be the duty plan itself", async () => {
    const user = userEvent.setup();
    const props = open();
    await user.click(screen.getByRole("switch", { name: "Sunday is a week off" }));
    await chooseDuty(user, "NO — Night off · Night / other off");
    await user.click(screen.getByRole("button", { name: "Set duty" }));
    expect(props.onApply.mock.calls[0][0].every((c) => c.shiftId === 10)).toBe(true);
  });

  it("the replace switch decides whether days that already have a duty are changed", async () => {
    const user = userEvent.setup();
    const valueOf = (_id, date) => (date === "2027-03-06" ? 8 : null);
    const props = open({ valueOf, defaultReplace: false });
    await user.click(screen.getByRole("switch", { name: "Sunday is a week off" }));
    await chooseDuty(user, "M — Morning");
    expect(screen.getByText(/Sets 4 days\./)).toBeTruthy();
    expect(screen.getByText(/1 day that already has a duty is left as it is\./)).toBeTruthy();
    await user.click(screen.getByRole("switch", { name: "Replace days that already have a duty" }));
    expect(screen.getByText("Sets 5 days.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Set duty" }));
    expect(props.onApply.mock.calls[0][0]).toHaveLength(5);
  });

  it("when every day already has it, says nothing to change and Set duty stays disabled", async () => {
    const user = userEvent.setup();
    open({ valueOf: () => 7 });
    await user.click(screen.getByRole("switch", { name: "Sunday is a week off" }));
    await chooseDuty(user, "M — Morning");
    expect(screen.getByText("Nothing to change: every day already has this.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set duty" }).disabled).toBe(true);
  });

  it("with no week-off code approved the Sunday switch is off and disabled, with a hint", () => {
    open({ shifts: SHIFTS.filter((s) => s.kind !== "WEEKLY_OFF") });
    const sunday = screen.getByRole("switch", { name: "Sunday is a week off" });
    expect(isChecked(sunday)).toBe(false);
    expect(sunday.disabled).toBe(true);
    expect(screen.getByText(/No week-off code is approved for this department/)).toBeTruthy();
  });

  it("Cancel applies nothing", async () => {
    const props = open();
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onApply).not.toHaveBeenCalled();
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });
});
