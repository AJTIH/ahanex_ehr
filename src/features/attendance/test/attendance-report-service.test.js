import { beforeEach, describe, expect, it, vi } from "vitest";
import { OTHER_CAMPUS_ID, makeActor } from "../../../../test-support/actors.js";
import { clockOn } from "../rules/day-status";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/attendance/repositories/teamAttendanceRepository", () => ({ listScopedDepartments: vi.fn(), listPeople: vi.fn(), headedDepartmentIds: vi.fn(), listDepartmentTree: vi.fn() }));
vi.mock("@/features/attendance/services/attendanceMonthReader", async () => {
  const actual = await vi.importActual("@/features/attendance/services/attendanceMonthReader");
  return { ...actual, readTeamSummaries: vi.fn(), readEmployeeMonth: vi.fn() };
});

const repo = await import("@/features/attendance/repositories/teamAttendanceRepository");
const reader = await import("@/features/attendance/services/attendanceMonthReader");
const { auditService } = await import("@/services/auditService");
const { attendanceReportService } = await import("@/features/attendance/services/attendanceReportService");

const VIEW = "HR.ATTENDREPORT.VIEW";
const NOW = clockOn("2027-03-20", "12:00");
const dept = (id, name, parentId, organizationId, organizationName) => ({ id, name, parentId, organizationId, organizationName, depth: 0 });
// Hospital (org 3): Medicine > Ward A > ICU, and Billing. College (org 5): Anatomy.
const ALL = [dept(1, "Medicine", null, 3, "Hospital"), dept(2, "Ward A", 1, 3, "Hospital"), dept(3, "ICU", 2, 3, "Hospital"), dept(4, "Billing", null, 3, "Hospital"), dept(7, "Anatomy", null, 5, "College")];
const person = (employmentId, empNo) => ({ employmentId, empNo, fullName: `Person ${empNo}`, organizationId: 3, startedOn: "2026-01-05", endedOn: null, departmentName: "Medicine" });
const SUMMARY = { present: 10, lateWithinGrace: 0, lateWithoutReason: 0, earlyGoing: 0, missedPunch: 0, absent: 0, workedOnOff: 0, graceUsed: 0, graceMonthLimit: 90, deductionDays: 0 };
const ids = (call) => [...repo.listPeople.mock.calls[call][1]].sort((a, b) => a - b);
const campusWide = makeActor({ permissions: [VIEW] });
const orgScoped = makeActor({ permissions: [], scoped: { [VIEW]: { organizationIds: [3] } } });
const deptScoped = makeActor({ permissions: [], scoped: { [VIEW]: { departmentIds: [2] } } });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listScopedDepartments.mockResolvedValue(ALL);
  repo.listPeople.mockResolvedValue({ rows: [person(500, "4516")], total: 1 });
  reader.readTeamSummaries.mockResolvedValue(new Map([[500, SUMMARY]]));
  reader.readEmployeeMonth.mockResolvedValue({ outsideEmployment: false, rule: { code: "DEFAULT", graceDay: 30, graceMonth: 90 }, rows: [], summary: SUMMARY, hasPunches: true });
});

