import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { errors } from "@/lib/errors";
import { clockOn } from "@/features/attendance/rules/day-status";

vi.mock("@/features/attendance/repositories/teamAttendanceRepository", () => ({ listPeople: vi.fn(), listScopedDepartments: vi.fn(), headedDepartmentIds: vi.fn(), listDepartmentTree: vi.fn() }));
vi.mock("@/features/attendance/services/attendanceMonthReader", async () => {
  const actual = await vi.importActual("@/features/attendance/services/attendanceMonthReader");
  return { ...actual, readTeamDayRows: vi.fn() };
});
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/leave-application/repositories/leaveApplicationRepository", () => ({ listApplications: vi.fn(), countApplications: vi.fn() }));
vi.mock("@/features/leave-application/services/leaveFollowUpAccess", () => ({ leaveFollowUpAccess: { visibleFor: vi.fn() } }));
vi.mock("@/features/leave-application/services/leaveApplicationService", () => ({ applicationLabel: (no, year) => `LV-${year}-${String(no).padStart(6, "0")}` }));

const teamRepo = await import("@/features/attendance/repositories/teamAttendanceRepository");
const reader = await import("@/features/attendance/services/attendanceMonthReader");
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");
const leaveRepo = await import("@/features/leave-application/repositories/leaveApplicationRepository");
const { leaveFollowUpAccess } = await import("@/features/leave-application/services/leaveFollowUpAccess");
const { leaveFollowUpService } = await import("@/features/leave-application/services/leaveFollowUpService");

const NOW = clockOn("2027-03-20", "12:00");
const me = makeActor({ id: 10 });
const dept = (id, name, parentId, organizationId, organizationName, depth = 0, headed = false) => ({ id, name, parentId, organizationId, organizationName, depth, headed });
// Hospital (org 3): Medicine > Ward A, and Billing. College (org 5): Anatomy.
const ORDERED = [dept(1, "Medicine", null, 3, "Hospital"), dept(2, "Ward A", 1, 3, "Hospital", 1), dept(4, "Billing", null, 3, "Hospital"), dept(7, "Anatomy", null, 5, "College")];
const hrVisible = () => ({ mode: "HR", campusId: 1, ordered: ORDERED, topIds: new Set([1, 4, 7]), withOrganizations: true });
const headVisible = () => ({ mode: "HEAD", campusId: 1, ordered: ORDERED.slice(0, 2).map((d) => ({ ...d, headed: d.id === 1 })), topIds: new Set([1]), withOrganizations: false });
const person = (employmentId, empNo) => ({ employmentId, empNo, fullName: `Person ${empNo}`, organizationId: 3, startedOn: "2026-01-05", endedOn: null, departmentName: "Medicine" });
const row = (date, over = {}) => ({ date, status: "ABSENT", statusCode: "UA", statusLabel: "Unauthorised absence", leave: null, waitingLeave: false, punches: [], ...over });
const month = (rows) => ({ rows, summary: {} });
const waitingRow = (over = {}) => ({
  id: 9, applicationNo: 4, applicationYear: 2027, approvalRequestId: 90, empNo: 4516, fullName: "Anil K", departmentName: "Medicine", leaveTypeCode: "SL", leaveTypeName: "Sick leave",
  fromDate: "2027-03-22", toDate: "2027-03-23", leaveDays: 20, reason: "Chest pain", waiting: { stageNo: 1, stageName: "Head", held: false, openedOn: "2027-03-12", dueOn: "2027-03-15", approverNames: ["Dr Mathew"] }, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  leaveFollowUpAccess.visibleFor.mockResolvedValue(hrVisible());
  teamRepo.listPeople.mockResolvedValue({ rows: [person(1, 4516)], total: 1 });
  reader.readTeamDayRows.mockResolvedValue(new Map([[1, month([row("2027-03-08")])]]));
  hrPolicyService.getPolicy.mockResolvedValue({ hodApprovalDays: 3 });
  leaveRepo.listApplications.mockResolvedValue([]);
  leaveRepo.countApplications.mockResolvedValue(0);
});

const get = (query = {}, monthText = "") => leaveFollowUpService.getUnapplied(me, query, monthText, { nowMs: NOW });

