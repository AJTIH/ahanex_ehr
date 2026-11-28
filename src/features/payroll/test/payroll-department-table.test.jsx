// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/hr/payroll",
}));
vi.mock("@/features/payroll/actions/payroll-actions", () => ({
  startRunAction: vi.fn(),
  startManyAction: vi.fn(),
  cancelRunAction: vi.fn(),
  excludeLineAction: vi.fn(),
  includeLineAction: vi.fn(),
  finaliseRunAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));

const { PayrollDepartmentTable } = await import("@/features/payroll/components/payroll-department-table");
const { startManyAction, startRunAction } = await import("@/features/payroll/actions/payroll-actions");

// Radix keeps `pointer-events: none` on the body for a moment after a dialog or a list closes; the check would only slow the tests.
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });

// The departments of the organization as payrollReviewService.screenOptions returns them (the names the "Start all" result needs).
const DEPARTMENTS = [
  { id: 30, name: "Nursing", organizationId: 3, depth: 0 },
  { id: 32, name: "ICU", organizationId: 3, depth: 1 },
  { id: 31, name: "Housekeeping", organizationId: 3, depth: 0 },
  { id: 33, name: "Pharmacy", organizationId: 3, depth: 0 },
  { id: 34, name: "Dental surgery", organizationId: 3, depth: 0 },
  { id: 35, name: "Stores", organizationId: 3, depth: 0 },
];

// A row as payrollReviewService.listDepartments returns it (no `net` unless the user may see amounts).
const row = (patch = {}) => ({ departmentId: 30, name: "Nursing", depth: 0, employees: 12, status: "OPEN", blockerCount: 0, jobState: null, progress: { done: 0, total: 0 }, ...patch });
const ROWS = [
  row(),
  row({ departmentId: 32, name: "ICU", depth: 1, employees: 8, status: "BLOCKED", blockerCount: 3 }),
  row({ departmentId: 31, name: "Housekeeping", employees: 20, status: "READY", jobState: "DONE", progress: { done: 20, total: 20 } }),
  row({ departmentId: 33, name: "Pharmacy", employees: 5, status: "RUNNING", jobState: "RUNNING", progress: { done: 2, total: 5 } }),
  row({ departmentId: 34, name: "Dental surgery", employees: 4, status: "FINALISED", jobState: "DONE", progress: { done: 4, total: 4 } }),
];
const result = (rows = ROWS, patch = {}) => ({ rows, total: rows.length, page: 1, pageSize: 25, ...patch });
const props = (patch = {}) => ({
  result: result(),
  departments: DEPARTMENTS,
  organizationId: 3,
  organizationName: "Hospital",
  departmentId: null,
  month: "2026-10",
  monthText: "October 2026",
  filters: { q: "", status: "" },
  reviewPage: 1,
  canRun: true,
  ...patch,
});

const rowOf = (name) => screen.getByRole("link", { name: `Open ${name}` }).closest("tr");
const badgeOf = (tr) => tr.querySelector("[data-slot='badge']")?.textContent;

beforeEach(() => vi.clearAllMocks());

