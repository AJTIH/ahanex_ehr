// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";

class Refused extends Error {}
vi.mock("@/features/attendance-request/actions/attendance-request-actions", () => ({ previewRegularizationAction: vi.fn(), submitRegularizationAction: vi.fn(), previewOneHourAction: vi.fn(), submitOneHourAction: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/hr/team-attendance",
  forbidden: () => {
    throw new Refused("forbidden");
  },
  notFound: () => {
    throw new Refused("notFound");
  },
}));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn(async () => ({ id: 10 })), requirePagePermission: vi.fn(async () => {}) }));
vi.mock("@/features/attendance/services/teamAttendanceService", () => ({ teamAttendanceService: { getTeam: vi.fn(), getEmployee: vi.fn() } }));
vi.mock("@/features/attendance/services/attendanceReportService", () => ({ attendanceReportService: { getReport: vi.fn(), getEmployee: vi.fn() } }));

const { requirePagePermission } = await import("@/lib/auth");
const { teamAttendanceService } = await import("@/features/attendance/services/teamAttendanceService");
const { attendanceReportService } = await import("@/features/attendance/services/attendanceReportService");
const { default: TeamAttendancePage } = await import("@/features/attendance/pages/team-attendance-page");
const { default: EmployeePage } = await import("@/features/attendance/pages/team-attendance-employee-page");
const { default: ReportPage } = await import("@/features/attendance/pages/attendance-report-page");
const { default: ReportEmployeePage } = await import("@/features/attendance/pages/attendance-report-employee-page");

const error = (code, message = "x") => Object.assign(new Error(message), { code });
const SUMMARY = { present: 1, lateWithinGrace: 0, lateWithoutReason: 0, earlyGoing: 0, missedPunch: 0, absent: 0, workedOnOff: 0, graceUsed: 0, graceMonthLimit: 90, deductionDays: 0 };
const team = (over = {}) => ({
  state: "OK", month: "2027-03", current: "2027-03", canGoBack: true, canGoForward: false, previousMonth: "2027-02", nextMonth: "2027-04",
  departments: [{ id: 1, name: "Medicine", organizationId: 3, organizationName: "Hospital", depth: 0, headed: true }],
  selected: { departmentId: null, includeChildren: true, q: "" },
  people: [{ employmentId: 500, empNo: "4516", fullName: "A Nurse", departmentName: "Medicine", summary: SUMMARY }],
  page: { page: 1, pageSize: 20, total: 1 }, ...over,
});
const employee = (over = {}) => ({
  state: "OK", month: "2027-03", current: "2027-03", canGoBack: true, canGoForward: false, previousMonth: "2027-02", nextMonth: "2027-04",
  employee: { empNo: "4516", fullName: "A Nurse", departmentName: "Medicine" }, outsideEmployment: false, rule: { code: "DEFAULT", graceDay: 30, graceMonth: 90 }, rows: [], summary: SUMMARY, hasPunches: true, ...over,
});
// A page returns the shared server view as an element; run the view (an async server component) to get the tree to render.
const run = async (element) => element.type(element.props);
const showTeam = async (query = {}) => render(<TooltipProvider>{await run(await TeamAttendancePage({ searchParams: Promise.resolve(query) }))}</TooltipProvider>);
const showEmployee = async (id = "500", query = {}) => render(<TooltipProvider>{await run(await EmployeePage({ params: Promise.resolve({ employmentId: id }), searchParams: Promise.resolve(query) }))}</TooltipProvider>);
const showReport = async (query = {}) => render(<TooltipProvider>{await run(await ReportPage({ searchParams: Promise.resolve(query) }))}</TooltipProvider>);
const showReportEmployee = async (id = "500", query = {}) => render(<TooltipProvider>{await run(await ReportEmployeePage({ params: Promise.resolve({ employmentId: id }), searchParams: Promise.resolve(query) }))}</TooltipProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  teamAttendanceService.getTeam.mockResolvedValue(team());
  teamAttendanceService.getEmployee.mockResolvedValue(employee());
  attendanceReportService.getReport.mockResolvedValue(team({ organizations: [{ id: 3, name: "Hospital" }, { id: 5, name: "College" }], selected: { organizationId: null, departmentId: null, includeChildren: true, q: "" } }));
  attendanceReportService.getEmployee.mockResolvedValue(employee());
});

