// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";
import { RosterCell } from "@/features/roster/components/roster-cell";

const SHIFTS = [
  { id: 7, code: "M", name: "Morning", kind: "WORK" },
  { id: 8, code: "E", name: "Evening", kind: "WORK" },
  { id: 9, code: "WO", name: "Weekly off", kind: "WEEKLY_OFF" },
];
const LABEL = "Emp No 1001, 5 Mar 2027";

describe("RosterCell", () => {
  it("is a plain button showing the code, and mounts no Select until it is clicked", () => {
    render(<RosterCell value={{ shiftId: 7, code: "M" }} shifts={SHIFTS} label={LABEL} onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: `${LABEL}: M` })).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("shows a dash for an empty cell", () => {
    render(<RosterCell value={null} shifts={SHIFTS} label={LABEL} onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: `${LABEL}: empty` }).textContent).toBe("—");
  });

  it("opens a Select of the approved codes when clicked, and choosing one calls onChange with its id", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RosterCell value={null} shifts={SHIFTS} label={LABEL} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: `${LABEL}: empty` }));
    // while the list is open Radix hides everything outside it (the trigger included) from the accessibility tree
    expect(screen.getByRole("combobox", { name: LABEL, hidden: true })).toBeTruthy();
    await user.click(await screen.findByRole("option", { name: "E — Evening" }));
    expect(onChange).toHaveBeenCalledWith(8);
    // after the choice the cell is a button again, so only one Select is ever mounted
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("choosing the empty entry clears the cell (onChange(null))", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RosterCell value={{ shiftId: 7, code: "M" }} shifts={SHIFTS} label={LABEL} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: `${LABEL}: M` }));
    await user.click(await screen.findByRole("option", { name: "— (empty)" }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("lists every approved code and nothing else", async () => {
    const user = userEvent.setup();
    render(<RosterCell value={null} shifts={SHIFTS} label={LABEL} onChange={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: `${LABEL}: empty` }));
    const options = await screen.findAllByRole("option");
    // the two kinds of off day carry their kind, so a week off and a night off are easy to tell from a duty
    expect(options.map((o) => o.textContent)).toEqual(["— (empty)", "M — Morning", "E — Evening", "WO — Weekly off · Week off"]);
  });

  it("a disabled cell never becomes active: it is a greyed, non-interactive span", async () => {
    const user = userEvent.setup();
    render(<RosterCell value={{ shiftId: 7, code: "M" }} shifts={SHIFTS} disabled label={LABEL} onChange={vi.fn()} />);
    const cell = screen.getByLabelText(`${LABEL}: M, not editable`);
    expect(isDisabled(cell)).toBe(true);
    expect(screen.queryByRole("button")).toBeNull();
    await user.click(cell);
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("every planned duty has the same outline, whatever its code or kind, and an empty cell has none of it", () => {
    const outline = "border-foreground/25";
    const classes = [SHIFTS[0], SHIFTS[1], SHIFTS[2]].map((shift) => {
      const { unmount } = render(<RosterCell value={{ shiftId: shift.id, code: shift.code }} shifts={SHIFTS} label={LABEL} onChange={vi.fn()} />);
      const className = screen.getByRole("button", { name: `${LABEL}: ${shift.code}` }).className;
      unmount();
      return className;
    });
    for (const className of classes) expect(className).toContain(outline);
    render(<RosterCell value={null} shifts={SHIFTS} label={LABEL} onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: `${LABEL}: empty` }).className).not.toContain(outline);
  });

  it("the outline of a planned duty takes the colour of its day column: red in a Sunday / second Saturday column, amber in a holiday column, neutral otherwise", () => {
    const outlineOf = (tone) => {
      const { unmount } = render(<RosterCell value={{ shiftId: 7, code: "M" }} shifts={SHIFTS} tone={tone} label={LABEL} onChange={vi.fn()} />);
      const className = screen.getByRole("button", { name: `${LABEL}: M` }).className;
      unmount();
      return className;
    };
    expect(outlineOf("weekoff")).toContain("border-destructive");
    expect(outlineOf("holiday")).toContain("border-warning");
    expect(outlineOf(null)).toContain("border-foreground/25");
    expect(outlineOf("weekoff")).not.toContain("border-foreground/25");
    expect(outlineOf("holiday")).not.toContain("border-destructive");
  });

  it("a greyed planned duty in a Sunday column has the Sunday outline too; an empty cell in it has none", () => {
    const { unmount } = render(<RosterCell value={{ shiftId: 7, code: "M" }} shifts={SHIFTS} disabled tone="weekoff" label={LABEL} onChange={vi.fn()} />);
    expect(screen.getByLabelText(`${LABEL}: M, not editable`).className).toContain("border-destructive");
    unmount();
    render(<RosterCell value={null} shifts={SHIFTS} tone="weekoff" label={LABEL} onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: `${LABEL}: empty` }).className).not.toContain("border-destructive");
  });

  it("a planned duty that cannot be edited has the same outline; an unsaved cell keeps the outline and adds a corner dot", () => {
    const { unmount } = render(<RosterCell value={{ shiftId: 7, code: "M" }} shifts={SHIFTS} disabled label={LABEL} onChange={vi.fn()} />);
    expect(screen.getByLabelText(`${LABEL}: M, not editable`).className).toContain("border-foreground/25");
    unmount();
    render(<RosterCell value={{ shiftId: 7, code: "M" }} shifts={SHIFTS} pending label={LABEL} onChange={vi.fn()} />);
    const pending = screen.getByRole("button", { name: `${LABEL}: M` }).className;
    expect(pending).toContain("border-foreground/25");
    expect(pending).toContain("after:bg-primary"); // a corner dot, so the outline stays visible
  });

  it("marks an unsaved cell with the pending dot", () => {
    render(<RosterCell value={{ shiftId: 7, code: "M" }} shifts={SHIFTS} pending label={LABEL} onChange={vi.fn()} />);
    const button = screen.getByRole("button", { name: `${LABEL}: M` });
    expect(button.className).toContain("after:bg-primary");
    expect(button.getAttribute("data-pending")).toBe("true");
  });
});