// The right is a SCOPED data right: campus-wide, organization and department scopes are all allowed (and limit what is listed); only holding it nowhere,
// or only at another campus, is refused. Both operations check it first, and nothing is read for a refused caller.
const OPERATIONS = {
  getReport: (actor) => attendanceReportService.getReport(actor, {}, "2027-03", { nowMs: NOW }),
  getEmployee: (actor) => attendanceReportService.getEmployee(actor, 500, "2027-03", { nowMs: NOW }),
};
for (const [name, call] of Object.entries(OPERATIONS)) {
  describe(`authorization: attendanceReportService.${name} [${VIEW}]`, () => {
    const untouched = () => {
      expect(repo.listScopedDepartments).not.toHaveBeenCalled();
      expect(repo.listPeople).not.toHaveBeenCalled();
      expect(reader.readEmployeeMonth).not.toHaveBeenCalled();
    };

    it("refuses a caller with no session, and touches nothing", async () => {
      await expect(Promise.resolve().then(() => call(null))).rejects.toBeTruthy();
      untouched();
    });

    it("refuses a signed-in user who does not hold the right (FORBIDDEN)", async () => {
      await expect(call(makeActor({ permissions: ["DASHBOARD.VIEW"] }))).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
      untouched();
    });

    it("refuses a user who holds the right only at another campus", async () => {
      const actor = makeActor({ permissions: [], elsewhere: [VIEW] });
      expect(actor.permissions.get(OTHER_CAMPUS_ID).has(VIEW)).toBe(true);
      await expect(call(actor)).rejects.toMatchObject({ code: "FORBIDDEN" });
      untouched();
    });

    it("refuses a user who holds only the menu right (ACCESS opens the screen, it shows no data)", async () => {
      await expect(call(makeActor({ permissions: ["HR.ATTENDREPORT.ACCESS"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
      untouched();
    });

    it("allows a campus-wide, an organization-scoped and a department-scoped holder", async () => {
      for (const actor of [campusWide, orgScoped, deptScoped]) await expect(call(actor)).resolves.toMatchObject({ state: "OK" });
    });
  });
}

describe("getReport - what the scope covers", () => {
  it("a campus-wide right asks for every department and lists them all, across organizations", async () => {
    await attendanceReportService.getReport(campusWide, {}, "2027-03", { nowMs: NOW });
    expect(repo.listScopedDepartments).toHaveBeenCalledWith(1, expect.objectContaining({ all: true }));
    expect(ids(0)).toEqual([1, 2, 3, 4, 7]);
  });

  it("an organization-scoped right passes that scope to the repository, which returns only that organization's departments", async () => {
    repo.listScopedDepartments.mockResolvedValue(ALL.filter((d) => d.organizationId === 3));
    const result = await attendanceReportService.getReport(orgScoped, {}, "2027-03", { nowMs: NOW });
    expect(repo.listScopedDepartments).toHaveBeenCalledWith(1, expect.objectContaining({ all: false, organizationIds: [3] }));
    expect(ids(0)).toEqual([1, 2, 3, 4]);
    expect(result.organizations).toEqual([{ id: 3, name: "Hospital" }]);
  });

  it("a department-scoped right covers that department and the ones below it: the picker shows them as a tree", async () => {
    repo.listScopedDepartments.mockResolvedValue(ALL.filter((d) => [2, 3].includes(d.id)));
    const result = await attendanceReportService.getReport(deptScoped, {}, "2027-03", { nowMs: NOW });
    expect(repo.listScopedDepartments).toHaveBeenCalledWith(1, expect.objectContaining({ departmentIds: [2] }));
    expect(result.departments.map((d) => [d.name, d.depth])).toEqual([["Ward A", 0], ["ICU", 1]]);
  });

  it("a scope that covers no active department gives an empty report, not an error", async () => {
    repo.listScopedDepartments.mockResolvedValue([]);
    repo.listPeople.mockResolvedValue({ rows: [], total: 0 });
    const result = await attendanceReportService.getReport(deptScoped, {}, "2027-03", { nowMs: NOW });
    expect(result.people).toEqual([]);
    expect(result.organizations).toEqual([]);
  });
});

describe("getReport - choosing an organization and a department", () => {
  it("lists the organizations to choose from, by name", async () => {
    const result = await attendanceReportService.getReport(campusWide, {}, "2027-03", { nowMs: NOW });
    expect(result.organizations).toEqual([{ id: 5, name: "College" }, { id: 3, name: "Hospital" }]);
  });

  it("choosing an organization lists only its departments", async () => {
    await attendanceReportService.getReport(campusWide, { organizationId: 5 }, "2027-03", { nowMs: NOW });
    expect(ids(0)).toEqual([7]);
  });

  it("an organization the scope does not cover is 'not found' and no people are read", async () => {
    repo.listScopedDepartments.mockResolvedValue(ALL.filter((d) => d.organizationId === 3));
    await expect(attendanceReportService.getReport(orgScoped, { organizationId: 5 }, "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(repo.listPeople).not.toHaveBeenCalled();
  });

  it("a department with its children: Medicine brings Ward A and ICU, not Billing", async () => {
    await attendanceReportService.getReport(campusWide, { departmentId: 1 }, "2027-03", { nowMs: NOW });
    expect(ids(0)).toEqual([1, 2, 3]);
  });

  it("a department without its children is just itself", async () => {
    await attendanceReportService.getReport(campusWide, { departmentId: 1, includeChildren: false }, "2027-03", { nowMs: NOW });
    expect(ids(0)).toEqual([1]);
  });

  it("a department from another organization than the one chosen is 'not found'", async () => {
    await expect(attendanceReportService.getReport(campusWide, { organizationId: 5, departmentId: 1 }, "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a department outside the scope is 'not found'", async () => {
    repo.listScopedDepartments.mockResolvedValue(ALL.filter((d) => [2, 3].includes(d.id)));
    await expect(attendanceReportService.getReport(deptScoped, { departmentId: 4 }, "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("'all departments' with child departments off means the top-level departments, not every department", async () => {
    await attendanceReportService.getReport(campusWide, { includeChildren: false }, "2027-03", { nowMs: NOW });
    expect(ids(0)).toEqual([1, 4, 7]);
  });

  it("the selection is echoed back with the organization", async () => {
    const result = await attendanceReportService.getReport(campusWide, { organizationId: 3, departmentId: 2, q: " 45 " }, "2027-03", { nowMs: NOW });
    expect(result.selected).toEqual({ organizationId: 3, departmentId: 2, includeChildren: true, q: "45" });
  });
});

describe("getReport - the result", () => {
  it("returns the people with the month summary, the page, and never the internal Emp ID", async () => {
    const result = await attendanceReportService.getReport(campusWide, {}, "2027-03", { nowMs: NOW });
    expect(result).toMatchObject({ state: "OK", month: "2027-03", page: { page: 1, pageSize: 20, total: 1 } });
    expect(result.people).toEqual([{ employmentId: 500, empNo: "4516", fullName: "Person 4516", departmentName: "Medicine", summary: SUMMARY }]);
    expect(JSON.stringify(result)).not.toMatch(/empId|emp_id/);
  });

  it("refuses a bad month before reading anything, even for someone with no right", async () => {
    await expect(attendanceReportService.getReport(makeActor({ permissions: [] }), {}, "2027-04", { nowMs: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.listScopedDepartments).not.toHaveBeenCalled();
  });

  it("a denied attempt is audited", async () => {
    await expect(attendanceReportService.getReport(makeActor({ permissions: [] }), {}, "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED" }));
  });
});

describe("getEmployee", () => {
  it("opens a person who is in a department of the scope, checked against ALL the departments of the scope", async () => {
    const result = await attendanceReportService.getEmployee(campusWide, "500", "2027-03", { nowMs: NOW });
    expect(result).toMatchObject({ state: "OK", employee: { empNo: "4516" }, summary: SUMMARY });
    const [, departmentIds, , , options] = repo.listPeople.mock.calls[0];
    expect([...departmentIds].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 7]);
    expect(options).toMatchObject({ employmentId: 500, limit: 1 });
  });

  it("a person outside the scope is 'not found' and nothing of them is read", async () => {
    repo.listPeople.mockResolvedValue({ rows: [], total: 0 });
    await expect(attendanceReportService.getEmployee(orgScoped, "999", "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(reader.readEmployeeMonth).not.toHaveBeenCalled();
  });

  it("an id that is not a positive whole number is 'not found' without a query", async () => {
    for (const bad of ["abc", "0", "-3", "1.5", ""]) await expect(attendanceReportService.getEmployee(campusWide, bad, "2027-03", { nowMs: NOW }), bad).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(repo.listPeople).not.toHaveBeenCalled();
  });
});