describe("the days listed", () => {
  it("lists a day absent with no leave and nothing waiting, as A before the time to put it right is over and UA after, with its words", async () => {
    reader.readTeamDayRows.mockResolvedValue(new Map([[1, month([row("2027-03-08"), row("2027-03-19", { statusCode: "A", statusLabel: "Absent" })])]]));
    const result = await get();
    expect(result.people).toEqual([{ employmentId: 1, empNo: 4516, fullName: "Person 4516", departmentName: "Medicine", days: [
      { date: "2027-03-08", statusCode: "UA", statusLabel: "Unauthorised absence", punchText: "No punch" },
      { date: "2027-03-19", statusCode: "A", statusLabel: "Absent", punchText: "No punch" },
    ] }]);
  });

  it("leaves out approved leave, a waiting application, a flag-only missed punch, a week off, half-day leave and an unfinished day", async () => {
    reader.readTeamDayRows.mockResolvedValue(new Map([[1, month([
      row("2027-03-02", { statusCode: "CL", status: "ON_LEAVE", leave: { name: "Casual", code: "CL", tenths: 10 } }),
      row("2027-03-03", { statusCode: "A", statusLabel: "Absent", waitingLeave: true }),
      row("2027-03-04", { statusCode: "MP", status: "MISSED_PUNCH" }),
      row("2027-03-07", { statusCode: "WOFF", status: "WEEK_OFF" }),
      row("2027-03-09", { statusCode: "HDCL", status: "HALF_LEAVE_NO_PUNCH", leave: { name: "Casual", code: "HDCL", tenths: 5 } }),
      row("2027-03-20", { statusCode: "IP", status: "IN_PROGRESS" }),
      row("2027-03-10"),
    ])]]));
    expect((await get()).people[0].days.map((d) => d.date)).toEqual(["2027-03-10"]);
  });

  it("a missed punch treated as an absence is listed, with what was punched", async () => {
    reader.readTeamDayRows.mockResolvedValue(new Map([[1, month([
      row("2027-03-05", { status: "MISSED_PUNCH", punches: [{ timeText: "09:00", deviceText: "Main gate" }] }),
      row("2027-03-06", { punches: [{ timeText: "09:00" }, { timeText: "09:01" }] }),
    ])]]));
    expect((await get()).people[0].days.map((d) => d.punchText)).toEqual(["One punch at 09:00", "2 punches"]);
  });

  it("people with nothing to list, and people not employed in the month, are not listed; the pager counts the page's source people", async () => {
    teamRepo.listPeople.mockResolvedValue({ rows: [person(1, 4516), person(2, 4517), person(3, 4518)], total: 45 });
    reader.readTeamDayRows.mockResolvedValue(new Map([[1, month([row("2027-03-08")])], [2, month([row("2027-03-08", { statusCode: "P", status: "PRESENT" })])], [3, null]]));
    const result = await get({ page: 2 });
    expect(result.people.map((p) => p.empNo)).toEqual([4516]);
    expect(result.page).toEqual({ page: 2, pageSize: 20, total: 45 });
    expect(teamRepo.listPeople).toHaveBeenCalledWith(1, [1, 2, 4, 7], "2027-03-01", "2027-03-31", { search: "", limit: 20, offset: 20 });
  });

  it("reads the whole page of people with ONE call to the month reader", async () => {
    teamRepo.listPeople.mockResolvedValue({ rows: [person(1, 1), person(2, 2), person(3, 3)], total: 3 });
    reader.readTeamDayRows.mockResolvedValue(new Map());
    await get();
    expect(reader.readTeamDayRows).toHaveBeenCalledTimes(1);
    expect(reader.readTeamDayRows.mock.calls[0][0]).toMatchObject({ campusId: 1, nowMs: NOW });
    expect(reader.readTeamDayRows.mock.calls[0][0].people.map((p) => p.employmentId)).toEqual([1, 2, 3]);
  });
});

describe("the month", () => {
  it("is this month by default and last month on request; anything else is refused before anything is read", async () => {
    expect(await get()).toMatchObject({ month: "2027-03", current: "2027-03", previousMonth: "2027-02", nextMonth: "2027-03", canGoBack: true, canGoForward: false });
    expect(await get({}, "2027-02")).toMatchObject({ month: "2027-02", canGoBack: false, canGoForward: true });
    vi.clearAllMocks();
    for (const bad of ["2027-01", "2027-04", "March", "2019-12"]) await expect(get({}, bad), bad).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Choose this month or last month." });
    expect(leaveFollowUpAccess.visibleFor).not.toHaveBeenCalled();
    expect(teamRepo.listPeople).not.toHaveBeenCalled();
  });
});