describe("Team attendance page", () => {
  it("shows the toolbar, the people by Emp No and the pager", async () => {
    await showTeam();
    expect(screen.getByRole("heading", { name: "Team attendance" })).toBeTruthy();
    expect(screen.getByRole("search", { name: "Choose the team and the month" })).toBeTruthy();
    expect(screen.getByText("4516")).toBeTruthy();
    expect(screen.getByText("Showing 1–1 of 1 employees")).toBeTruthy();
  });

  it("passes the URL's choices to the service as plain values, the month separately", async () => {
    await showTeam({ department: "2", children: "0", q: " nu ", page: "3", month: "2027-02" });
    expect(teamAttendanceService.getTeam).toHaveBeenCalledWith(expect.anything(), { departmentId: 2, includeChildren: false, q: "nu", page: 3 }, "2027-02");
  });

  it("someone who heads nothing gets the 403 page", async () => {
    teamAttendanceService.getTeam.mockRejectedValue(error("FORBIDDEN"));
    await expect(showTeam()).rejects.toThrow("forbidden");
  });

  it("a department outside what the user heads shows a message and the whole team instead", async () => {
    teamAttendanceService.getTeam.mockRejectedValueOnce(error("NOT_FOUND"));
    await showTeam({ department: "77" });
    expect(screen.getByRole("alert").textContent).toBe("That department is not one you head.");
    expect(teamAttendanceService.getTeam).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ departmentId: undefined, page: 1 }), "");
  });

  it("a month the service refuses shows its message and the current month", async () => {
    teamAttendanceService.getTeam.mockRejectedValueOnce(error("VALIDATION_ERROR", "Choose a month from January 2020 up to the current month."));
    await showTeam({ month: "2031-01" });
    expect(screen.getByRole("alert").textContent).toBe("Choose a month from January 2020 up to the current month.");
    expect(teamAttendanceService.getTeam).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), "");
  });

  it("any other error is not swallowed", async () => {
    teamAttendanceService.getTeam.mockRejectedValue(new Error("database down"));
    await expect(showTeam()).rejects.toThrow("database down");
  });
});

describe("Team attendance employee page", () => {
  it("shows the person by Emp No with the department and the rule, and the sheet", async () => {
    await showEmployee();
    expect(screen.getByRole("heading", { name: "Emp No 4516" })).toBeTruthy();
    expect(screen.getByText("A Nurse · Medicine · Grace: 30 min a day, 90 min a month")).toBeTruthy();
    expect(screen.getByLabelText("This month in numbers")).toBeTruthy();
    expect(teamAttendanceService.getEmployee).toHaveBeenCalledWith(expect.anything(), "500", "");
  });

  it("the back link keeps the list's filters", async () => {
    teamAttendanceService.getEmployee.mockResolvedValue(employee({ month: "2027-02" }));
    await showEmployee("500", { department: "2", children: "0", q: "nu", page: "2", month: "2027-02" });
    const back = screen.getByRole("link", { name: "Back to Team attendance" });
    expect(back.getAttribute("href")).toBe("/hr/team-attendance?department=2&children=0&q=nu&page=2&month=2027-02");
  });

  it("an employee outside the user's departments is a 404, and a user who heads nothing a 403", async () => {
    teamAttendanceService.getEmployee.mockRejectedValue(error("NOT_FOUND"));
    await expect(showEmployee("999")).rejects.toThrow("notFound");
    teamAttendanceService.getEmployee.mockRejectedValue(error("FORBIDDEN"));
    await expect(showEmployee("500")).rejects.toThrow("forbidden");
  });

  it("a month before joining says so", async () => {
    teamAttendanceService.getEmployee.mockResolvedValue(employee({ outsideEmployment: true, rows: [], summary: null, rule: null }));
    await showEmployee();
    expect(screen.getByText("This employee was not employed during this month.")).toBeTruthy();
  });

  it("a month the service refuses shows its message and retries the current month", async () => {
    teamAttendanceService.getEmployee.mockRejectedValueOnce(error("VALIDATION_ERROR", "Choose a month from January 2020 up to the current month."));
    await showEmployee("500", { month: "2031-01" });
    expect(screen.getByRole("alert").textContent).toContain("Choose a month");
    expect(teamAttendanceService.getEmployee).toHaveBeenLastCalledWith(expect.anything(), "500", "");
  });
});

