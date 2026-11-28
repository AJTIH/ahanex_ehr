import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { errors } from "@/lib/errors";

vi.mock("@/lib/auth/authorization", () => ({ requireScope: vi.fn() }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ findLatestEmployment: vi.fn() }));
vi.mock("@/features/leave-balance/services/leaveBalanceReadService", () => ({ leaveBalanceReadService: { getMyBalances: vi.fn(), getForEmployee: vi.fn() } }));
vi.mock("@/features/leave-type/repositories/leaveTypeRepository", () => ({ listActive: vi.fn() }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/attendance/repositories/teamAttendanceRepository", () => ({ listScopedDepartments: vi.fn() }));
vi.mock("@/features/leave-application/lib/build-leave-context", () => ({ campusToday: vi.fn(() => "2027-03-10") }));
vi.mock("@/features/leave-application/services/leaveApplicationService", () => ({ applicationLabel: (no, year) => `LV-${year}-${String(no).padStart(6, "0")}` }));
vi.mock("@/features/leave-application/repositories/leaveApplicationRepository", () => ({
  listApplications: vi.fn(), countApplications: vi.fn(), listYears: vi.fn(), getApplication: vi.fn(), getEmploymentContext: vi.fn(), listDays: vi.fn(), searchEmployees: vi.fn(),
}));

const { requireScope } = await import("@/lib/auth/authorization");
const employmentRepository = await import("@/features/employee/repositories/employmentRepository");
const { leaveBalanceReadService } = await import("@/features/leave-balance/services/leaveBalanceReadService");
const leaveTypeRepository = await import("@/features/leave-type/repositories/leaveTypeRepository");
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");
const teamRepository = await import("@/features/attendance/repositories/teamAttendanceRepository");
const repo = await import("@/features/leave-application/repositories/leaveApplicationRepository");
const { leaveApplicationReadService } = await import("@/features/leave-application/services/leaveApplicationReadService");

// Medicine > Ward A > ICU, and Billing (organization 2), as the department repository returns them.
const dept = (id, name, parentId) => ({ id, name, parentId, organizationId: 2, organizationName: "Hospital" });
const TREE = [dept(1, "Medicine", null), dept(2, "Ward A", 1), dept(3, "ICU", 2), dept(4, "Billing", null)];
const me = { ...makeActor({ id: 10 }), personId: 100 };
const other = { ...makeActor({ id: 11 }), personId: 101 };
const app = (patch = {}) => ({
  id: 500, campusId: 1, applicationNo: 7, applicationYear: 2027, employmentId: 55, organizationId: 2, departmentId: 10, status: "PENDING", requestStatus: "PENDING", appliedBy: 10, leaveDays: 20, fromDate: "2027-03-15", toDate: "2027-03-16", reason: "Family event",
  flags: ["OVER_WINDOW"], needsDirector: false, approvalRequestId: 90, submittedAt: "2027-03-10T06:00:00.000Z", empNo: 4516, fullName: "Anil K", leaveTypeCode: "CL", leaveTypeName: "Casual", departmentName: "Nursing", ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  employmentRepository.findLatestEmployment.mockResolvedValue({ id: 55 });
  leaveBalanceReadService.getMyBalances.mockResolvedValue({ employmentId: 55, empNo: 4516, cards: [{ leaveTypeId: 1, code: "CL", name: "Casual" }, { leaveTypeId: 2, code: "AL", name: "Annual" }] });
  leaveTypeRepository.listActive.mockResolvedValue([{ id: 1, half_day_allowed: 1 }, { id: 2, half_day_allowed: 0 }]);
  repo.listYears.mockResolvedValue([2026]);
  repo.listApplications.mockResolvedValue([app()]);
  repo.countApplications.mockResolvedValue(1);
  requireScope.mockResolvedValue({ all: false, organizationIds: [2], departmentIds: [], self: false });
  hrPolicyService.getPolicy.mockResolvedValue({ hodApprovalDays: 3 });
  teamRepository.listScopedDepartments.mockResolvedValue(TREE);
});

describe("getMyLeave", () => {
  it("says NOT_LINKED for a login with no person and NO_EMPLOYMENT for a person with none", async () => {
    await expect(leaveApplicationReadService.getMyLeave({ ...me, personId: null })).resolves.toEqual({ state: "NOT_LINKED" });
    employmentRepository.findLatestEmployment.mockResolvedValue(null);
    await expect(leaveApplicationReadService.getMyLeave(me)).resolves.toEqual({ state: "NO_EMPLOYMENT" });
  });

  it("lists only the signed-in person's own employment, for the year, with the types that may be applied for and their half-day flags", async () => {
    const result = await leaveApplicationReadService.getMyLeave(me, {});
    expect(repo.listApplications).toHaveBeenCalledWith(expect.objectContaining({ campusId: 1, filters: { employmentId: 55, year: 2027 }, limit: 25, offset: 0 }));
    expect(result).toMatchObject({ state: "OK", employmentId: 55, year: 2027, years: [2027, 2026], total: 1, page: 1, pageSize: 25 });
    expect(result.types).toEqual([{ leaveTypeId: 1, code: "CL", name: "Casual", halfDayAllowed: true }, { leaveTypeId: 2, code: "AL", name: "Annual", halfDayAllowed: false }]);
    expect(result.items[0]).toMatchObject({ applicationNo: "LV-2027-000007", leaveDays: "2.0", from: "2027-03-15", status: "PENDING", requestId: 90 });
  });

  it("lets a waiting application be withdrawn and an approved one be cancelled only before its first day", async () => {
    repo.listApplications.mockResolvedValue([app({ id: 1, status: "PENDING" }), app({ id: 2, status: "APPROVED", fromDate: "2027-03-15" }), app({ id: 3, status: "APPROVED", fromDate: "2027-03-09" }), app({ id: 4, status: "REJECTED" })]);
    const items = (await leaveApplicationReadService.getMyLeave(me)).items;
    expect(items.map((i) => [i.canWithdraw, i.canCancel])).toEqual([[true, false], [false, true], [false, false], [false, false]]);
  });

  it("offers Withdraw only to the person who sent the application, and not once its request was approved (debit pending)", async () => {
    repo.listApplications.mockResolvedValue([app({ id: 1 }), app({ id: 2, appliedBy: 12 }), app({ id: 3, requestStatus: "APPROVED" })]);
    const items = (await leaveApplicationReadService.getMyLeave(me)).items;
    expect(items.map((i) => i.canWithdraw)).toEqual([true, false, false]);
    expect(items.map((i) => i.debitFailed)).toEqual([false, false, true]);
    expect(items[2].canCancel).toBe(true); // before its first day, the employee can close it too
  });

  it("pages 25 at a time and a chosen year is kept", async () => {
    await leaveApplicationReadService.getMyLeave(me, { year: "2026", page: "3" });
    expect(repo.listApplications).toHaveBeenCalledWith(expect.objectContaining({ filters: { employmentId: 55, year: 2026 }, limit: 25, offset: 50 }));
  });
});

describe("listApplications", () => {
  it("needs the view right, applies the viewer's scope to the query and shows Emp No", async () => {
    const result = await leaveApplicationReadService.listApplications(me, { status: "PENDING", q: "45" });
    expect(requireScope).toHaveBeenCalledWith(me, "HR.LEAVE.VIEW");
    expect(repo.listApplications).toHaveBeenCalledWith(expect.objectContaining({ scope: { all: false, organizationIds: [2], departmentIds: [], self: false }, filters: { status: "PENDING", year: 2027, q: "45", hodDays: 3, today: "2027-03-10" }, limit: 25, offset: 0 }));
    expect(result.items[0]).toMatchObject({ empNo: 4516, fullName: "Anil K", leaveTypeCode: "CL" });
    expect(result.items[0]).not.toHaveProperty("empId");
  });

  it("is refused for a user without the view right", async () => {
    requireScope.mockRejectedValue(errors.forbidden());
    await expect(leaveApplicationReadService.listApplications(me, {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listApplications).not.toHaveBeenCalled();
  });
});

describe("getApplication", () => {
  beforeEach(() => {
    repo.getApplication.mockResolvedValue(app());
    repo.getEmploymentContext.mockResolvedValue({ personId: 100, empNo: 4516, fullName: "Anil K" });
    repo.listDays.mockResolvedValue([{ date: "2027-03-15", dayKind: "LEAVE", tenths: 10, leaveTypeCode: "CL", holidayName: null, unrostered: true }]);
  });

  it("shows the applicant their application with its days", async () => {
    const result = await leaveApplicationReadService.getApplication(me, 500);
    expect(result.days).toEqual([{ date: "2027-03-15", kind: "LEAVE", days: "1.0", leaveTypeCode: "CL", holidayName: null, unrostered: true }]);
    expect(requireScope).not.toHaveBeenCalled();
  });

  it("shows HR whose scope covers it, and hides it from anyone else", async () => {
    await expect(leaveApplicationReadService.getApplication(other, 500)).resolves.toMatchObject({ id: 500 });
    requireScope.mockResolvedValue({ all: false, organizationIds: [9], departmentIds: [], self: false });
    await expect(leaveApplicationReadService.getApplication(other, 500)).rejects.toMatchObject({ code: "NOT_FOUND" });
    requireScope.mockRejectedValue(errors.forbidden());
    await expect(leaveApplicationReadService.getApplication(other, 500)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("listApplications: follow-up filters, waiting step and overdue", () => {
  const waiting = (dueOn, patch = {}) => ({ stageNo: 1, stageName: "Head", held: false, openedOn: "2027-03-07", dueOn, approverNames: ["Dr Mathew"], ...patch });
  const list = (query = {}) => leaveApplicationReadService.listApplications(me, query);
  const sentFilters = () => repo.listApplications.mock.calls[0][0].filters;

  it("passes the type, month, flag and overdue filters to the query and nothing else when none is chosen", async () => {
    await list({});
    expect(Object.keys(sentFilters()).sort()).toEqual(["hodDays", "q", "status", "today", "year"].sort());
    vi.clearAllMocks();
    repo.listApplications.mockResolvedValue([]);
    repo.countApplications.mockResolvedValue(0);
    await list({ leaveTypeId: "4", month: "3", flag: "LATE", overdue: "1" });
    expect(sentFilters()).toMatchObject({ leaveTypeId: 4, month: 3, flag: "LATE", overdue: true, hodDays: 3, today: "2027-03-10" });
    expect(sentFilters()).not.toHaveProperty("year"); // Overdue only looks at every year unless one is chosen
  });

  it("reads the policy's HOD approval days once and hands them to the query", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ hodApprovalDays: 5 });
    const result = await list({});
    expect(sentFilters().hodDays).toBe(5);
    expect(result.hodApprovalDays).toBe(5);
  });

  it("a department filter covers the department and the ones below it, or only itself when children are off", async () => {
    await list({ departmentId: "1" });
    expect(sentFilters().departmentIds.sort()).toEqual([1, 2, 3]);
    vi.clearAllMocks();
    repo.listApplications.mockResolvedValue([]);
    repo.countApplications.mockResolvedValue(0);
    await list({ departmentId: "1", includeChildren: "0" });
    expect(sentFilters().departmentIds).toEqual([1]);
  });

  it("a department outside the viewer's scope is 'not found' and nothing is queried", async () => {
    await expect(list({ departmentId: "99" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(repo.listApplications).not.toHaveBeenCalled();
  });

  it("hands the departments (depth-first, indented) and the active leave types to the filter controls", async () => {
    leaveTypeRepository.listActive.mockResolvedValue([{ id: 1, code: "CL", name: "Casual leave", half_day_allowed: 1 }]);
    const result = await list({});
    expect(result.departments).toEqual([{ id: 1, name: "Medicine", depth: 0 }, { id: 2, name: "Ward A", depth: 1 }, { id: 3, name: "ICU", depth: 2 }, { id: 4, name: "Billing", depth: 0 }]);
    expect(result.leaveTypes).toEqual([{ id: 1, code: "CL", name: "Casual leave" }]);
  });

  it("a waiting application is overdue the day AFTER its due day: due today is not overdue, due yesterday is", async () => {
    repo.listApplications.mockResolvedValue([app({ id: 1, waiting: waiting("2027-03-09") }), app({ id: 2, waiting: waiting("2027-03-10") }), app({ id: 3, waiting: waiting("2027-03-11") })]);
    const items = (await list({})).items;
    expect(items.map((i) => i.overdue)).toEqual([true, false, false]);
    expect(items[0].waiting).toEqual({ stageNo: 1, stageName: "Head", held: false, openedOn: "2027-03-07", dueOn: "2027-03-09", approverNames: ["Dr Mathew"] });
  });

  it("the Director's and HR's steps are overdue by the same rule as the head's", async () => {
    repo.listApplications.mockResolvedValue([app({ id: 1, waiting: waiting("2027-03-01", { stageNo: 2, stageName: "Director" }) }), app({ id: 2, waiting: waiting("2027-03-01", { stageNo: 3, stageName: "HR" }) })]);
    expect((await list({})).items.map((i) => i.overdue)).toEqual([true, true]);
  });

  it("an application that is not waiting at a step has no waiting line and is never overdue; a held step (nobody found) is overdue like any other", async () => {
    repo.listApplications.mockResolvedValue([app({ id: 1, status: "APPROVED", waiting: null }), app({ id: 2, waiting: waiting("2027-03-01", { held: true, approverNames: [] }) })]);
    const items = (await list({})).items;
    expect(items[0]).toMatchObject({ waiting: null, overdue: false });
    expect(items[1]).toMatchObject({ overdue: true, waiting: { held: true, approverNames: [] } });
  });
});

describe("apply on behalf: searchEmployees and getApplyOptions", () => {
  const applyScope = { all: false, organizationIds: [2], departmentIds: [], self: false };
  const context = { employmentId: 55, personId: 101, campusId: 1, empNo: 4516, fullName: "Anil K", organizationId: 2, departmentId: 10 };
  beforeEach(() => {
    requireScope.mockResolvedValue(applyScope);
    repo.searchEmployees.mockResolvedValue([{ employmentId: 55, empNo: 4516, fullName: "Anil K", departmentName: "Nursing" }]);
    repo.getEmploymentContext.mockResolvedValue(context);
    leaveBalanceReadService.getForEmployee.mockResolvedValue({ employmentId: 55, empNo: 4516, cards: [{ leaveTypeId: 1, code: "CL", name: "Casual" }, { leaveTypeId: 2, code: "ML", name: "Maternity" }] });
    leaveTypeRepository.listActive.mockResolvedValue([{ id: 1, half_day_allowed: 1 }, { id: 2, half_day_allowed: 0 }]);
  });

  it("searchEmployees needs the apply right, passes the viewer's scope and today to the query, and returns the people as found", async () => {
    const found = await leaveApplicationReadService.searchEmployees(me, "  45 ");
    expect(requireScope).toHaveBeenCalledWith(me, "HR.LEAVE.APPLY");
    expect(repo.searchEmployees).toHaveBeenCalledWith({ campusId: 1, scope: applyScope, user: me, q: "45", today: "2027-03-10", limit: 10 });
    expect(found).toEqual([{ employmentId: 55, empNo: 4516, fullName: "Anil K", departmentName: "Nursing" }]);
    expect(found[0]).not.toHaveProperty("empId");
  });

  it("searchEmployees answers nothing for fewer than 2 characters, without asking for a right or reading anything", async () => {
    await expect(leaveApplicationReadService.searchEmployees(me, " a ")).resolves.toEqual([]);
    await expect(leaveApplicationReadService.searchEmployees(me, undefined)).resolves.toEqual([]);
    expect(requireScope).not.toHaveBeenCalled();
    expect(repo.searchEmployees).not.toHaveBeenCalled();
  });

  it("searchEmployees is refused for a user without the apply right", async () => {
    requireScope.mockRejectedValue(errors.forbidden());
    await expect(leaveApplicationReadService.searchEmployees(me, "anil")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.searchEmployees).not.toHaveBeenCalled();
  });

  it("getApplyOptions gives the employee by Emp No, the types they may be given with their half-day flags, and today", async () => {
    const options = await leaveApplicationReadService.getApplyOptions(me, 55);
    expect(requireScope).toHaveBeenCalledWith(me, "HR.LEAVE.APPLY");
    expect(leaveBalanceReadService.getForEmployee).toHaveBeenCalledWith(me, 55);
    expect(options).toEqual({
      employee: { employmentId: 55, empNo: 4516, fullName: "Anil K" },
      types: [{ leaveTypeId: 1, code: "CL", name: "Casual", halfDayAllowed: true }, { leaveTypeId: 2, code: "ML", name: "Maternity", halfDayAllowed: false }],
      today: "2027-03-10",
    });
  });

  it("getApplyOptions is 'not found' for an employee outside the apply scope, in another campus, missing, or a bad id; nothing else is read", async () => {
    requireScope.mockResolvedValue({ all: false, organizationIds: [9], departmentIds: [], self: false });
    await expect(leaveApplicationReadService.getApplyOptions(me, 55)).rejects.toMatchObject({ code: "NOT_FOUND" });
    requireScope.mockResolvedValue(applyScope);
    repo.getEmploymentContext.mockResolvedValue({ ...context, campusId: 2 });
    await expect(leaveApplicationReadService.getApplyOptions(me, 55)).rejects.toMatchObject({ code: "NOT_FOUND" });
    repo.getEmploymentContext.mockResolvedValue(null);
    await expect(leaveApplicationReadService.getApplyOptions(me, 55)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(leaveApplicationReadService.getApplyOptions(me, "abc")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(leaveBalanceReadService.getForEmployee).not.toHaveBeenCalled();
  });

  it("getApplyOptions is refused without the apply right and passes the ledger's refusal on", async () => {
    requireScope.mockRejectedValue(errors.forbidden());
    await expect(leaveApplicationReadService.getApplyOptions(me, 55)).rejects.toMatchObject({ code: "FORBIDDEN" });
    requireScope.mockResolvedValue(applyScope);
    leaveBalanceReadService.getForEmployee.mockRejectedValue(errors.forbidden());
    await expect(leaveApplicationReadService.getApplyOptions(me, 55)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("listApplications: the year, and 'Overdue only'", () => {
  const sent = () => repo.listApplications.mock.calls.at(-1)[0].filters;
  const list = (query = {}) => leaveApplicationReadService.listApplications(me, query);

  it("applies the current year by default, a chosen year, and no year for All years", async () => {
    await list({});
    expect(sent().year).toBe(2027);
    await list({ year: "2026" });
    expect(sent().year).toBe(2026);
    await list({ allYears: "1" });
    expect(sent()).not.toHaveProperty("year");
    expect((await list({ allYears: "1" })).yearsOff).toBe(true);
  });

  it("'Overdue only' looks at every year unless a year is chosen (an application waiting since December for a January leave is still overdue)", async () => {
    await list({ overdue: "1" });
    expect(sent()).not.toHaveProperty("year");
    expect(sent().overdue).toBe(true);
    await list({ overdue: "1", year: "2027" });
    expect(sent().year).toBe(2027);
    expect((await list({ overdue: "1" })).yearsOff).toBe(true);
    expect((await list({ overdue: "1", year: "2027" })).yearsOff).toBe(false);
    expect((await list({})).yearsOff).toBe(false);
  });

  it("the plain list still shows the viewer the current year for the year control", async () => {
    expect(await list({ overdue: "1" })).toMatchObject({ year: 2027, years: [2028, 2027, 2026, 2025] });
  });
});

describe("apply on behalf: an own-record (self) scope", () => {
  it("getApplyOptions lets a self scope open their own record and still refuses someone else's", async () => {
    requireScope.mockResolvedValue({ all: false, organizationIds: [], departmentIds: [], self: true });
    repo.getEmploymentContext.mockResolvedValue({ employmentId: 55, personId: 100, campusId: 1, empNo: 4516, fullName: "Anil K", organizationId: 2, departmentId: 10, userId: me.id });
    leaveBalanceReadService.getForEmployee.mockResolvedValue({ employmentId: 55, empNo: 4516, cards: [] });
    leaveTypeRepository.listActive.mockResolvedValue([]);
    await expect(leaveApplicationReadService.getApplyOptions(me, 55)).resolves.toMatchObject({ employee: { empNo: 4516 } });
    repo.getEmploymentContext.mockResolvedValue({ employmentId: 56, personId: 101, campusId: 1, empNo: 4517, fullName: "Meera", organizationId: 2, departmentId: 10, userId: 999 });
    await expect(leaveApplicationReadService.getApplyOptions(me, 56)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
