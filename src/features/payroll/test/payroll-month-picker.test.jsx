// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/ui/tooltip";

class Refused extends Error {}
const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/hr/payroll",
  forbidden: () => {
    throw new Refused("forbidden");
  },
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
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn(async () => ({ id: 10 })), requirePagePermission: vi.fn(async () => {}), holdsAnywhere: vi.fn(() => true) }));
vi.mock("@/features/payroll/services/payrollReviewService", () => ({ payrollReviewService: { screenOptions: vi.fn(), listDepartments: vi.fn(), getState: vi.fn(), listLines: vi.fn() } }));

const { PayrollMonthPicker } = await import("@/features/payroll/components/payroll-month-picker");
const { payrollReviewService } = await import("@/features/payroll/services/payrollReviewService");
const { default: PayrollGenerationPage } = await import("@/features/payroll/pages/payroll-generation-page");

const ORGANIZATIONS = [{ id: 3, name: "Hospital" }, { id: 5, name: "College" }];
// As payrollReviewService.screenOptions returns them: depth-first, each with its organization and its depth (ICU is a child of Nursing).
const DEPARTMENTS = [
  { id: 30, name: "Nursing", organizationId: 3, depth: 0 },
  { id: 32, name: "ICU", organizationId: 3, depth: 1 },
  { id: 31, name: "Housekeeping", organizationId: 3, depth: 0 },
  { id: 50, name: "Dental surgery", organizationId: 5, depth: 0 },
];
const MONTHS = [{ value: "2026-10", label: "October 2026" }, { value: "2026-09", label: "September 2026" }, { value: "2026-08", label: "August 2026" }];
const base = { organizations: ORGANIZATIONS, departments: DEPARTMENTS, months: MONTHS, organizationId: 3, departmentId: null, month: "2026-10" };

// Radix keeps `pointer-events: none` on the body for a moment after a list closes; the check would only slow the tests.
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const departmentBox = () => screen.getByRole("combobox", { name: "Department" });

beforeEach(() => vi.clearAllMocks());