describe("Attendance report page (HR)", () => {
  it("needs the Attendance report menu right, and the service decides the data scope", async () => {
    await showReport();
    expect(requirePagePermission).toHaveBeenCalledWith(expect.anything(), "HR.ATTENDREPORT.ACCESS");
    expect(attendanceReportService.getReport).toHaveBeenCalledTimes(1);
    expect(teamAttendanceService.getTeam).not.toHaveBeenCalled(); // the head check is not involved
  });

  it("shows the organization picker, the department picker, the people by Emp No and links into the report, not into Team attendance", async () => {
    await showReport();
    expect(screen.getByRole("heading", { name: "Attendance report" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Organization" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Department" })).toBeTruthy();
    expect(screen.getByText("4516")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open attendance of Emp No 4516" }).getAttribute("href")).toMatch(/^\/hr\/attendance-report\/500/);
  });

  it("Team attendance has no organization picker", async () => {
    await showTeam();
    expect(screen.queryByRole("combobox", { name: "Organization" })).toBeNull();
  });

  it("passes the organization from the URL, and the team page ignores it", async () => {
    await showReport({ organization: "5", department: "9", children: "0", q: "nu", page: "2", month: "2027-02" });
    expect(attendanceReportService.getReport).toHaveBeenCalledWith(expect.anything(), { organizationId: 5, departmentId: 9, includeChildren: false, q: "nu", page: 2 }, "2027-02");
    await showTeam({ organization: "5" });
    expect(teamAttendanceService.getTeam.mock.calls[0][1].organizationId).toBeUndefined();
  });

  it("an organization or department outside the scope shows the message and the whole report instead", async () => {
    attendanceReportService.getReport.mockRejectedValueOnce(error("NOT_FOUND"));
    await showReport({ organization: "77" });
    expect(screen.getByRole("alert").textContent).toBe("That organization or department is not available to you.");
    expect(attendanceReportService.getReport).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ organizationId: undefined, departmentId: undefined, page: 1 }), "");
  });

  it("a user without the data right gets the 403 page", async () => {
    attendanceReportService.getReport.mockRejectedValue(error("FORBIDDEN"));
    await expect(showReport()).rejects.toThrow("forbidden");
  });

  it("the person page keeps the organization in the Back link and is a 404 outside the scope", async () => {
    attendanceReportService.getEmployee.mockResolvedValue(employee({ month: "2027-02" }));
    await showReportEmployee("500", { organization: "3", department: "2", month: "2027-02" });
    expect(requirePagePermission).toHaveBeenCalledWith(expect.anything(), "HR.ATTENDREPORT.ACCESS");
    expect(screen.getByRole("link", { name: "Back to Attendance report" }).getAttribute("href")).toBe("/hr/attendance-report?organization=3&department=2&month=2027-02");
    attendanceReportService.getEmployee.mockRejectedValue(error("NOT_FOUND"));
    await expect(showReportEmployee("999")).rejects.toThrow("notFound");
  });
});
