// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RosterGrid } from "@/features/roster/components/roster-grid";

// March 2027: the 6th is the FIRST Saturday (no colour), the 7th a Sunday, the 8th an ordinary Monday, the 9th a calendar holiday, the 13th the
// SECOND Saturday.
const DAYS = [
  { date: "2027-03-06", weekday: 6, holiday: null },
  { date: "2027-03-07", weekday: 0, holiday: null },
  { date: "2027-03-08", weekday: 1, holiday: null },
  { date: "2027-03-09", weekday: 2, holiday: "Festival day" },
  { date: "2027-03-13", weekday: 6, holiday: null },
];
const SHIFTS = [{ id: 7, code: "M", name: "Morning", kind: "WORK", startTime: "08:00", endTime: "14:00" }];
const ALL = Object.fromEntries(DAYS.map((d) => [d.date, true]));

const grid = (over = {}) => ({
  department: { id: 30, name: "Billing", organizationName: "Hospital", hasChildren: false },
  from: "2027-03-06",
  to: "2027-03-13",
  days: DAYS,
  shifts: SHIFTS,
  periods: [{ month: "2027-03-01", status: "DRAFT", token: "t1", isLocked: false, lockAt: "2027-04-01T12:30:00.000Z", canEdit: true, canPublish: false }],
  rows: [{ employmentId: 1, empNo: "1001", fullName: "Anu Thomas", cells: { "2027-03-06": { shiftId: 7, code: "M" } }, assigned: { ...ALL, "2027-03-08": false } }],
  page: { page: 1, pageSize: 50, total: 1 },
  ...over,
});
const renderGrid = (g = grid(), pending = new Map()) => render(<RosterGrid grid={g} pending={pending} onCellChange={vi.fn()} />);

describe("RosterGrid colours", () => {
  const byLabel = (start) => [...document.querySelectorAll("th")].find((h) => h.getAttribute("aria-label")?.startsWith(start));

  it("colours a Sunday and the second Saturday with the week-off colour, in the header and in the cells", () => {
    renderGrid();
    const sunday = byLabel("Sunday 7 Mar");
    const second = byLabel("Saturday 13 Mar");
    for (const head of [sunday, second]) {
      expect(head.dataset.tone).toBe("weekoff");
      expect(head.className).toContain("destructive");
    }
    expect(document.querySelectorAll("td[data-tone='weekoff']")).toHaveLength(2); // one row: the Sunday and the second Saturday
    expect(document.querySelector("td[data-tone='weekoff']").className).toContain("destructive");
  });

  it("colours a day of the holiday calendar with a different, holiday colour", () => {
    renderGrid();
    const holiday = byLabel("Tuesday 9 Mar");
    expect(holiday.dataset.tone).toBe("holiday");
    expect(holiday.className).toContain("warning");
    expect(holiday.className).not.toBe(byLabel("Sunday 7 Mar").className);
    expect(document.querySelectorAll("td[data-tone='holiday']")).toHaveLength(1);
  });

  it("does not colour the first Saturday or an ordinary weekday", () => {
    renderGrid();
    expect(byLabel("Saturday 6 Mar").dataset.tone).toBeUndefined();
    expect(byLabel("Monday 8 Mar").dataset.tone).toBeUndefined();
    expect(byLabel("Saturday 6 Mar").className).not.toMatch(/destructive|warning/);
  });

  it("a Sunday or second Saturday that the holiday calendar lists is coloured as a holiday", () => {
    const days = DAYS.map((d) => (d.date === "2027-03-07" || d.date === "2027-03-13" ? { ...d, holiday: "Festival" } : d));
    renderGrid(grid({ days }));
    expect(document.querySelectorAll("th[data-tone='holiday']")).toHaveLength(3);
    expect(document.querySelectorAll("th[data-tone='weekoff']")).toHaveLength(0);
  });

  it("shows a colour key for Sunday and second Saturday, the holiday calendar and unsaved changes", () => {
    renderGrid();
    const key = screen.getByRole("list", { name: "Colour key" });
    expect(key.textContent).toContain("Sunday and second Saturday");
    expect(key.textContent).toContain("Holiday (from the holiday calendar)");
    expect(key.textContent).toContain("Unsaved change");
  });
});

