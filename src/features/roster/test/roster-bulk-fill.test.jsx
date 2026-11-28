// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/hr/roster",
}));
vi.mock("@/features/roster/actions/roster-actions", () => ({ saveRosterAction: vi.fn(), publishRosterAction: vi.fn(), copyPreviousMonthAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const { saveRosterAction } = await import("@/features/roster/actions/roster-actions");
const { toast } = await import("sonner");
const { RosterWorkspace } = await import("@/features/roster/components/roster-workspace");

// 5 March 2027 is a Friday, the 6th a Saturday, the 7th a Sunday, the 8th a Monday.
const DAYS = [
  { date: "2027-03-05", weekday: 5, holiday: null },
  { date: "2027-03-06", weekday: 6, holiday: null },
  { date: "2027-03-07", weekday: 0, holiday: null },
  { date: "2027-03-08", weekday: 1, holiday: null },
];
const SHIFTS = [
  { id: 7, code: "M", name: "Morning", kind: "WORK" },
  { id: 8, code: "N", name: "Night", kind: "WORK" },
  { id: 9, code: "WO", name: "Weekly off", kind: "WEEKLY_OFF" },
  { id: 10, code: "NO", name: "Night off", kind: "OTHER_OFF" },
];
const DEPARTMENTS = [{ id: 30, name: "Billing", organizationId: 3, organizationName: "Hospital" }];
const SELECTED = { departmentId: 30, mode: "range", month: "2027-03", from: "2027-03-05", to: "2027-03-08", q: "" };
const everyDay = (except = []) => Object.fromEntries(DAYS.map((d) => [d.date, !except.includes(d.date)]));
const period = (over = {}) => ({ month: "2027-03-01", status: "DRAFT", token: "tok-1", isLocked: false, lockAt: "2027-04-01T12:30:00.000Z", entryCount: 1, canEdit: true, canPublish: false, ...over });

function makeGrid(over = {}) {
  return {
    department: { id: 30, name: "Billing", organizationName: "Hospital", hasChildren: false },
    from: "2027-03-05",
    to: "2027-03-08",
    days: DAYS,
    shifts: SHIFTS,
    periods: [period()],
    rows: [
      { employmentId: 1, empNo: "1001", fullName: "Anu Thomas", cells: { "2027-03-05": { shiftId: 7, code: "M" } }, assigned: everyDay() },
      { employmentId: 2, empNo: "1002", fullName: "Bino Raj", cells: {}, assigned: everyDay(["2027-03-08"]) }, // not in the department on the 8th
    ],
    page: { page: 1, pageSize: 50, total: 2 },
    ...over,
  };
}
const renderWorkspace = (grid = makeGrid()) => render(<RosterWorkspace departments={DEPARTMENTS} selected={SELECTED} grid={grid} pagerParams={{ department: 30 }} />);
const cell = (empNo, day, code) => screen.getByRole("button", { name: `Emp No ${empNo}, ${day} Mar 2027: ${code}` });

async function pickMenu(user, triggerName, itemName) {
  await user.click(screen.getByRole("button", { name: triggerName }));
  await user.click(await screen.findByRole("menuitem", { name: itemName }));
}
async function chooseDuty(user, optionName) {
  await user.click(screen.getByRole("combobox", { name: "Duty plan" }));
  await user.click(await screen.findByRole("option", { name: optionName }));
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("bulk fill - one click on the employee's name", () => {
  it("offers a menu on the name with the two ways to fill the row", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(screen.getByRole("button", { name: "Fill options for Emp No 1001" }));
    expect(await screen.findByRole("menuitem", { name: /Copy the first day's duty to all days/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Choose a duty for all days/ })).toBeTruthy();
  });

  it("copy: the first day's duty is repeated along the row, as unsaved edits", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickMenu(user, "Fill options for Emp No 1001", /Copy the first day's duty to all days/);
    expect(screen.getByText("3 unsaved changes")).toBeTruthy();
    for (const day of [6, 7, 8]) expect(cell("1001", day, "M")).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith("3 days set", { description: "Press Save to keep them." });
    expect(saveRosterAction).not.toHaveBeenCalled(); // nothing is sent until Save
  });

  it("copy with an empty first day says to set it first and changes nothing", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickMenu(user, "Fill options for Emp No 1002", /Copy the first day's duty to all days/);
    expect(toast.error).toHaveBeenCalledWith("Set the first day's duty first, then copy it along the row.");
    expect(screen.getByText("No unsaved changes")).toBeTruthy();
  });

  it("copy skips the days the employee is not in the department", async () => {
    const user = userEvent.setup();
    const grid = makeGrid();
    grid.rows[1].cells = { "2027-03-05": { shiftId: 8, code: "N" } };
    renderWorkspace(grid);
    await pickMenu(user, "Fill options for Emp No 1002", /Copy the first day's duty to all days/);
    expect(screen.getByText("2 unsaved changes")).toBeTruthy(); // the 6th and the 7th; the 8th is not editable for this employee
    expect(screen.getByLabelText("Emp No 1002, 8 Mar 2027: empty, not editable")).toBeTruthy();
  });

  it("choose: a dialog sets one duty for the row, with Sunday as the week-off code", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickMenu(user, "Fill options for Emp No 1001", /Choose a duty for all days/);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Emp No 1001 · Anu Thomas: 4 editable days/)).toBeTruthy();
    await chooseDuty(user, "N — Night");
    await user.click(screen.getByRole("button", { name: "Set duty" }));
    expect(screen.getByText("4 unsaved changes")).toBeTruthy(); // the 5th (M -> N), the 6th, the Sunday as WO, the 8th
    expect(cell("1001", 5, "N")).toBeTruthy();
    expect(cell("1001", 6, "N")).toBeTruthy();
    expect(cell("1001", 7, "WO")).toBeTruthy();
    expect(cell("1001", 8, "N")).toBeTruthy();
  });
});

describe("bulk fill - a day's column", () => {
  it("copy: the top employee's duty is repeated down the column", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickMenu(user, "Fill options for Friday 5 Mar 2027", /Copy the top employee's duty to all employees/);
    expect(screen.getByText("1 unsaved change")).toBeTruthy();
    expect(cell("1002", 5, "M")).toBeTruthy();
  });

  it("copy with an empty top cell says to set it first", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickMenu(user, "Fill options for Saturday 6 Mar 2027", /Copy the top employee's duty to all employees/);
    expect(toast.error).toHaveBeenCalledWith("Set the top employee's duty for this day first, then copy it down.");
  });

  it("the column of a day on which an employee is not in the department leaves that employee's cell alone", async () => {
    const user = userEvent.setup();
    const grid = makeGrid();
    grid.rows[0].cells = { "2027-03-08": { shiftId: 7, code: "M" } };
    renderWorkspace(grid);
    await pickMenu(user, "Fill options for Monday 8 Mar 2027", /Choose a duty for all employees/);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/1 employee on this page/)).toBeTruthy(); // only Anu is editable that day
  });

  it("choose: sets a duty for every employee of the day", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickMenu(user, "Fill options for Saturday 6 Mar 2027", /Choose a duty for all employees/);
    await chooseDuty(user, "NO — Night off · Night / other off");
    await user.click(screen.getByRole("button", { name: "Set duty" }));
    expect(cell("1001", 6, "NO")).toBeTruthy();
    expect(cell("1002", 6, "NO")).toBeTruthy();
    expect(screen.getByText("2 unsaved changes")).toBeTruthy();
  });
});

describe("bulk fill - the entire sheet", () => {
  it("fills every editable cell of the page; days that already have a duty are kept by default; Sundays are the week off", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(screen.getByRole("button", { name: /Fill entire sheet/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/2 employees on this page/)).toBeTruthy();
    expect(within(dialog).getByText(/7 editable cells/)).toBeTruthy();
    await chooseDuty(user, "N — Night");
    expect(screen.getByText(/1 day that already has a duty is left as it is\./)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Set duty" }));
    expect(screen.getByText("6 unsaved changes")).toBeTruthy();
    expect(cell("1001", 5, "M")).toBeTruthy(); // kept
    expect(cell("1002", 7, "WO")).toBeTruthy();
    expect(cell("1002", 5, "N")).toBeTruthy();
    expect(screen.getByLabelText("Emp No 1002, 8 Mar 2027: empty, not editable")).toBeTruthy(); // never filled
  });

  it("the changes are saved with the normal Save, as ordinary cells with the month's token", async () => {
    saveRosterAction.mockResolvedValue({ saved: 6, cleared: 0, periods: [] });
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(screen.getByRole("button", { name: /Fill entire sheet/ }));
    await chooseDuty(user, "N — Night");
    await user.click(screen.getByRole("button", { name: "Set duty" }));
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    const payload = saveRosterAction.mock.calls[0][0];
    expect(payload.tokens).toEqual({ "2027-03-01": "tok-1" });
    expect(payload.changes).toHaveLength(6);
    expect(payload.changes.every((c) => [8, 9].includes(c.shiftId))).toBe(true);
  });

  it("Discard drops a bulk fill in one step", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(screen.getByRole("button", { name: /Fill entire sheet/ }));
    await chooseDuty(user, "N — Night");
    await user.click(screen.getByRole("button", { name: "Set duty" }));
    await user.click(screen.getByRole("button", { name: /Discard/ }));
    expect(screen.getByText("No unsaved changes")).toBeTruthy();
  });
});

describe("bulk fill - not offered where nothing can be edited", () => {
  it("a locked or read-only month has no fill menus and no sheet button", () => {
    renderWorkspace(makeGrid({ periods: [period({ canEdit: false, isLocked: true })] }));
    expect(screen.queryByRole("button", { name: /Fill options/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Fill entire sheet/ })).toBeNull();
  });

  it("an employee who is in the department on none of the days has no row menu", () => {
    const grid = makeGrid();
    grid.rows[1].assigned = everyDay(DAYS.map((d) => d.date));
    renderWorkspace(grid);
    expect(screen.queryByRole("button", { name: "Fill options for Emp No 1002" })).toBeNull();
    expect(screen.getByRole("button", { name: "Fill options for Emp No 1001" })).toBeTruthy();
  });
});