describe("PayrollDepartmentTable", () => {
  it("shows one row per department with its status", () => {
    render(<PayrollDepartmentTable {...props()} />);
    expect(screen.getAllByRole("row")).toHaveLength(ROWS.length + 1); // the header and one row each
    expect(badgeOf(rowOf("Nursing"))).toBe("Not started");
    expect(badgeOf(rowOf("ICU"))).toBe("Blocked");
    expect(badgeOf(rowOf("Housekeeping"))).toBe("Ready");
    expect(badgeOf(rowOf("Pharmacy"))).toBe("Running");
    expect(badgeOf(rowOf("Dental surgery"))).toBe("Finalised");
    expect(within(rowOf("Nursing")).getByText("12")).toBeTruthy(); // employees
    expect(within(rowOf("Pharmacy")).getByText("2 of 5")).toBeTruthy(); // progress of a running job
    expect(screen.getByText("Showing 1–5 of 5 departments")).toBeTruthy();
    // Only a department that pays someone and has nothing to clear can be started from its row.
    expect(within(rowOf("Nursing")).getByRole("button", { name: "Start run" })).toBeTruthy();
    for (const name of ["ICU", "Housekeeping", "Pharmacy", "Dental surgery"]) expect(within(rowOf(name)).queryByRole("button", { name: "Start run" })).toBeNull();
    // Employees are only ever Emp No; this table names none, and never says Emp ID.
    expect(document.body.textContent).not.toMatch(/Emp ID/i);
  });

  it("says so when no department matches", () => {
    render(<PayrollDepartmentTable {...props({ result: result([], { total: 0 }) })} />);
    expect(screen.getByText("No department matches.")).toBeTruthy();
    expect(screen.getByText("No departments")).toBeTruthy();
  });

  it("a blocked row shows its count", () => {
    render(<PayrollDepartmentTable {...props({ departmentId: 31, reviewPage: 3 })} />);
    const tr = rowOf("ICU");
    const link = within(tr).getByRole("link", { name: /3 to clear/ });
    // The existing screen with the department in the address shows its pre-check. The review table's page belongs to the OTHER department and is dropped.
    expect(link.getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=32&month=2026-10");
    expect(within(tr).getByText("3 to clear")).toBeTruthy();
    expect(within(tr).queryByRole("button", { name: "Start run" })).toBeNull();
  });

  it("a failed run is labelled Failed", () => {
    const failed = row({ departmentId: 33, name: "Pharmacy", employees: 5, status: "RUNNING", jobState: "FAILED", progress: { done: 2, total: 5 } });
    render(<PayrollDepartmentTable {...props({ result: result([failed]) })} />);
    const tr = rowOf("Pharmacy");
    expect(badgeOf(tr)).toBe("Failed");
    expect(within(tr).queryByText("Running")).toBeNull();
    expect(within(tr).queryByRole("button", { name: "Start run" })).toBeNull();
    expect(within(tr).getByRole("link", { name: "Open Pharmacy" })).toBeTruthy(); // Cancel and fix it on the department's own page
  });

  it("an inactive department that pays people is labelled (inactive) and can be started", () => {
    // Final fix wave Ruling 14: the list shows an inactive department only while it pays someone in the month.
    const closed = row({ departmentId: 36, name: "Old ward", employees: 2, isActive: false });
    render(<PayrollDepartmentTable {...props({ result: result([row({ isActive: true }), closed]) })} />);
    const tr = rowOf("Old ward");
    expect(within(tr).getByText("Old ward (inactive)")).toBeTruthy();
    expect(within(tr).getByRole("button", { name: "Start run" })).toBeTruthy();
    expect(within(rowOf("Nursing")).getByText("Nursing")).toBeTruthy(); // an active one has no label
  });

  it("a department with nobody to pay has no Start run button", () => {
    const empty = row({ departmentId: 35, name: "Stores", employees: 0 });
    render(<PayrollDepartmentTable {...props({ result: result([row(), empty]) })} />);
    const tr = rowOf("Stores");
    expect(badgeOf(tr)).toBe("Nobody to pay");
    expect(within(tr).queryByRole("button", { name: "Start run" })).toBeNull();
    expect(tr.className).toContain("text-muted-foreground"); // greyed
    expect(within(rowOf("Nursing")).getByRole("button", { name: "Start run" })).toBeTruthy();
  });

  it("the amount column is absent when no row carries net", () => {
    const { unmount } = render(<PayrollDepartmentTable {...props()} />);
    expect(screen.queryByRole("columnheader", { name: "Net pay" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/₹|\d,\d{3}\.\d{2}/);
    unmount();

    // Only the calculated runs carry `net` (and only for a user who may see amounts): the column appears, and a row without it stays empty.
    const rows = [row({ departmentId: 31, name: "Housekeeping", status: "READY", jobState: "DONE", net: "125000.50" }), row()];
    render(<PayrollDepartmentTable {...props({ result: result(rows) })} />);
    expect(screen.getByRole("columnheader", { name: "Net pay" })).toBeTruthy();
    expect(within(rowOf("Housekeeping")).getByText(/1,25,000\.50/)).toBeTruthy();
    expect(rowOf("Nursing").textContent).not.toMatch(/₹|\d,\d{3}\.\d{2}/);
  });

  it("the status filter and the search put their values in the address", async () => {
    const user = setup();
    // A department is chosen and the review table is on its page 3; the list itself is on its page 2. A new filter goes back to the list's page 1 and keeps the rest.
    render(<PayrollDepartmentTable {...props({ departmentId: 31, reviewPage: 3, result: result(ROWS, { page: 2, total: 60 }) })} />);

    await user.type(screen.getByRole("searchbox", { name: "Search departments" }), "nurs");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(push).toHaveBeenLastCalledWith("/hr/payroll?organizationId=3&departmentId=31&month=2026-10&page=3&dq=nurs");

    // "All statuses" + five statuses = six options, the point where the shared Select switches to its searchable form: the choices are buttons in a popover, not role="option".
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("button", { name: "Blocked" }));
    expect(push).toHaveBeenLastCalledWith("/hr/payroll?organizationId=3&departmentId=31&month=2026-10&page=3&dq=nurs&dstatus=BLOCKED");
  });

  it("Reset clears the search and the status and goes back to the first page of the list", async () => {
    const user = setup();
    render(<PayrollDepartmentTable {...props({ filters: { q: "nurs", status: "BLOCKED" }, result: result(ROWS, { page: 2, total: 60 }) })} />);
    expect(screen.getByRole("searchbox", { name: "Search departments" }).value).toBe("nurs");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(push).toHaveBeenLastCalledWith("/hr/payroll?organizationId=3&month=2026-10");
  });

  it("pages the list under dpage and keeps the review page and the filters", () => {
    render(<PayrollDepartmentTable {...props({ departmentId: 31, reviewPage: 3, filters: { q: "ho", status: "BLOCKED" }, result: result(ROWS, { page: 2, total: 60 }) })} />);
    expect(screen.getByText("Showing 26–50 of 60 departments")).toBeTruthy();
    // The previous page is the list's page 1 (no dpage); the review table's page=3 is untouched.
    expect(screen.getByRole("link", { name: /Previous/ }).getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=31&month=2026-10&page=3&dq=ho&dstatus=BLOCKED");
    expect(screen.getByRole("link", { name: /Next/ }).getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=31&month=2026-10&page=3&dq=ho&dstatus=BLOCKED&dpage=3");
  });

  it("Open sets the department in the address, keeps the list as it is and drops the review page", () => {
    render(<PayrollDepartmentTable {...props({ departmentId: 31, reviewPage: 3, filters: { q: "ho", status: "" }, result: result(ROWS, { page: 2, total: 60 }) })} />);
    expect(screen.getByRole("link", { name: "Open Nursing" }).getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=30&month=2026-10&dq=ho&dpage=2");
    expect(rowOf("Housekeeping").getAttribute("data-state")).toBe("selected"); // the chosen department's row
  });

  it("Start run on a row starts that department alone, through the existing start dialog", async () => {
    startRunAction.mockResolvedValue({ periodId: 12, blockers: [], warnings: [] });
    const user = setup();
    render(<PayrollDepartmentTable {...props()} />);
    await user.click(within(rowOf("Nursing")).getByRole("button", { name: "Start run" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/^Nursing: the month is locked for this department/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Start run" }));
    await waitFor(() => expect(startRunAction).toHaveBeenCalledTimes(1));
    expect(startRunAction).toHaveBeenCalledWith({ departmentId: 30, month: "2026-10" });
    expect(startManyAction).not.toHaveBeenCalled();
  });

  it("collapsed hides only the list: the toolbar stays, and the button opens the list", async () => {
    const user = setup();
    render(<PayrollDepartmentTable {...props({ departmentId: 30, collapsed: true })} />);
    // The toolbar (Start all and the switch, usable because a department is chosen) is there; the search, the status filter, the table and the pager are not.
    expect(screen.getByRole("button", { name: "Start all clean departments" }).disabled).toBe(false);
    expect(screen.getByRole("switch", { name: "Include child departments" }).disabled).toBe(false);
    expect(screen.queryByRole("table", { name: "Department list" })).toBeNull();
    expect(screen.queryByRole("searchbox", { name: "Search departments" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Pagination" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Departments of Hospital" }));
    expect(screen.getByRole("table", { name: "Department list" })).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "Search departments" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Pagination" })).toBeTruthy();
  });

  it("without the Payroll run right Start run and Start all are off and say why", () => {
    render(<PayrollDepartmentTable {...props({ canRun: false })} />);
    expect(within(rowOf("Nursing")).getByRole("button", { name: "Start run" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Start all clean departments" }).disabled).toBe(true);
    expect(screen.getByText("Starting a run needs the Payroll run right.")).toBeTruthy();
  });
});

describe("Start all clean departments", () => {
  it("Start all calls startManyAction with the organization and the month and shows started, blocked and skipped", async () => {
    startManyAction.mockResolvedValue({
      started: [{ departmentId: 30, periodId: 5 }],
      blocked: [{ departmentId: 32, blockers: [{ code: "PENDING_LEAVE", label: "Leave applications still waiting for a decision", count: 4, href: "/hr/leave/applications" }] }],
      skipped: [{ departmentId: 34, reason: "Nobody is paid from this department in this month, so there is nothing to run." }],
    });
    const user = setup();
    render(<PayrollDepartmentTable {...props()} />);

    await user.click(screen.getByRole("button", { name: "Start all clean departments" }));
    const confirm = await screen.findByRole("alertdialog");
    // No department is chosen: the whole organization, said in plain words.
    expect(within(confirm).getByText(/every department of Hospital that you may run/)).toBeTruthy();
    await user.click(within(confirm).getByRole("button", { name: "Start all clean departments" }));

    await waitFor(() => expect(startManyAction).toHaveBeenCalledTimes(1));
    expect(startManyAction).toHaveBeenCalledWith({ organizationId: 3, departmentId: null, includeChildren: false, month: "2026-10" });

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("1 started, 1 blocked, 1 skipped")).toBeTruthy();
    // The result carries ids only: the names come from the departments the screen already has.
    const started = within(dialog).getByRole("region", { name: "Started" });
    expect(within(started).getByRole("link", { name: "Nursing" }).getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=30&month=2026-10");
    const blocked = within(dialog).getByRole("region", { name: "Blocked" });
    expect(within(blocked).getByRole("link", { name: "ICU" }).getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=32&month=2026-10");
    const blocker = within(blocked).getByRole("link", { name: "Leave applications still waiting for a decision" });
    expect(blocker.getAttribute("href")).toBe("/hr/leave/applications");
    expect(within(blocker.closest("li")).getByText("4")).toBeTruthy();
    const skipped = within(dialog).getByRole("region", { name: "Skipped" });
    expect(within(skipped).getByText("Dental surgery")).toBeTruthy();
    expect(within(skipped).getByText("Nobody is paid from this department in this month, so there is nothing to run.")).toBeTruthy();
    expect(within(dialog).queryByRole("region", { name: "Failed" })).toBeNull();
    expect(within(dialog).queryByRole("region", { name: "Not tried" })).toBeNull();
  });

  it("Start all works from the toolbar while the list is collapsed behind its button", async () => {
    startManyAction.mockResolvedValue({ started: [{ departmentId: 30, periodId: 5 }], blocked: [], skipped: [] });
    const user = setup();
    render(<PayrollDepartmentTable {...props({ departmentId: 30, collapsed: true })} />);
    await user.click(screen.getByRole("button", { name: "Start all clean departments" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Start all clean departments" }));
    const started = within(await screen.findByRole("dialog")).getByRole("region", { name: "Started" });
    expect(within(started).getByRole("link", { name: "Nursing" })).toBeTruthy();
    expect(startManyAction).toHaveBeenCalledWith({ organizationId: 3, departmentId: 30, includeChildren: false, month: "2026-10" });
  });

  it("a department the screen does not know is called Department", async () => {
    startManyAction.mockResolvedValue({ started: [{ departmentId: 999, periodId: 6 }], blocked: [], skipped: [] });
    const user = setup();
    render(<PayrollDepartmentTable {...props()} />);
    await user.click(screen.getByRole("button", { name: "Start all clean departments" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Start all clean departments" }));
    const started = within(await screen.findByRole("dialog")).getByRole("region", { name: "Started" });
    expect(within(started).getByRole("link", { name: "Department" })).toBeTruthy();
  });

  it("failed and not tried departments are labelled so, not Skipped", async () => {
    const failedReason = "Something went wrong while starting this department. Nothing was started for it.";
    const notTriedReason = "Not tried because several departments failed in a row.";
    startManyAction.mockResolvedValue({
      started: [],
      blocked: [],
      skipped: [
        { departmentId: 32, reason: "A payroll run already exists for this department and month." },
        { departmentId: 33, reason: failedReason },
        { departmentId: 34, reason: notTriedReason },
      ],
      failed: [{ departmentId: 33, reason: failedReason }],
      notTried: [34],
    });
    const user = setup();
    render(<PayrollDepartmentTable {...props()} />);
    await user.click(screen.getByRole("button", { name: "Start all clean departments" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Start all clean departments" }));
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByText("0 started, 0 blocked, 1 skipped, 1 failed, 1 not tried")).toBeTruthy();
    const skipped = within(dialog).getByRole("region", { name: "Skipped" });
    expect(within(skipped).getByText("ICU")).toBeTruthy();
    expect(within(skipped).queryByText("Pharmacy")).toBeNull();
    expect(within(skipped).queryByText("Dental surgery")).toBeNull();
    const failed = within(dialog).getByRole("region", { name: "Failed" });
    expect(within(failed).getByText("Pharmacy")).toBeTruthy();
    expect(within(failed).getByText(failedReason)).toBeTruthy();
    const notTried = within(dialog).getByRole("region", { name: "Not tried" });
    expect(within(notTried).getByText("Dental surgery")).toBeTruthy();
    expect(within(notTried).getByText(notTriedReason)).toBeTruthy();
    // Each department is in exactly one group.
    expect(within(dialog).getAllByText("Pharmacy")).toHaveLength(1);
    expect(within(dialog).getAllByText("Dental surgery")).toHaveLength(1);
  });

  it("shows why it did not start when the server refuses", async () => {
    startManyAction.mockResolvedValue({ __actionError: "Payroll can be run only after the month has ended." });
    const user = setup();
    render(<PayrollDepartmentTable {...props()} />);
    await user.click(screen.getByRole("button", { name: "Start all clean departments" }));
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Start all clean departments" }));
    expect((await within(confirm).findByRole("alert")).textContent).toBe("Payroll can be run only after the month has ended.");
    expect(screen.queryByRole("dialog")).toBeNull(); // no result dialog: nothing was started
  });

  it("the switch is off until a department is chosen, then Start all sends the department and the switch", async () => {
    startManyAction.mockResolvedValue({ started: [], blocked: [], skipped: [] });
    const user = setup();
    const { unmount } = render(<PayrollDepartmentTable {...props()} />);
    // No department: the switch is disabled with its hint, and Start all means the whole organization.
    expect(screen.getByRole("switch", { name: "Include child departments" }).disabled).toBe(true);
    expect(screen.getByText(/Choose a department to start it with the departments below it/)).toBeTruthy();
    unmount();

    render(<PayrollDepartmentTable {...props({ departmentId: 30 })} />);
    const toggle = screen.getByRole("switch", { name: "Include child departments" });
    expect(toggle.disabled).toBe(false);
    expect(screen.queryByText(/Choose a department to start it with the departments below it/)).toBeNull();
    await user.click(toggle);
    await user.click(screen.getByRole("button", { name: "Start all clean departments" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText(/Nursing and the departments below it/)).toBeTruthy();
    await user.click(within(confirm).getByRole("button", { name: "Start all clean departments" }));
    await waitFor(() => expect(startManyAction).toHaveBeenCalledTimes(1));
    expect(startManyAction).toHaveBeenCalledWith({ organizationId: 3, departmentId: 30, includeChildren: true, month: "2026-10" });
    expect(await screen.findByText("No department was found to start.")).toBeTruthy();
  });
});