describe("RosterGrid duty outlines", () => {
  const planned = (code = "M") => ({ shiftId: 7, code });
  const withDuties = () =>
    grid({
      rows: [
        {
          employmentId: 1,
          empNo: "1001",
          fullName: "Anu Thomas",
          cells: { "2027-03-06": planned(), "2027-03-07": planned(), "2027-03-08": planned(), "2027-03-09": planned(), "2027-03-13": planned() },
          assigned: ALL_DAYS(),
        },
      ],
    });
  function ALL_DAYS() {
    return Object.fromEntries(DAYS.map((d) => [d.date, true]));
  }
  const outline = (day) => screen.getByRole("button", { name: `Emp No 1001, ${day} Mar 2027: M` }).className;

  it("a duty in a Sunday column and in the second Saturday column is outlined in the Sunday colour", () => {
    renderGrid(withDuties());
    expect(outline(7)).toContain("border-destructive");
    expect(outline(13)).toContain("border-destructive");
  });

  it("a duty in a holiday column is outlined in the holiday colour", () => {
    renderGrid(withDuties());
    expect(outline(9)).toContain("border-warning");
    expect(outline(9)).not.toContain("border-destructive");
  });

  it("a duty on an ordinary day and on the first Saturday has the neutral outline", () => {
    renderGrid(withDuties());
    expect(outline(8)).toContain("border-foreground/25");
    expect(outline(6)).toContain("border-foreground/25");
    expect(outline(8)).not.toMatch(/border-(destructive|warning)/);
  });

  it("an empty cell in a coloured column keeps its dashed outline, not the column colour", () => {
    renderGrid(grid({ rows: [{ employmentId: 1, empNo: "1001", fullName: "Anu Thomas", cells: {}, assigned: ALL_DAYS() }] }));
    const empty = screen.getByRole("button", { name: "Emp No 1001, 7 Mar 2027: empty" }).className;
    expect(empty).toContain("border-dashed");
    expect(empty).not.toContain("border-destructive");
  });
});

describe("RosterGrid cell tooltips", () => {
  it("hovering a cell shows the employee, the day and the duty with its name and times", async () => {
    const user = userEvent.setup();
    renderGrid();
    await user.hover(screen.getByRole("button", { name: "Emp No 1001, 6 Mar 2027: M" }));
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toContain("Emp No 1001 · Anu Thomas");
    expect(tip.textContent).toContain("Saturday, 6 Mar 2027");
    expect(tip.textContent).toContain("M — Morning (08:00–14:00)");
  });

  it("an empty cell says no duty is planned; a Sunday cell says it is a Sunday", async () => {
    const user = userEvent.setup();
    renderGrid();
    await user.hover(screen.getByRole("button", { name: "Emp No 1001, 7 Mar 2027: empty" }));
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toContain("Sunday, 7 Mar 2027 · Sunday");
    expect(tip.textContent).not.toContain("Holiday");
    expect(tip.textContent).toContain("No duty planned");
  });

  it("a second Saturday cell says so", async () => {
    const user = userEvent.setup();
    renderGrid();
    await user.hover(screen.getByRole("button", { name: "Emp No 1001, 13 Mar 2027: empty" }));
    expect((await screen.findByRole("tooltip")).textContent).toContain("Saturday, 13 Mar 2027 · Second Saturday");
  });

  it("a holiday cell names the holiday", async () => {
    const user = userEvent.setup();
    renderGrid();
    await user.hover(screen.getByRole("button", { name: "Emp No 1001, 9 Mar 2027: empty" }));
    expect((await screen.findByRole("tooltip")).textContent).toContain("Holiday: Festival day");
  });

  it("a cell outside the assignment explains why it cannot be edited", async () => {
    const user = userEvent.setup();
    renderGrid();
    await user.hover(screen.getByLabelText("Emp No 1001, 8 Mar 2027: empty, not editable"));
    expect((await screen.findByRole("tooltip")).textContent).toContain("Not in this department on this day");
  });

  it("a locked month's cell says the month is locked", async () => {
    const user = userEvent.setup();
    const locked = grid({ periods: [{ month: "2027-03-01", status: "PUBLISHED", token: "t1", isLocked: true, lockAt: "2027-04-01T12:30:00.000Z", canEdit: false, canPublish: false }] });
    renderGrid(locked);
    await user.hover(screen.getByLabelText("Emp No 1001, 6 Mar 2027: M, not editable"));
    expect((await screen.findByRole("tooltip")).textContent).toContain("This month is locked");
  });

  it("an unsaved choice is marked unsaved in the tooltip", async () => {
    const user = userEvent.setup();
    renderGrid(grid(), new Map([["1|2027-03-07", 7]]));
    await user.hover(screen.getByRole("button", { name: "Emp No 1001, 7 Mar 2027: M" }));
    expect((await screen.findByRole("tooltip")).textContent).toContain("M — Morning (08:00–14:00) · unsaved");
  });
});