describe("PayrollMonthPicker", () => {
  it("choosing an organization narrows the departments", async () => {
    const user = setup();
    const { rerender } = render(<PayrollMonthPicker {...base} />);

    // The Hospital is chosen: only its departments are offered, never the College's.
    await user.click(departmentBox());
    expect(await screen.findByRole("button", { name: "Nursing" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Housekeeping" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Dental surgery" })).toBeNull();
    await user.keyboard("{Escape}");

    // Choosing the College goes to the address with no department (the old one is not the College's).
    await user.click(screen.getByRole("combobox", { name: "Organization" }));
    await user.click(await screen.findByRole("option", { name: "College" }));
    expect(push).toHaveBeenLastCalledWith("/hr/payroll?organizationId=5&month=2026-10");

    // The server answers with that address: now only the College's departments are offered.
    rerender(<PayrollMonthPicker {...base} organizationId={5} />);
    await user.click(departmentBox());
    expect(await screen.findByRole("button", { name: "Dental surgery" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Nursing" })).toBeNull();
  });

  it("an inactive department is offered with \"(inactive)\" after its name", async () => {
    // Final fix wave Ruling 14: a department closed at the end of a month still pays that month, so it is offered, labelled.
    const user = setup();
    const departments = [...DEPARTMENTS, { id: 33, name: "Old ward", organizationId: 3, depth: 1, isActive: false }];
    render(<PayrollMonthPicker {...base} departments={departments} />);
    await user.click(departmentBox());
    expect(await screen.findByRole("button", { name: /Old ward \(inactive\)$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^\s*Nursing$/ })).toBeTruthy(); // an active one has no label
  });

  it("choosing a department puts it in the address", async () => {
    const user = setup();
    render(<PayrollMonthPicker {...base} />);
    await user.click(departmentBox());
    await user.click(await screen.findByRole("button", { name: "Housekeeping" }));
    expect(push).toHaveBeenLastCalledWith("/hr/payroll?organizationId=3&departmentId=31&month=2026-10");
  });

  it("the departments are indented by depth and can be searched by typing", async () => {
    const user = setup();
    render(<PayrollMonthPicker {...base} />);
    await user.click(departmentBox());
    // A child is indented with an em space, which the accessible name trims: read the indent from the text.
    expect((await screen.findByRole("button", { name: "ICU" })).textContent).toBe(" ICU");
    expect(screen.getByRole("button", { name: "Nursing" }).textContent).toBe("Nursing");
    await user.type(departmentBox(), "house");
    expect(screen.getByRole("button", { name: "Housekeeping" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Nursing" })).toBeNull();
    expect(screen.queryByRole("button", { name: "ICU" })).toBeNull();
  });

  it("shows the chosen department, and a month change keeps it while an organization change drops it", async () => {
    const user = setup();
    render(<PayrollMonthPicker {...base} departmentId={31} />);
    expect(departmentBox().value).toBe("Housekeeping");
    await user.click(screen.getByRole("combobox", { name: "Month" }));
    await user.click(await screen.findByRole("option", { name: "September 2026" }));
    expect(push).toHaveBeenLastCalledWith("/hr/payroll?organizationId=3&departmentId=31&month=2026-09");
    await user.click(screen.getByRole("combobox", { name: "Organization" }));
    await user.click(await screen.findByRole("option", { name: "College" }));
    expect(push).toHaveBeenLastCalledWith("/hr/payroll?organizationId=5&month=2026-10");
  });

  it("keeps the department list's search, status and page as the user left them, as far as each choice allows", async () => {
    const user = setup();
    const list = { dq: "ho", dstatus: "BLOCKED", dpage: 2 };
    const { unmount } = render(<PayrollMonthPicker {...base} list={list} />);
    // A department chosen from the picker: the list stays exactly as it was.
    await user.click(departmentBox());
    await user.click(await screen.findByRole("button", { name: "Housekeeping" }));
    expect(push).toHaveBeenLastCalledWith("/hr/payroll?organizationId=3&departmentId=31&month=2026-10&dq=ho&dstatus=BLOCKED&dpage=2");
    unmount();

    render(<PayrollMonthPicker {...base} departmentId={31} list={list} />);
    // A new month: the search and the status stay (the statuses are what changes), the page does not.
    await user.click(screen.getByRole("combobox", { name: "Month" }));
    await user.click(await screen.findByRole("option", { name: "September 2026" }));
    expect(push).toHaveBeenLastCalledWith("/hr/payroll?organizationId=3&departmentId=31&month=2026-09&dq=ho&dstatus=BLOCKED");
    // Another organization has other departments: the list starts afresh.
    await user.click(screen.getByRole("combobox", { name: "Organization" }));
    await user.click(await screen.findByRole("option", { name: "College" }));
    expect(push).toHaveBeenLastCalledWith("/hr/payroll?organizationId=5&month=2026-10");
  });
});

describe("Payroll generation page (department)", () => {
  const OPTIONS = { organizations: ORGANIZATIONS, departments: DEPARTMENTS, months: ["2026-10", "2026-09", "2026-08"] };
  // As payrollReviewService.listDepartments returns it. By default no row can be started from the list (one is calculated, one is blocked), so the page tests that
  // look for "no Start run" are about the run's own pre-check; `STARTABLE` has a clean department that pays someone.
  const LIST = {
    rows: [
      { departmentId: 31, name: "Housekeeping", depth: 0, employees: 20, status: "READY", blockerCount: 0, jobState: "DONE", progress: { done: 20, total: 20 } },
      { departmentId: 30, name: "Nursing", depth: 0, employees: 12, status: "BLOCKED", blockerCount: 2, jobState: null, progress: { done: 0, total: 0 } },
    ],
    total: 2,
    page: 1,
    pageSize: 25,
  };
  const STARTABLE = { ...LIST, rows: [{ departmentId: 31, name: "Housekeeping", depth: 0, employees: 20, status: "OPEN", blockerCount: 0, jobState: null, progress: { done: 0, total: 0 } }], total: 1 };
  const STATE = {
    status: "OPEN", runnable: true, jobState: null, jobError: null, cancelRequested: false, progress: { done: 0, total: 0 },
    precheck: { blockers: [], warnings: [] }, canRun: true, canCancel: false, finaliseEnabled: false, runs: [],
  };
  const showPage = async (query = {}) => render(<TooltipProvider>{await PayrollGenerationPage({ searchParams: Promise.resolve(query) })}</TooltipProvider>);

  beforeEach(() => {
    payrollReviewService.screenOptions.mockResolvedValue(OPTIONS);
    payrollReviewService.getState.mockResolvedValue(STATE);
    payrollReviewService.listLines.mockResolvedValue({ restricted: true });
    payrollReviewService.listDepartments.mockResolvedValue(LIST);
  });

  it("with no department the page asks for one", async () => {
    await showPage({ organizationId: "3", month: "2026-09" });
    expect(screen.getByText("Choose a department")).toBeTruthy();
    // No run is shown and nothing about a department is read.
    expect(payrollReviewService.getState).not.toHaveBeenCalled();
    expect(payrollReviewService.listLines).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Pre-check for /)).toBeNull();
    expect(screen.queryByRole("button", { name: "Start run" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Past runs" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Department" })).toBeTruthy();
  });

  it("a department of another organization than the one in the address is not opened", async () => {
    await showPage({ organizationId: "5", departmentId: "30", month: "2026-09" });
    expect(screen.getByText("Choose a department")).toBeTruthy();
    expect(payrollReviewService.getState).not.toHaveBeenCalled();
  });

  it("a chosen department is read by its id and month and shows its pre-check, and its organization comes with it", async () => {
    await showPage({ departmentId: "31", month: "2026-09" });
    expect(payrollReviewService.getState).toHaveBeenCalledWith(expect.anything(), { departmentId: 31, month: "2026-09" });
    expect(screen.queryByText("Choose a department")).toBeNull();
    expect(screen.getByText("Pre-check for September 2026")).toBeTruthy();
    expect(screen.getByText("Housekeeping, September 2026:")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Past runs" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Organization" }).textContent).toContain("Hospital");
  });

  it("a locked department shows its run controls and links its past months with the department in the address", async () => {
    payrollReviewService.getState.mockResolvedValue({ ...STATE, status: "LOCKED", jobState: "DONE", progress: { done: 2, total: 2 }, canCancel: true, runs: [{ month: "2026-09", status: "LOCKED" }, { month: "2026-08", status: "LOCKED" }] });
    payrollReviewService.listLines.mockResolvedValue({ restricted: false, periodId: 9, status: "LOCKED", rows: [], total: 0, page: 1, pageSize: 50, summary: null, canExclude: false });
    await showPage({ organizationId: "3", departmentId: "30", month: "2026-09" });
    expect(payrollReviewService.listLines).toHaveBeenCalledWith(expect.anything(), { departmentId: 30, month: "2026-09", page: 1, pageSize: 50 });
    expect(screen.getByRole("button", { name: "Cancel run" }).disabled).toBe(false);
    expect(screen.getByRole("link", { name: "August 2026" }).getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=30&month=2026-08");
    expect(screen.getByText("Past runs of Nursing")).toBeTruthy();
  });

  it("with no department the department list of the organization is shown beneath the request", async () => {
    await showPage({ organizationId: "3", month: "2026-09" });
    expect(screen.getByText("Choose a department")).toBeTruthy();
    expect(payrollReviewService.listDepartments).toHaveBeenCalledWith(expect.anything(), { organizationId: 3, month: "2026-09", q: "", status: "", page: 1, pageSize: 25 });
    const section = screen.getByRole("region", { name: "Departments" });
    expect(within(section).getByRole("table", { name: "Department list" })).toBeTruthy();
    // Only this organization's departments are named for the "Start all" result; Open puts the department in the address.
    expect(within(section).getByRole("link", { name: "Open Housekeeping" }).getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=31&month=2026-09");
    expect(payrollReviewService.getState).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Departments of Hospital" })).toBeNull(); // not collapsed: nothing else on the page
    // With no department the list is read as the user is (the run totals appear only for a user who may see amounts); the child switch waits for a department.
    expect(payrollReviewService.listDepartments.mock.calls[0][0]).toEqual({ id: 10 });
    expect(screen.getByRole("switch", { name: "Include child departments" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Start all clean departments" }).disabled).toBe(false);
  });

  it("a clean department of the list can be started from its row while the page still shows no run", async () => {
    payrollReviewService.listDepartments.mockResolvedValue(STARTABLE);
    await showPage({ organizationId: "3", month: "2026-09" });
    const section = screen.getByRole("region", { name: "Departments" });
    expect(within(section).getAllByRole("button", { name: "Start run" })).toHaveLength(1);
    expect(screen.queryByText(/^Pre-check for /)).toBeNull();
    expect(screen.queryByRole("region", { name: "Past runs" })).toBeNull();
    expect(payrollReviewService.getState).not.toHaveBeenCalled();
  });

  it("the list's own address keys are read (dq, dstatus, dpage) and a bad value is ignored", async () => {
    const { unmount } = await showPage({ organizationId: "3", month: "2026-09", dq: " house ", dstatus: "BLOCKED", dpage: "2" });
    expect(payrollReviewService.listDepartments).toHaveBeenLastCalledWith(expect.anything(), { organizationId: 3, month: "2026-09", q: "house", status: "BLOCKED", page: 2, pageSize: 25 });
    unmount();
    await showPage({ organizationId: "3", month: "2026-09", dstatus: "NOPE", dpage: "-4" });
    expect(payrollReviewService.listDepartments).toHaveBeenLastCalledWith(expect.anything(), { organizationId: 3, month: "2026-09", q: "", status: "", page: 1, pageSize: 25 });
  });

  it("with a department chosen the list stays above the run, collapsed, and opens on request", async () => {
    await showPage({ organizationId: "3", departmentId: "31", month: "2026-09" });
    expect(payrollReviewService.listDepartments).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Pre-check for September 2026")).toBeTruthy(); // the run is shown as before
    expect(screen.queryByRole("table", { name: "Department list" })).toBeNull();
    await setup().click(screen.getByRole("button", { name: "Departments of Hospital" }));
    const table = screen.getByRole("table", { name: "Department list" });
    expect(within(table).getByRole("link", { name: "Open Nursing" }).getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=30&month=2026-09");
  });

  it("the Start all button and the Include child departments switch stay visible when a department is chosen", async () => {
    await showPage({ organizationId: "3", departmentId: "31", month: "2026-09" });
    // The table is collapsed behind its button ...
    expect(screen.queryByRole("table", { name: "Department list" })).toBeNull();
    expect(screen.getByRole("button", { name: "Departments of Hospital" })).toBeTruthy();
    // ... but the toolbar is not: Start all, and the switch, which a chosen department makes usable (no hint asking for a department).
    expect(screen.getByRole("button", { name: "Start all clean departments" }).disabled).toBe(false);
    expect(screen.getByRole("switch", { name: "Include child departments" }).disabled).toBe(false);
    expect(screen.queryByText(/Choose a department to start it with the departments below it/)).toBeNull();
    // The run itself is shown as before.
    expect(screen.getByText("Pre-check for September 2026")).toBeTruthy();
  });

  it("with a department chosen the department list is read without amounts", async () => {
    // Not working: the table is closed, so no amount (and no audited amount read) is made for it. The service is called as a user without the sensitive switch.
    await showPage({ organizationId: "3", departmentId: "31", month: "2026-09" });
    expect(payrollReviewService.listDepartments).toHaveBeenCalledTimes(1);
    expect(payrollReviewService.listDepartments).toHaveBeenCalledWith(expect.objectContaining({ id: 10, sensitiveAccess: false }), expect.objectContaining({ organizationId: 3 }));
    cleanup();
    payrollReviewService.listDepartments.mockClear();

    // The job runs (the page refreshes itself every 5 seconds): the lines are not read, the list is read the same way, and it stays on the page.
    payrollReviewService.getState.mockResolvedValue({ ...STATE, status: "LOCKED", jobState: "RUNNING", progress: { done: 1, total: 4 } });
    await showPage({ organizationId: "3", departmentId: "31", month: "2026-09" });
    expect(payrollReviewService.listLines).not.toHaveBeenCalled();
    expect(payrollReviewService.listDepartments).toHaveBeenCalledTimes(1);
    expect(payrollReviewService.listDepartments).toHaveBeenCalledWith(expect.objectContaining({ id: 10, sensitiveAccess: false }), expect.objectContaining({ organizationId: 3 }));
    expect(screen.getByRole("button", { name: "Departments of Hospital" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start all clean departments" })).toBeTruthy();
  });

  it("a huge page number in the address falls back instead of breaking the page", async () => {
    // The list's page: a number past what a schema accepts as an integer is held at the services' own maximum (10,000), not passed on to be rejected.
    const { unmount } = await showPage({ organizationId: "3", month: "2026-09", dpage: "99999999999999999999" });
    expect(screen.getByText("Choose a department")).toBeTruthy(); // the page rendered
    expect(payrollReviewService.listDepartments).toHaveBeenLastCalledWith(expect.anything(), { organizationId: 3, month: "2026-09", q: "", status: "", page: 10000, pageSize: 25 });
    unmount();

    // The review table's page (the same helper): held too.
    payrollReviewService.getState.mockResolvedValue({ ...STATE, status: "LOCKED", jobState: "DONE", progress: { done: 2, total: 2 }, canCancel: true });
    await showPage({ organizationId: "3", departmentId: "30", month: "2026-09", page: "1e30" });
    expect(payrollReviewService.listLines).toHaveBeenCalledWith(expect.anything(), { departmentId: 30, month: "2026-09", page: 10000, pageSize: 50 });
    expect(screen.getByText("Past runs of Nursing")).toBeTruthy();
  });

  it("the past runs name the department and keep the list's search and status, and the review pager keeps the whole list", async () => {
    payrollReviewService.getState.mockResolvedValue({ ...STATE, status: "LOCKED", jobState: "DONE", progress: { done: 2, total: 2 }, canCancel: true, runs: [{ month: "2026-09", status: "LOCKED" }, { month: "2026-08", status: "FINALISED" }] });
    payrollReviewService.listLines.mockResolvedValue({ restricted: false, periodId: 9, status: "LOCKED", rows: [], total: 120, page: 2, pageSize: 50, summary: null, canExclude: false });
    await showPage({ organizationId: "3", departmentId: "30", month: "2026-09", page: "2", dq: "nur", dstatus: "READY", dpage: "3" });

    const past = screen.getByRole("region", { name: "Past runs" });
    expect(within(past).getByRole("columnheader", { name: "Department" })).toBeTruthy();
    expect(within(past).getAllByRole("cell", { name: "Nursing" })).toHaveLength(2); // one per run
    // Another month: the search and status stay, the list's page does not.
    expect(within(past).getByRole("link", { name: "August 2026" }).getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=30&month=2026-08&dq=nur&dstatus=READY");

    // Paging the review table keeps the department list where it is, and moves only `page`.
    const calculated = screen.getByRole("region", { name: "Calculated lines" });
    expect(within(calculated).getByRole("link", { name: /Next/ }).getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=30&month=2026-09&dq=nur&dstatus=READY&dpage=3&page=3");
    expect(within(calculated).getByRole("link", { name: /Previous/ }).getAttribute("href")).toBe("/hr/payroll?organizationId=3&departmentId=30&month=2026-09&dq=nur&dstatus=READY&dpage=3");
    expect(payrollReviewService.listLines).toHaveBeenCalledWith(expect.anything(), { departmentId: 30, month: "2026-09", page: 2, pageSize: 50 });
  });
});
