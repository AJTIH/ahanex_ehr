// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { isDisabled } from "../../../../test-support/dom.js";
import { RosterGrid } from "@/features/roster/components/roster-grid";

const day = (n, over = {}) => ({ date: `2027-03-${String(n).padStart(2, "0")}`, weekday: (n + 0) % 7, holiday: null, ...over });
const SHIFTS = [
  { id: 7, code: "M", name: "Morning", kind: "WORK" },
  { id: 8, code: "WO", name: "Weekly off", kind: "WEEKLY_OFF" },
];

function makeGrid(over = {}) {
  return {
    department: { id: 30, name: "Billing", organizationName: "Hospital", hasChildren: false },
    from: "2027-03-01",
    to: "2027-03-05",
    days: [day(1), day(2), day(3, { holiday: "Festival day" }), day(4), day(5)],
    shifts: SHIFTS,
    periods: [{ month: "2027-03-01", status: "DRAFT", token: "t1", isLocked: false, lockAt: "2027-04-01T12:30:00.000Z", canEdit: true, canPublish: false }],
    rows: [
      {
        employmentId: 1,
        empNo: "1001",
        fullName: "Anu Thomas",
        cells: { "2027-03-01": { shiftId: 7, code: "M" } },
        assigned: { "2027-03-01": true, "2027-03-02": true, "2027-03-03": true, "2027-03-04": false, "2027-03-05": false },
      },
      { employmentId: 2, empNo: "1002", fullName: "Bino Raj", cells: {}, assigned: { "2027-03-01": true, "2027-03-02": true, "2027-03-03": true, "2027-03-04": true, "2027-03-05": true } },
    ],
    page: { page: 1, pageSize: 50, total: 2 },
    ...over,
  };
}
const renderGrid = (grid = makeGrid(), pending = new Map()) => render(<RosterGrid grid={grid} pending={pending} onCellChange={vi.fn()} />);

describe("RosterGrid", () => {
  it("shows Emp No and name for each employee and one column per day", () => {
    renderGrid();
    expect(screen.getByText("1001")).toBeTruthy();
    expect(screen.getByText("Anu Thomas")).toBeTruthy();
    expect(screen.getByText("Bino Raj")).toBeTruthy();
    // header: Emp No, Name and 5 days
    expect(screen.getAllByRole("columnheader")).toHaveLength(7);
    // body: two employees, each with 5 day cells
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getAllByRole("cell")).toHaveLength(7);
  });

  it("marks a holiday column with a labelled marker", () => {
    renderGrid();
    expect(screen.getByRole("img", { name: "Holiday: Festival day" })).toBeTruthy();
    expect(document.querySelectorAll("[data-holiday]")).toHaveLength(1);
  });

  it("shows the saved code and an editable button for an assigned day", () => {
    renderGrid();
    expect(screen.getByRole("button", { name: "Emp No 1001, 1 Mar 2027: M" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Emp No 1001, 2 Mar 2027: empty" })).toBeTruthy();
  });

  it("greys out the days outside the employee's assignment (aria-disabled), after a transfer", () => {
    renderGrid();
    const outside = screen.getByLabelText("Emp No 1001, 4 Mar 2027: empty, not editable");
    expect(isDisabled(outside)).toBe(true);
    expect(screen.queryByRole("button", { name: "Emp No 1001, 4 Mar 2027: empty" })).toBeNull();
  });

  it("disables every cell of a locked or read-only month", () => {
    const grid = makeGrid({ periods: [{ month: "2027-03-01", status: "PUBLISHED", token: "t1", isLocked: true, lockAt: "2027-04-01T12:30:00.000Z", canEdit: false, canPublish: false }] });
    renderGrid(grid);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("shows an unsaved edit in place of the saved value, marked pending", () => {
    renderGrid(makeGrid(), new Map([["1|2027-03-01", 8], ["2|2027-03-02", 7]]));
    expect(screen.getByRole("button", { name: "Emp No 1001, 1 Mar 2027: WO" }).getAttribute("data-pending")).toBe("true");
    expect(screen.getByRole("button", { name: "Emp No 1002, 2 Mar 2027: M" })).toBeTruthy();
  });

  it("an unsaved clear shows the cell as empty", () => {
    renderGrid(makeGrid(), new Map([["1|2027-03-01", null]]));
    expect(screen.getByRole("button", { name: "Emp No 1001, 1 Mar 2027: empty" })).toBeTruthy();
  });

  it("explains an empty grid, and says so for a department that only has sub-departments", () => {
    const { unmount } = renderGrid(makeGrid({ rows: [] }));
    expect(screen.getByText("No employee is assigned to this department in these dates.")).toBeTruthy();
    unmount();
    renderGrid(makeGrid({ rows: [], department: { id: 30, name: "Nursing", organizationName: "Hospital", hasChildren: true } }));
    expect(screen.getByText(/Staff of its sub-departments are rostered in their own departments/)).toBeTruthy();
  });

  it("never shows the internal Emp ID", () => {
    renderGrid();
    expect(document.body.textContent).not.toMatch(/emp_?id/i);
  });

  it("scrolls sideways inside its own card, not the page", () => {
    renderGrid();
    const container = document.querySelector('[data-slot="table-container"]');
    expect(container.className).toContain("overflow-x-auto");
    expect(document.getElementById("roster-grid").className).not.toContain("overflow-x");
  });
});