describe("which departments", () => {
  it("HR with no choice sees the top level and below; one department with its children, or alone", async () => {
    await get();
    expect(teamRepo.listPeople.mock.calls[0][1]).toEqual([1, 2, 4, 7]);
    await get({ departmentId: 1 });
    expect(teamRepo.listPeople.mock.calls[1][1]).toEqual([1, 2]);
    await get({ departmentId: 1, includeChildren: false });
    expect(teamRepo.listPeople.mock.calls[2][1]).toEqual([1]);
  });

  it("a head cannot choose a department outside theirs, nor an organization; both are 'not found' and nothing is read", async () => {
    leaveFollowUpAccess.visibleFor.mockResolvedValue(headVisible());
    await expect(get({ departmentId: 4 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(get({ organizationId: 3 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(teamRepo.listPeople).not.toHaveBeenCalled();
    expect(reader.readTeamDayRows).not.toHaveBeenCalled();
  });

  it("an HR organization choice narrows the departments; the result tells the screen who is looking", async () => {
    const result = await get({ organizationId: 5 });
    expect(teamRepo.listPeople.mock.calls[0][1]).toEqual([7]);
    expect(result).toMatchObject({ mode: "HR", selected: { organizationId: 5, departmentId: null, includeChildren: true, q: "" } });
    expect(result.organizations).toEqual([{ id: 5, name: "College" }, { id: 3, name: "Hospital" }].sort((a, b) => a.name.localeCompare(b.name)));
    leaveFollowUpAccess.visibleFor.mockResolvedValue(headVisible());
    expect(await get()).toMatchObject({ mode: "HEAD", organizations: [] });
  });

  it("someone who may not see the screen at all is refused and nothing is read", async () => {
    leaveFollowUpAccess.visibleFor.mockRejectedValue(errors.forbidden());
    await expect(get()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(teamRepo.listPeople).not.toHaveBeenCalled();
    expect(leaveRepo.listApplications).not.toHaveBeenCalled();
  });
});

describe("the applications waiting for approval", () => {
  it("are read for the same departments, as PENDING, with the policy's approval days and today, and without any scope of the viewer's own", async () => {
    leaveRepo.listApplications.mockResolvedValue([waitingRow()]);
    leaveRepo.countApplications.mockResolvedValue(1);
    await get({ departmentId: 1, q: "anil" });
    const call = leaveRepo.listApplications.mock.calls[0][0];
    expect(call).toMatchObject({ campusId: 1, limit: 50, offset: 0, scope: { all: true }, filters: { status: "PENDING", waiting: true, departmentIds: [1, 2], q: "anil", hodDays: 3, today: "2027-03-20" } });
    expect(leaveRepo.countApplications.mock.calls[0][0].filters).toEqual(call.filters);
  });

  it("shows the number, the person by Emp No, the dates, the days, where it waits and whether it is overdue; never the leave type or the reason", async () => {
    leaveRepo.listApplications.mockResolvedValue([waitingRow(), waitingRow({ id: 10, applicationNo: 5, waiting: { stageNo: 1, stageName: "Head", held: false, openedOn: "2027-03-19", dueOn: "2027-03-22", approverNames: [] } })]);
    leaveRepo.countApplications.mockResolvedValue(2);
    const { waiting } = await get();
    expect(waiting.total).toBe(2);
    expect(waiting.items[0]).toMatchObject({ id: 9, applicationNo: "LV-2027-000004", requestId: 90, empNo: 4516, from: "2027-03-22", to: "2027-03-23", leaveDays: "2.0", overdue: true });
    expect(waiting.items[1].overdue).toBe(false);
    expect(JSON.stringify(waiting)).not.toMatch(/Chest|pain|Sick|"SL"/);
  });

  it("an application that is not waiting at a step is left out of the list", async () => {
    leaveRepo.listApplications.mockResolvedValue([waitingRow({ waiting: null })]);
    expect((await get()).waiting.items).toEqual([]);
  });
});
