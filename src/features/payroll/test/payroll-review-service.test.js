import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { CLOSED_TREE, OLD_ANNEXE, OLD_WARD, TREE, fakeListScopedDepartments, fakeListScopedDepartmentsOf } from "./department-tree.js";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
// The department list's grouped reads run against this stand-in in "the query count does not grow" (each execute is one statement).
vi.mock("@/lib/db/mysql", () => ({ db: { execute: vi.fn(async () => [[]]) } }));
vi.mock("@/features/payroll/repositories/payrollDepartmentListRepository", () => ({
  listPeriodsOfMonth: vi.fn(),
  countPayingEmployees: vi.fn(),
  countPersonBlockers: vi.fn(),
  countOtherLockedMonths: vi.fn(),
  netTotalsOfPeriods: vi.fn(),
}));
vi.mock("@/features/payroll/repositories/payrollPeriodRepository", () => ({
  findOrganization: vi.fn(),
  findDepartment: vi.fn(),
  findPeriod: vi.fn(),
  findPeriodByIdForUpdate: vi.fn(),
  listPeriodsOfDepartment: vi.fn(),
  insertEvent: vi.fn(),
}));
vi.mock("@/features/payroll/repositories/payrollRunRepository", () => ({
  listLinesPage: vi.fn(),
  summary: vi.fn(),
  findLine: vi.fn(),
  setExcluded: vi.fn(),
}));
vi.mock("@/features/payroll/services/payrollPrecheckService", () => ({ payrollPrecheckService: { run: vi.fn() } }));
vi.mock("@/features/organization/repositories/organizationRepository", () => ({ listOrganizations: vi.fn() }));
// Payroll reads departments through its own repository (inactive departments included); Team attendance's repository is still stubbed for teamAttendanceCore's import.
vi.mock("@/features/payroll/repositories/payrollDepartmentRepository", () => ({ listScopedDepartments: vi.fn() }));
vi.mock("@/features/attendance/repositories/teamAttendanceRepository", () => ({}));
// teamAttendanceCore (the real arrange() is used) imports the month reader; the department list needs none of it.
vi.mock("@/features/attendance/services/attendanceMonthReader", () => ({}));

const periodRepo = await import("@/features/payroll/repositories/payrollPeriodRepository");
const runRepo = await import("@/features/payroll/repositories/payrollRunRepository");
const orgRepo = await import("@/features/organization/repositories/organizationRepository");
const deptRepo = await import("@/features/payroll/repositories/payrollDepartmentRepository");
const listRepo = await import("@/features/payroll/repositories/payrollDepartmentListRepository");
const actualListRepo = await vi.importActual("@/features/payroll/repositories/payrollDepartmentListRepository");
const { db } = await import("@/lib/db/mysql");
const { withTransaction } = await import("@/lib/db/transaction");
const { auditService } = await import("@/services/auditService");
const { payrollPrecheckService } = await import("@/features/payroll/services/payrollPrecheckService");
const { payrollReviewService } = await import("@/features/payroll/services/payrollReviewService");

const ORG = 3;
const DEPT = 30; // Nursing
const OTHER_DEPT = 31; // Housekeeping, in the same organization
const CHILD_DEPT = 32; // ICU, a child department of Nursing
const MONTH = "2026-03";
const period = (patch = {}) => ({ id: 9, campusId: 1, organizationId: ORG, departmentId: DEPT, month: MONTH, status: "LOCKED", jobState: "DONE", employeesDone: 2, employeesTotal: 2, jobError: null, cancelRequested: false, ...patch });
const runLine = (patch = {}) => ({ id: 77, periodId: 9, employeeId: 41, status: "OK", note: null, excludeReason: null, ...patch });
const pageRow = {
  id: 77,
  employeeId: 41,
  employmentId: 5,
  empNo: "1001",
  fullName: "Asha Nair",
  daysInPeriod: 31,
  paidDays: "29",
  lopDays: "2",
  gross: "28000.00",
  deductions: "1500.00",
  net: "26500.00",
  status: "OK",
  note: "2 loss-of-pay day(s)",
  excludeReason: null,
};

const viewer = makeActor({ permissions: ["HR.PAYROLL.ACCESS", "PAYROLL.VIEW"], sensitiveAccess: true });
const noSwitch = makeActor({ permissions: ["HR.PAYROLL.ACCESS", "PAYROLL.VIEW"], sensitiveAccess: false });
const noView = makeActor({ permissions: ["HR.PAYROLL.ACCESS"], sensitiveAccess: true });
const runner = makeActor({ permissions: ["HR.PAYROLL.ACCESS", "PAYROLL.RUN"] });

const AMOUNT_KEYS = new Set(["gross", "net", "deductions", "amount"]);
function amountKeys(value, found = []) {
  if (Array.isArray(value)) value.forEach((entry) => amountKeys(entry, found));
  else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      if (AMOUNT_KEYS.has(key)) found.push(key);
      amountKeys(entry, found);
    }
  }
  return found;
}

// A department as the department repository returns it (parentId, organizationName), sorted by name as listScopedDepartments does.
const dept = (id, name, parentId = null, organizationId = ORG) => ({ id, name, parentId, organizationId, organizationName: organizationId === ORG ? "Medicity" : "Other org", depth: 0 });

beforeEach(() => {
  vi.clearAllMocks();
  periodRepo.findDepartment.mockResolvedValue({ id: DEPT, organizationId: ORG, campusId: 1, name: "Nursing" });
  periodRepo.findPeriod.mockResolvedValue(period());
  periodRepo.findPeriodByIdForUpdate.mockResolvedValue(period());
  periodRepo.listPeriodsOfDepartment.mockResolvedValue([{ month: MONTH, status: "LOCKED" }]);
  runRepo.listLinesPage.mockResolvedValue({ rows: [pageRow], total: 1, page: 1, pageSize: 50 });
  runRepo.summary.mockResolvedValue({ lines: 1, ok: 1, exceptions: 0, excluded: 0, gross: "28000.00", deductions: "1500.00", net: "26500.00" });
  runRepo.findLine.mockResolvedValue(runLine());
  payrollPrecheckService.run.mockResolvedValue({ blockers: [], warnings: [] });
  orgRepo.listOrganizations.mockResolvedValue([{ id: ORG, name: "Medicity", is_active: 1 }]);
  // What each data scope reaches (department-tree.js): Nursing (DEPT) with its child ICU (CHILD_DEPT), and Housekeeping (OTHER_DEPT).
  deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartments);
});

describe("payrollReviewService.screenOptions", () => {
  it("lists the departments of the actor's scope depth-first (scoped in SQL), the organizations that hold them, and only ended months, newest first", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { organizationIds: [ORG] } } });
    const options = await payrollReviewService.screenOptions(scoped);
    // Housekeeping and Nursing are top level, in name order; ICU sits under Nursing.
    expect(options.departments).toEqual([
      { id: OTHER_DEPT, name: "Housekeeping", organizationId: ORG, depth: 0, isActive: true },
      { id: DEPT, name: "Nursing", organizationId: ORG, depth: 0, isActive: true },
      { id: CHILD_DEPT, name: "ICU", organizationId: ORG, depth: 1, isActive: true },
    ]);
    expect(options.organizations).toEqual([{ id: ORG, name: "Medicity" }]);
    expect(deptRepo.listScopedDepartments).toHaveBeenCalledWith(1, expect.objectContaining({ all: false, organizationIds: [ORG], departmentIds: [] }));
    expect(options.months).toHaveLength(24);
    expect(options.months[0] > options.months[1]).toBe(true);
  });

  it("shows only the department and its children to an actor with a department scope, and still offers the organization to pick from", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [DEPT] } } });
    const options = await payrollReviewService.screenOptions(scoped);
    expect(options.departments.map((d) => [d.name, d.depth])).toEqual([["Nursing", 0], ["ICU", 1]]);
    expect(options.organizations).toEqual([{ id: ORG, name: "Medicity" }]);
    expect(deptRepo.listScopedDepartments).toHaveBeenCalledWith(1, expect.objectContaining({ organizationIds: [], departmentIds: [DEPT] }));
  });

  it("screenOptions shows only Nursing and its children", async () => {
    // Even when the read hands back every department of the campus (as if it were not scoped), the list is cut by the rule the checks use.
    deptRepo.listScopedDepartments.mockResolvedValue(TREE);
    const scoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [DEPT] } } });
    const options = await payrollReviewService.screenOptions(scoped);
    expect(options.departments).toEqual([
      { id: DEPT, name: "Nursing", organizationId: ORG, depth: 0, isActive: true },
      { id: CHILD_DEPT, name: "ICU", organizationId: ORG, depth: 1, isActive: true },
    ]);
    expect(options.departments.map((d) => d.id)).not.toContain(OTHER_DEPT);
    expect(options.organizations).toEqual([{ id: ORG, name: "Medicity" }]);
  });

  it("a scope on ICU alone lists ICU as a top-level row, without its parent Nursing", async () => {
    deptRepo.listScopedDepartments.mockResolvedValue(TREE);
    const scoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [CHILD_DEPT] } } });
    const options = await payrollReviewService.screenOptions(scoped);
    expect(options.departments).toEqual([{ id: CHILD_DEPT, name: "ICU", organizationId: ORG, depth: 0, isActive: true }]);
  });

  it("leaves out the departments of an inactive organization and an organization with no department in scope", async () => {
    deptRepo.listScopedDepartments.mockResolvedValue([dept(1, "Nursing"), dept(8, "Closed ward", null, 4)]);
    orgRepo.listOrganizations.mockResolvedValue([
      { id: ORG, name: "Medicity", is_active: 1 },
      { id: 7, name: "No departments in scope", is_active: 1 },
    ]);
    const options = await payrollReviewService.screenOptions(runner);
    expect(options.departments.map((d) => d.id)).toEqual([1]);
    expect(options.organizations).toEqual([{ id: ORG, name: "Medicity" }]);
    // The organizations read asks for the active ones of the actor's campus only.
    expect(orgRepo.listOrganizations).toHaveBeenCalledWith({ sql: "o.is_active = 1", params: [] }, 1);
  });

  it("returns no internal fields of a department (parent, organization name, headed flag)", async () => {
    const options = await payrollReviewService.screenOptions(runner);
    for (const department of options.departments) expect(Object.keys(department).sort()).toEqual(["depth", "id", "isActive", "name", "organizationId"]);
  });

  // Final fix wave Ruling 14: payroll's own department read includes inactive departments (CLOSED_TREE: Old ward and its annexe under Nursing, inactive).
  it("an organization scope covers an inactive department of it", async () => {
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartmentsOf(CLOSED_TREE));
    const scoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { organizationIds: [ORG] } } });
    const options = await payrollReviewService.screenOptions(scoped);
    expect(options.departments).toEqual([
      { id: OTHER_DEPT, name: "Housekeeping", organizationId: ORG, depth: 0, isActive: true },
      { id: DEPT, name: "Nursing", organizationId: ORG, depth: 0, isActive: true },
      { id: CHILD_DEPT, name: "ICU", organizationId: ORG, depth: 1, isActive: true },
      { id: OLD_WARD, name: "Old ward", organizationId: ORG, depth: 1, isActive: false },
      { id: OLD_ANNEXE, name: "Old ward annexe", organizationId: ORG, depth: 2, isActive: false },
    ]);
    // Opening the inactive department's month is allowed by the same scope.
    periodRepo.findDepartment.mockResolvedValue({ id: OLD_WARD, organizationId: ORG, campusId: 1, name: "Old ward" });
    await expect(payrollReviewService.getState(scoped, { departmentId: OLD_WARD, month: MONTH })).resolves.toMatchObject({ status: "LOCKED" });
  });

  it("an inactive scope root still covers itself and its subtree", async () => {
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartmentsOf(CLOSED_TREE));
    const scoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [OLD_WARD] } } });
    const options = await payrollReviewService.screenOptions(scoped);
    expect(options.departments).toEqual([
      { id: OLD_WARD, name: "Old ward", organizationId: ORG, depth: 0, isActive: false },
      { id: OLD_ANNEXE, name: "Old ward annexe", organizationId: ORG, depth: 1, isActive: false },
    ]);
    // The annexe's month opens (the tree is read for the scope root, inactive or not); the parent Nursing stays out of reach.
    periodRepo.findDepartment.mockResolvedValue({ id: OLD_ANNEXE, organizationId: ORG, campusId: 1, name: "Old ward annexe" });
    await expect(payrollReviewService.getState(scoped, { departmentId: OLD_ANNEXE, month: MONTH })).resolves.toMatchObject({ status: "LOCKED" });
    expect(deptRepo.listScopedDepartments).toHaveBeenLastCalledWith(1, { all: false, organizationIds: [], departmentIds: [OLD_WARD], self: false });
    periodRepo.findDepartment.mockResolvedValue({ id: DEPT, organizationId: ORG, campusId: 1, name: "Nursing" });
    await expect(payrollReviewService.getState(scoped, { departmentId: DEPT, month: MONTH })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("is forbidden without HR.PAYROLL.ACCESS and reads no department", async () => {
    await expect(payrollReviewService.screenOptions(makeActor({ permissions: [] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(deptRepo.listScopedDepartments).not.toHaveBeenCalled();
  });
});

describe("payrollReviewService.getState", () => {
  const input = { departmentId: DEPT, month: MONTH };

  it("describes a LOCKED month with progress and the department's past runs, and holds no amount-like field", async () => {
    const state = await payrollReviewService.getState(runner, input);
    expect(state).toMatchObject({ status: "LOCKED", jobState: "DONE", progress: { done: 2, total: 2 }, precheck: null, canRun: false, canCancel: true, finaliseEnabled: false, runs: [{ month: MONTH, status: "LOCKED" }] });
    expect(periodRepo.findPeriod).toHaveBeenCalledWith(DEPT, MONTH);
    expect(periodRepo.listPeriodsOfDepartment).toHaveBeenCalledWith(DEPT, 24);
    expect(payrollPrecheckService.run).not.toHaveBeenCalled();
    expect(amountKeys(state)).toEqual([]);
    expect(JSON.stringify(state)).not.toMatch(/gross|deductions|amount|"net"/i);
  });

  it("runs the pre-check of the department only for an OPEN month and allows a run when nothing blocks", async () => {
    periodRepo.findPeriod.mockResolvedValue(null);
    payrollPrecheckService.run.mockResolvedValue({ blockers: [], warnings: [{ code: "NO_WAGE_LINES", label: "x", count: 1, href: "/hr/wages" }] });
    const state = await payrollReviewService.getState(runner, input);
    expect(state).toMatchObject({ status: "OPEN", jobState: null, canRun: true, canCancel: false, precheck: { blockers: [] } });
    expect(payrollPrecheckService.run).toHaveBeenCalledWith(undefined, { departmentId: DEPT, month: MONTH });
    expect(amountKeys(state)).toEqual([]);
  });

  it("does not offer a run when the pre-check blocks or the actor lacks PAYROLL.RUN for the department", async () => {
    periodRepo.findPeriod.mockResolvedValue(null);
    payrollPrecheckService.run.mockResolvedValue({ blockers: [{ code: "PENDING_LEAVE", label: "x", count: 1, href: "/hr/leave/applications" }], warnings: [] });
    expect((await payrollReviewService.getState(runner, input)).canRun).toBe(false);
    payrollPrecheckService.run.mockResolvedValue({ blockers: [], warnings: [] });
    expect((await payrollReviewService.getState(viewer, input)).canRun).toBe(false);
    // PAYROLL.RUN held for Housekeeping only: the screen may be opened for Nursing, but not run from.
    const otherRunner = makeActor({ permissions: ["HR.PAYROLL.ACCESS"], scoped: { "PAYROLL.RUN": { departmentIds: [OTHER_DEPT] } } });
    expect((await payrollReviewService.getState(otherRunner, input)).canRun).toBe(false);
  });

  it("refuses a department outside the actor's scope and one of another campus", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { organizationIds: [99] } } });
    await expect(payrollReviewService.getState(scoped, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const housekeepingOnly = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [OTHER_DEPT] } } });
    await expect(payrollReviewService.getState(housekeepingOnly, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    periodRepo.findDepartment.mockResolvedValue({ id: DEPT, organizationId: ORG, campusId: 2, name: "Nursing" });
    await expect(payrollReviewService.getState(runner, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(periodRepo.findPeriod).not.toHaveBeenCalled();
  });

  it("opens a child department's screen for an actor scoped to its parent, and offers a run only with PAYROLL.RUN on the parent", async () => {
    periodRepo.findDepartment.mockResolvedValue({ id: CHILD_DEPT, organizationId: ORG, campusId: 1, name: "ICU" });
    periodRepo.findPeriod.mockResolvedValue(null);
    const nursingViewer = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [DEPT] } } });
    await expect(payrollReviewService.getState(nursingViewer, { departmentId: CHILD_DEPT, month: MONTH })).resolves.toMatchObject({ status: "OPEN", canRun: false });
    const nursingRunner = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [DEPT] }, "PAYROLL.RUN": { departmentIds: [DEPT] } } });
    await expect(payrollReviewService.getState(nursingRunner, { departmentId: CHILD_DEPT, month: MONTH })).resolves.toMatchObject({ status: "OPEN", canRun: true });
    expect(payrollPrecheckService.run).toHaveBeenCalledWith(undefined, { departmentId: CHILD_DEPT, month: MONTH });
  });

  it("opens the screen for an actor scoped to the department itself", async () => {
    const nursingOnly = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [DEPT] } } });
    await expect(payrollReviewService.getState(nursingOnly, input)).resolves.toMatchObject({ status: "LOCKED" });
  });

  it("passes only the stored job_error string and nothing else of the period", async () => {
    periodRepo.findPeriod.mockResolvedValue(period({ jobState: "FAILED", jobError: "The calculation stopped at one employee.", gross: "1.00", startedBy: 4 }));
    const state = await payrollReviewService.getState(runner, input);
    expect(state.jobError).toBe("The calculation stopped at one employee.");
    expect(state).not.toHaveProperty("startedBy");
    expect(amountKeys(state)).toEqual([]);
    periodRepo.findPeriod.mockResolvedValue(period({ jobError: null }));
    expect((await payrollReviewService.getState(runner, input)).jobError).toBeNull();
  });

  it("is forbidden without HR.PAYROLL.ACCESS, and asks for a department", async () => {
    await expect(payrollReviewService.getState(makeActor({ permissions: [] }), input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(payrollReviewService.getState(runner, { organizationId: ORG, month: MONTH })).rejects.toMatchObject({ name: "ZodError" });
  });
});

describe("payrollReviewService.listLines", () => {
  const input = { departmentId: DEPT, month: MONTH, page: 1, pageSize: 50 };

  it("answers { restricted: true } and reads no payroll data without the sensitive switch", async () => {
    await expect(payrollReviewService.listLines(noSwitch, input)).resolves.toEqual({ restricted: true });
    expect(periodRepo.findPeriod).not.toHaveBeenCalled();
    expect(runRepo.listLinesPage).not.toHaveBeenCalled();
    expect(runRepo.summary).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("answers { restricted: true } and reads no payroll data without PAYROLL.VIEW (or with it only for another department)", async () => {
    await expect(payrollReviewService.listLines(noView, input)).resolves.toEqual({ restricted: true });
    const elsewhere = makeActor({ permissions: ["HR.PAYROLL.ACCESS"], sensitiveAccess: true, scoped: { "PAYROLL.VIEW": { organizationIds: [99] } } });
    await expect(payrollReviewService.listLines(elsewhere, input)).resolves.toEqual({ restricted: true });
    const housekeepingOnly = makeActor({ permissions: ["HR.PAYROLL.ACCESS"], sensitiveAccess: true, scoped: { "PAYROLL.VIEW": { departmentIds: [OTHER_DEPT] } } });
    await expect(payrollReviewService.listLines(housekeepingOnly, input)).resolves.toEqual({ restricted: true });
    expect(periodRepo.findPeriod).not.toHaveBeenCalled();
    expect(runRepo.listLinesPage).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("returns the department's page by Emp No with amounts as strings and writes exactly one SENSITIVE_READ row without any amount", async () => {
    const result = await payrollReviewService.listLines(viewer, input);
    expect(result).toMatchObject({ restricted: false, periodId: 9, total: 1, summary: { net: "26500.00" } });
    expect(result.rows[0]).toMatchObject({ employeeNo: "1001", fullName: "Asha Nair", gross: "28000.00", deductions: "1500.00", net: "26500.00", status: "OK" });
    expect(result.rows[0]).not.toHaveProperty("employmentId");
    expect(periodRepo.findPeriod).toHaveBeenCalledWith(DEPT, MONTH, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "SENSITIVE_READ", entityId: 9 });
    expect(auditService.record.mock.calls[0][1]).toBe(TX);
    expect(runRepo.listLinesPage).toHaveBeenCalledWith(9, { page: 1, pageSize: 50 }, TX);
    const audited = JSON.stringify(auditService.record.mock.calls);
    expect(audited).toMatch(/salary/);
    expect(audited).not.toMatch(/28000|1500|26500|gross|deductions|amount|total/i);
  });

  it("clamps a page size above 100 to 100", async () => {
    await payrollReviewService.listLines(viewer, { ...input, pageSize: 500 });
    expect(runRepo.listLinesPage).toHaveBeenCalledWith(9, { page: 1, pageSize: 100 }, TX);
  });

  it("refuses a department outside the HR.PAYROLL.ACCESS scope and one of another campus", async () => {
    const scoped = makeActor({ permissions: ["PAYROLL.VIEW"], sensitiveAccess: true, scoped: { "HR.PAYROLL.ACCESS": { organizationIds: [99] } } });
    await expect(payrollReviewService.listLines(scoped, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const housekeepingOnly = makeActor({ permissions: ["PAYROLL.VIEW"], sensitiveAccess: true, scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [OTHER_DEPT] } } });
    await expect(payrollReviewService.listLines(housekeepingOnly, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    periodRepo.findDepartment.mockResolvedValue({ id: DEPT, organizationId: ORG, campusId: 2, name: "Nursing" });
    await expect(payrollReviewService.listLines(viewer, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(runRepo.listLinesPage).not.toHaveBeenCalled();
  });

  it("writes no audit row when the department has no run for the month", async () => {
    periodRepo.findPeriod.mockResolvedValue(null);
    await expect(payrollReviewService.listLines(viewer, input)).resolves.toMatchObject({ restricted: false, periodId: null, rows: [] });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("lists the lines of a child department's run for an actor scoped to its parent, and offers Exclude with PAYROLL.RUN on the parent", async () => {
    periodRepo.findDepartment.mockResolvedValue({ id: CHILD_DEPT, organizationId: ORG, campusId: 1, name: "ICU" });
    periodRepo.findPeriod.mockResolvedValue(period({ departmentId: CHILD_DEPT }));
    const nursingRunner = makeActor({
      permissions: [],
      sensitiveAccess: true,
      scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [DEPT] }, "PAYROLL.VIEW": { departmentIds: [DEPT] }, "PAYROLL.RUN": { departmentIds: [DEPT] } },
    });
    const result = await payrollReviewService.listLines(nursingRunner, { departmentId: CHILD_DEPT, month: MONTH, page: 1, pageSize: 50 });
    expect(result).toMatchObject({ restricted: false, periodId: 9, total: 1, canExclude: true });
    expect(periodRepo.findPeriod).toHaveBeenCalledWith(CHILD_DEPT, MONTH, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "SENSITIVE_READ", entityId: 9 });
  });

  it("answers { restricted: true } for a child department when PAYROLL.VIEW is held only for a sibling department", async () => {
    periodRepo.findDepartment.mockResolvedValue({ id: CHILD_DEPT, organizationId: ORG, campusId: 1, name: "ICU" });
    const actor = makeActor({ permissions: [], sensitiveAccess: true, scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [DEPT] }, "PAYROLL.VIEW": { departmentIds: [OTHER_DEPT] } } });
    await expect(payrollReviewService.listLines(actor, { departmentId: CHILD_DEPT, month: MONTH, page: 1, pageSize: 50 })).resolves.toEqual({ restricted: true });
    expect(runRepo.listLinesPage).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("offers Exclude only to an actor who may run this department", async () => {
    const both = makeActor({ permissions: ["HR.PAYROLL.ACCESS", "PAYROLL.VIEW"], sensitiveAccess: true, scoped: { "PAYROLL.RUN": { departmentIds: [DEPT] } } });
    expect((await payrollReviewService.listLines(both, input)).canExclude).toBe(true);
    const wrongDepartment = makeActor({ permissions: ["HR.PAYROLL.ACCESS", "PAYROLL.VIEW"], sensitiveAccess: true, scoped: { "PAYROLL.RUN": { departmentIds: [OTHER_DEPT] } } });
    expect((await payrollReviewService.listLines(wrongDepartment, input)).canExclude).toBe(false);
    expect((await payrollReviewService.listLines(viewer, input)).canExclude).toBe(false);
  });
});

// The refusal of a Nursing-scoped actor for Housekeeping (Task 10). Starting and cancelling are in payroll-period-service.test.js: their refusal is audited
// PERMISSION_DENIED. Opening and listing a run were never audited when refused (authorizeAccess), and the exclusion refusal always was.
describe("a Nursing-scoped actor against Housekeeping's run", () => {
  it("cannot open or list Housekeeping's run, and cannot exclude or include on it (the exclusion refusal is audited PERMISSION_DENIED)", async () => {
    periodRepo.findDepartment.mockResolvedValue({ id: OTHER_DEPT, organizationId: ORG, campusId: 1, name: "Housekeeping" });
    periodRepo.findPeriodByIdForUpdate.mockResolvedValue(period({ departmentId: OTHER_DEPT }));
    const nursingScoped = makeActor({
      permissions: [],
      sensitiveAccess: true,
      scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [DEPT] }, "PAYROLL.VIEW": { departmentIds: [DEPT] }, "PAYROLL.RUN": { departmentIds: [DEPT] } },
    });
    await expect(payrollReviewService.getState(nursingScoped, { departmentId: OTHER_DEPT, month: MONTH })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(payrollReviewService.listLines(nursingScoped, { departmentId: OTHER_DEPT, month: MONTH, page: 1, pageSize: 50 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(periodRepo.findPeriod).not.toHaveBeenCalled();
    expect(periodRepo.listPeriodsOfDepartment).not.toHaveBeenCalled();
    expect(runRepo.listLinesPage).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();

    await expect(payrollReviewService.exclude(nursingScoped, { lineId: 77, reason: "On unpaid study leave" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    runRepo.findLine.mockResolvedValue(runLine({ status: "EXCLUDED", excludeReason: "x" }));
    await expect(payrollReviewService.include(nursingScoped, { lineId: 77 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledTimes(2);
    for (const [event] of auditService.recordSafe.mock.calls) expect(event).toMatchObject({ eventType: "PERMISSION_DENIED", entityType: "payroll_periods", entityId: 9 });
    expect(runRepo.setExcluded).not.toHaveBeenCalled();
    expect(periodRepo.insertEvent).not.toHaveBeenCalled();
  });
});

describe("payrollReviewService.exclude / include", () => {
  it("excludes a line: sets it EXCLUDED, writes the EXCLUDED event naming the department and one audit row without any amount, in one transaction", async () => {
    await expect(payrollReviewService.exclude(runner, { lineId: 77, reason: "On unpaid study leave" })).resolves.toEqual({ lineId: 77, periodId: 9 });
    expect(runRepo.setExcluded).toHaveBeenCalledWith(77, "On unpaid study leave", TX);
    // The line is read twice: once plainly (to find its period) and, under the period lock, with a LOCKING read, so two concurrent exclusions cannot both pass the
    // "already excluded" check on a stale read view.
    expect(runRepo.findLine).toHaveBeenCalledTimes(2);
    expect(runRepo.findLine).toHaveBeenNthCalledWith(1, 77, TX);
    expect(runRepo.findLine).toHaveBeenNthCalledWith(2, 77, TX, { forUpdate: true });
    expect(periodRepo.insertEvent).toHaveBeenCalledWith(expect.objectContaining({ periodId: 9, event: "EXCLUDED", actorId: runner.id, reason: "On unpaid study leave", month: MONTH, organizationId: ORG, departmentId: DEPT }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record.mock.calls[0][1]).toBe(TX);
    expect(auditService.record.mock.calls[0][0].newValues).toMatchObject({ periodId: 9, organizationId: ORG, departmentId: DEPT, month: MONTH, action: "payroll.line.excluded" });
    expect(JSON.stringify(auditService.record.mock.calls)).not.toMatch(/amount|gross|deductions|total|"net"/i);
  });

  it("includes an excluded line again with an INCLUDED event", async () => {
    runRepo.findLine.mockResolvedValue(runLine({ status: "EXCLUDED", excludeReason: "x" }));
    await payrollReviewService.include(runner, { lineId: 77 });
    expect(runRepo.setExcluded).toHaveBeenCalledWith(77, null, TX);
    expect(periodRepo.insertEvent).toHaveBeenCalledWith(expect.objectContaining({ event: "INCLUDED", reason: null, departmentId: DEPT }), TX);
  });

  it("works for an actor whose rights are scoped to the period's department", async () => {
    const nursingRunner = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [DEPT] }, "PAYROLL.RUN": { departmentIds: [DEPT] } } });
    await expect(payrollReviewService.exclude(nursingRunner, { lineId: 77, reason: "On unpaid study leave" })).resolves.toEqual({ lineId: 77, periodId: 9 });
  });

  it("excludes and includes a line of a child department's run for an actor scoped to the parent, the tree being read on the transaction's connection", async () => {
    periodRepo.findPeriodByIdForUpdate.mockResolvedValue(period({ departmentId: CHILD_DEPT }));
    const nursingRunner = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [DEPT] }, "PAYROLL.RUN": { departmentIds: [DEPT] } } });
    await expect(payrollReviewService.exclude(nursingRunner, { lineId: 77, reason: "On unpaid study leave" })).resolves.toEqual({ lineId: 77, periodId: 9 });
    expect(runRepo.setExcluded).toHaveBeenCalledWith(77, "On unpaid study leave", TX);
    expect(periodRepo.insertEvent).toHaveBeenLastCalledWith(expect.objectContaining({ event: "EXCLUDED", departmentId: CHILD_DEPT }), TX);
    expect(deptRepo.listScopedDepartments).toHaveBeenCalledWith(1, { all: false, organizationIds: [], departmentIds: [DEPT], self: false }, TX);
    expect(auditService.recordSafe).not.toHaveBeenCalled();

    runRepo.findLine.mockResolvedValue(runLine({ status: "EXCLUDED", excludeReason: "x" }));
    await expect(payrollReviewService.include(nursingRunner, { lineId: 77 })).resolves.toEqual({ lineId: 77, periodId: 9 });
    expect(runRepo.setExcluded).toHaveBeenLastCalledWith(77, null, TX);
    expect(periodRepo.insertEvent).toHaveBeenLastCalledWith(expect.objectContaining({ event: "INCLUDED", departmentId: CHILD_DEPT }), TX);
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("a scope on the child ICU does not reach the line of its parent Nursing's run (audited refusal)", async () => {
    const icuRunner = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [CHILD_DEPT] }, "PAYROLL.RUN": { departmentIds: [CHILD_DEPT] } } });
    await expect(payrollReviewService.exclude(icuRunner, { lineId: 77, reason: "On unpaid study leave" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", entityType: "payroll_periods", entityId: 9 }));
    expect(runRepo.setExcluded).not.toHaveBeenCalled();
    expect(periodRepo.insertEvent).not.toHaveBeenCalled();
  });

  it("refuses a FINALISED period", async () => {
    periodRepo.findPeriodByIdForUpdate.mockResolvedValue(period({ status: "FINALISED" }));
    await expect(payrollReviewService.exclude(runner, { lineId: 77, reason: "On unpaid study leave" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(runRepo.setExcluded).not.toHaveBeenCalled();
    expect(periodRepo.insertEvent).not.toHaveBeenCalled();
  });

  it("refuses when the period is gone (cancelled)", async () => {
    periodRepo.findPeriodByIdForUpdate.mockResolvedValue(null);
    await expect(payrollReviewService.exclude(runner, { lineId: 77, reason: "On unpaid study leave" })).rejects.toMatchObject({ code: "CONFLICT", message: "There is no payroll run for this department and month." });
    expect(runRepo.setExcluded).not.toHaveBeenCalled();
  });

  it("refuses an absent line", async () => {
    runRepo.findLine.mockResolvedValue(null);
    await expect(payrollReviewService.exclude(runner, { lineId: 77, reason: "On unpaid study leave" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(runRepo.setExcluded).not.toHaveBeenCalled();
  });

  it("refuses excluding twice and including a line that is not excluded", async () => {
    runRepo.findLine.mockResolvedValue(runLine({ status: "EXCLUDED" }));
    await expect(payrollReviewService.exclude(runner, { lineId: 77, reason: "On unpaid study leave" })).rejects.toMatchObject({ code: "CONFLICT" });
    runRepo.findLine.mockResolvedValue(runLine({ status: "OK" }));
    await expect(payrollReviewService.include(runner, { lineId: 77 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(runRepo.setExcluded).not.toHaveBeenCalled();
  });

  it("needs PAYROLL.RUN in the period's department scope (audited refusal) and a 3-200 character reason", async () => {
    await expect(payrollReviewService.exclude(viewer, { lineId: 77, reason: "On unpaid study leave" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    vi.clearAllMocks();
    periodRepo.findPeriodByIdForUpdate.mockResolvedValue(period());
    runRepo.findLine.mockResolvedValue(runLine());
    const scoped = makeActor({ permissions: ["HR.PAYROLL.ACCESS"], scoped: { "PAYROLL.RUN": { organizationIds: [99] } } });
    await expect(payrollReviewService.exclude(scoped, { lineId: 77, reason: "On unpaid study leave" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledTimes(1);
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", entityType: "payroll_periods", entityId: 9 }));
    await expect(payrollReviewService.exclude(runner, { lineId: 77, reason: "x" })).rejects.toMatchObject({ name: "ZodError" });
    expect(runRepo.setExcluded).not.toHaveBeenCalled();
  });

  it("a Housekeeping-scoped runner cannot change a line of Nursing's run (audited refusal)", async () => {
    const housekeepingRunner = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [OTHER_DEPT] }, "PAYROLL.RUN": { departmentIds: [OTHER_DEPT] } } });
    await expect(payrollReviewService.exclude(housekeepingRunner, { lineId: 77, reason: "On unpaid study leave" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", entityId: 9 }));
    expect(runRepo.setExcluded).not.toHaveBeenCalled();
    expect(periodRepo.insertEvent).not.toHaveBeenCalled();
  });

  it("needs HR.PAYROLL.ACCESS as well, within the period's department scope", async () => {
    const noAccess = makeActor({ permissions: ["PAYROLL.RUN"] });
    await expect(payrollReviewService.exclude(noAccess, { lineId: 77, reason: "On unpaid study leave" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const accessElsewhere = makeActor({ permissions: ["PAYROLL.RUN"], scoped: { "HR.PAYROLL.ACCESS": { organizationIds: [99] } } });
    await expect(payrollReviewService.include(accessElsewhere, { lineId: 77 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(runRepo.setExcluded).not.toHaveBeenCalled();
    expect(periodRepo.insertEvent).not.toHaveBeenCalled();
  });
});

// Task 12: the department list of an organization for a month (design-hr-payroll-by-department 4.8). The grouped reads (payrollDepartmentListRepository)
// answer Maps keyed by department id (or period id for the totals); "the query count does not grow" runs the real repository on a stand-in connection.
describe("payrollReviewService.listDepartments", () => {
  const NURSING = DEPT;
  const HOUSEKEEPING = OTHER_DEPT;
  const ICU = CHILD_DEPT;
  const PHARMACY = 33;
  const RECORDS = 34;
  const STORES = 35;
  // Sorted by name, as listScopedDepartments returns them; ICU sits under Nursing.
  const LIST = [dept(HOUSEKEEPING, "Housekeeping"), dept(ICU, "ICU", NURSING), dept(NURSING, "Nursing"), dept(PHARMACY, "Pharmacy"), dept(RECORDS, "Records"), dept(STORES, "Stores")];
  const ALL_IDS = [HOUSEKEEPING, NURSING, ICU, PHARMACY, RECORDS, STORES]; // depth-first
  const listPeriod = (patch = {}) => ({ id: 0, status: "LOCKED", jobState: "DONE", employeesTotal: 0, employeesDone: 0, cancelRequested: false, ...patch });
  const reader = makeActor({ permissions: ["HR.PAYROLL.ACCESS"] });
  const input = { organizationId: ORG, month: MONTH };
  const BOUNDS = expect.objectContaining({ first: "2026-03-01", last: "2026-03-31" });
  const ids = (result) => result.rows.map((row) => row.departmentId);
  const rowOf = (result, departmentId) => result.rows.find((row) => row.departmentId === departmentId);

  // Housekeeping READY (a calculated run), ICU BLOCKED by one pending leave, Nursing OPEN and paying nobody, Pharmacy RUNNING, Records FINALISED, Stores OPEN and clean.
  beforeEach(() => {
    periodRepo.findOrganization.mockResolvedValue({ id: ORG, campusId: 1 });
    deptRepo.listScopedDepartments.mockResolvedValue(LIST);
    listRepo.listPeriodsOfMonth.mockResolvedValue(
      new Map([
        [HOUSEKEEPING, listPeriod({ id: 91, employeesTotal: 4, employeesDone: 4 })],
        [PHARMACY, listPeriod({ id: 92, jobState: "RUNNING", employeesTotal: 5, employeesDone: 2 })],
        [RECORDS, listPeriod({ id: 93, status: "FINALISED", employeesTotal: 2, employeesDone: 2 })],
      ]),
    );
    listRepo.countPayingEmployees.mockResolvedValue(new Map([[HOUSEKEEPING, 4], [ICU, 1], [PHARMACY, 5], [RECORDS, 2], [STORES, 3]]));
    listRepo.countPersonBlockers.mockResolvedValue(new Map([[ICU, { regularizations: 0, oneHour: 0, leave: 1, roster: 0 }]]));
    listRepo.countOtherLockedMonths.mockResolvedValue(new Map());
    listRepo.netTotalsOfPeriods.mockResolvedValue(new Map([[91, "26500.00"], [93, "41000.50"]]));
  });

  it("rows carry status per department for the month", async () => {
    const result = await payrollReviewService.listDepartments(reader, input);
    expect(result).toEqual({
      rows: [
        { departmentId: HOUSEKEEPING, name: "Housekeeping", depth: 0, isActive: true, employees: 4, status: "READY", blockerCount: 0, jobState: "DONE", progress: { done: 4, total: 4 } },
        { departmentId: NURSING, name: "Nursing", depth: 0, isActive: true, employees: 0, status: "OPEN", blockerCount: 0, jobState: null, progress: { done: 0, total: 0 } },
        { departmentId: ICU, name: "ICU", depth: 1, isActive: true, employees: 1, status: "BLOCKED", blockerCount: 1, jobState: null, progress: { done: 0, total: 0 } },
        { departmentId: PHARMACY, name: "Pharmacy", depth: 0, isActive: true, employees: 5, status: "RUNNING", blockerCount: 0, jobState: "RUNNING", progress: { done: 2, total: 5 } },
        { departmentId: RECORDS, name: "Records", depth: 0, isActive: true, employees: 2, status: "FINALISED", blockerCount: 0, jobState: "DONE", progress: { done: 2, total: 2 } },
        { departmentId: STORES, name: "Stores", depth: 0, isActive: true, employees: 3, status: "OPEN", blockerCount: 0, jobState: null, progress: { done: 0, total: 0 } },
      ],
      total: 6,
      page: 1,
      pageSize: 25,
    });
    // One grouped read of each kind for the page's departments (never one per department).
    expect(listRepo.listPeriodsOfMonth).toHaveBeenCalledTimes(1);
    expect(listRepo.listPeriodsOfMonth).toHaveBeenCalledWith(ALL_IDS, MONTH);
    expect(listRepo.countPayingEmployees).toHaveBeenCalledWith(ALL_IDS, BOUNDS);
    expect(listRepo.countPersonBlockers).toHaveBeenCalledWith(ALL_IDS, BOUNDS);
    expect(listRepo.countOtherLockedMonths).toHaveBeenCalledWith(ALL_IDS, MONTH);
    // No amount without the sensitive gate, and nothing read or audited for it.
    expect(amountKeys(result)).toEqual([]);
    expect(listRepo.netTotalsOfPeriods).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
    expect(deptRepo.listScopedDepartments).toHaveBeenCalledWith(1, expect.objectContaining({ all: true }));

    // A Locked month whose job failed, or is queued with a cancel requested, is RUNNING; jobState tells them apart.
    listRepo.listPeriodsOfMonth.mockResolvedValue(
      new Map([
        [PHARMACY, listPeriod({ id: 92, jobState: "FAILED" })],
        [HOUSEKEEPING, listPeriod({ id: 91, jobState: "QUEUED", cancelRequested: true })],
      ]),
    );
    const again = await payrollReviewService.listDepartments(reader, input);
    expect(rowOf(again, PHARMACY)).toMatchObject({ status: "RUNNING", jobState: "FAILED" });
    expect(rowOf(again, HOUSEKEEPING)).toMatchObject({ status: "RUNNING", jobState: "QUEUED" });
    expect(rowOf(again, RECORDS)).toMatchObject({ status: "OPEN", jobState: null }); // no period row any more: Open (it pays 2 and nothing blocks)
  });

  it("a department with a pending leave of one of its paying people is BLOCKED with the count", async () => {
    const result = await payrollReviewService.listDepartments(reader, input);
    // ICU pays the person (employees 1) and carries the leave; Nursing pays nobody and is Open.
    expect(rowOf(result, ICU)).toMatchObject({ status: "BLOCKED", blockerCount: 1, employees: 1 });
    expect(rowOf(result, NURSING)).toMatchObject({ status: "OPEN", blockerCount: 0, employees: 0 });

    // Every pre-check blocker adds to the count, another Locked month too. A department that pays nobody stays Open, and a Locked month has no blocker count.
    listRepo.countPersonBlockers.mockResolvedValue(
      new Map([
        [ICU, { regularizations: 2, oneHour: 1, leave: 1, roster: 3 }],
        [HOUSEKEEPING, { regularizations: 0, oneHour: 0, leave: 4, roster: 0 }],
      ]),
    );
    listRepo.countOtherLockedMonths.mockResolvedValue(new Map([[ICU, 1], [NURSING, 1]]));
    const counted = await payrollReviewService.listDepartments(reader, input);
    expect(rowOf(counted, ICU)).toMatchObject({ status: "BLOCKED", blockerCount: 8 });
    expect(rowOf(counted, NURSING)).toMatchObject({ status: "OPEN", blockerCount: 0, employees: 0 });
    expect(rowOf(counted, HOUSEKEEPING)).toMatchObject({ status: "READY", blockerCount: 0 });

    // Once the leave is decided ICU is Open again.
    listRepo.countPersonBlockers.mockResolvedValue(new Map());
    listRepo.countOtherLockedMonths.mockResolvedValue(new Map());
    expect(rowOf(await payrollReviewService.listDepartments(reader, input), ICU)).toMatchObject({ status: "OPEN", blockerCount: 0, employees: 1 });
  });

  it("q and status narrow the list and the pager counts the filtered total", async () => {
    // A part of the name, any case, trimmed. Without a status filter only the page's departments are read.
    const icu = await payrollReviewService.listDepartments(reader, { ...input, q: "  icu " });
    expect(ids(icu)).toEqual([ICU]);
    expect(icu.total).toBe(1);
    expect(listRepo.countPersonBlockers).toHaveBeenLastCalledWith([ICU], BOUNDS);

    // A status filter: total is the filtered total, the pager walks it.
    const open = (extra) => payrollReviewService.listDepartments(reader, { ...input, status: "OPEN", pageSize: 1, ...extra });
    const first = await open({ page: 1 });
    expect(first).toMatchObject({ total: 2, page: 1, pageSize: 1 });
    expect(ids(first)).toEqual([NURSING]);
    expect(ids(await open({ page: 2 }))).toEqual([STORES]);
    const past = await open({ page: 3 });
    expect(past.rows).toEqual([]);
    expect(past.total).toBe(2);
    // With a status filter every narrowed department gets a status (in the same grouped reads), then the list is filtered and sliced.
    expect(listRepo.countPersonBlockers).toHaveBeenLastCalledWith(ALL_IDS, BOUNDS);

    // Both together: "s" matches Housekeeping, Nursing, Records and Stores; OPEN keeps Nursing and Stores.
    const both = await payrollReviewService.listDepartments(reader, { ...input, q: "S", status: "OPEN" });
    expect(ids(both)).toEqual([NURSING, STORES]);
    expect(both.total).toBe(2);
    expect(listRepo.countPersonBlockers).toHaveBeenLastCalledWith([HOUSEKEEPING, NURSING, RECORDS, STORES], BOUNDS);
    for (const [status, expected] of [["BLOCKED", [ICU]], ["RUNNING", [PHARMACY]], ["READY", [HOUSEKEEPING]], ["FINALISED", [RECORDS]]]) {
      const result = await payrollReviewService.listDepartments(reader, { ...input, status });
      expect(ids(result)).toEqual(expected);
      expect(result.total).toBe(expected.length);
    }

    // Without a filter the pager walks every department; an empty status is no filter.
    const second = await payrollReviewService.listDepartments(reader, { ...input, page: 2, pageSize: 2, status: "" });
    expect(second).toMatchObject({ total: 6, page: 2, pageSize: 2 });
    expect(ids(second)).toEqual([ICU, PHARMACY]);
    expect(listRepo.listPeriodsOfMonth).toHaveBeenLastCalledWith([ICU, PHARMACY], MONTH);

    // The search is literal: LIKE wildcards match no name, and nothing is read for an empty page.
    const reads = listRepo.listPeriodsOfMonth.mock.calls.length;
    for (const q of ["%", "_", "N%G"]) await expect(payrollReviewService.listDepartments(reader, { ...input, q })).resolves.toEqual({ rows: [], total: 0, page: 1, pageSize: 25 });
    expect(listRepo.listPeriodsOfMonth.mock.calls.length).toBe(reads);

    // An unknown status is refused.
    await expect(payrollReviewService.listDepartments(reader, { ...input, status: "LOCKED" })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("out-of-scope departments are absent", async () => {
    // A Nursing scope: Nursing and its child ICU (department-tree.js), never Housekeeping.
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartments);
    const nursingOnly = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [NURSING] } } });
    const result = await payrollReviewService.listDepartments(nursingOnly, input);
    expect(result.rows.map((row) => [row.departmentId, row.depth])).toEqual([[NURSING, 0], [ICU, 1]]);
    expect(result.total).toBe(2);
    for (const read of [listRepo.listPeriodsOfMonth, listRepo.countPayingEmployees, listRepo.countPersonBlockers, listRepo.countOtherLockedMonths]) {
      expect(read.mock.calls.at(-1)[0]).toEqual([NURSING, ICU]);
    }
    // Even a read that hands back the whole campus is cut by the rule every check uses; a status filter cannot reach Housekeeping either (it is READY).
    deptRepo.listScopedDepartments.mockResolvedValue(TREE);
    expect(ids(await payrollReviewService.listDepartments(nursingOnly, input))).toEqual([NURSING, ICU]);
    await expect(payrollReviewService.listDepartments(nursingOnly, { ...input, status: "READY" })).resolves.toMatchObject({ rows: [], total: 0 });
    // A department of another organization is not on this organization's list, even for a campus-wide reader.
    deptRepo.listScopedDepartments.mockResolvedValue([...TREE, dept(40, "Laboratory", null, 4)]);
    expect(ids(await payrollReviewService.listDepartments(reader, input))).not.toContain(40);

    // A scope on another organization: an empty page, not an error, and no grouped read.
    vi.clearAllMocks();
    periodRepo.findOrganization.mockResolvedValue({ id: ORG, campusId: 1 });
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartments);
    const elsewhere = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { organizationIds: [99] } } });
    await expect(payrollReviewService.listDepartments(elsewhere, input)).resolves.toEqual({ rows: [], total: 0, page: 1, pageSize: 25 });
    expect(listRepo.listPeriodsOfMonth).not.toHaveBeenCalled();
    expect(listRepo.countPersonBlockers).not.toHaveBeenCalled();

    // The organization must be in the actor's campus; without HR.PAYROLL.ACCESS nothing is read.
    vi.clearAllMocks();
    periodRepo.findOrganization.mockResolvedValue({ id: ORG, campusId: 2 });
    await expect(payrollReviewService.listDepartments(reader, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    periodRepo.findOrganization.mockResolvedValue(null);
    await expect(payrollReviewService.listDepartments(reader, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(deptRepo.listScopedDepartments).not.toHaveBeenCalled();
    vi.clearAllMocks();
    await expect(payrollReviewService.listDepartments(makeActor({ permissions: [] }), input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(periodRepo.findOrganization).not.toHaveBeenCalled();
    expect(deptRepo.listScopedDepartments).not.toHaveBeenCalled();
  });

  // Final fix wave Ruling 14: an inactive department (a department closed at the end of the month) is listed only while it pays someone that month.
  const OLD = 46;
  const OLDER = 47;
  const inactive = (id, name) => ({ ...dept(id, name), isActive: false });
  const WITH_CLOSED = [dept(HOUSEKEEPING, "Housekeeping"), dept(ICU, "ICU", NURSING), dept(NURSING, "Nursing"), inactive(OLD, "Old ward"), inactive(OLDER, "Older ward"), dept(PHARMACY, "Pharmacy"), dept(RECORDS, "Records"), dept(STORES, "Stores")];
  // countPayingEmployees answers only for the ids it is asked about, as the grouped read does.
  const payingCounts = (counts) => listRepo.countPayingEmployees.mockImplementation(async (asked) => new Map(asked.filter((id) => (counts[id] ?? 0) > 0).map((id) => [id, counts[id]])));
  const COUNTS = { [HOUSEKEEPING]: 4, [ICU]: 1, [PHARMACY]: 5, [RECORDS]: 2, [STORES]: 3 };

  it("an inactive department that pays people is listed and can be started", async () => {
    deptRepo.listScopedDepartments.mockResolvedValue(WITH_CLOSED);
    payingCounts({ ...COUNTS, [OLD]: 2 });
    const result = await payrollReviewService.listDepartments(reader, input);
    // Old ward pays two people in the month: listed, flagged inactive, Open and clean, so the screen offers Start for it. Older ward pays nobody: absent.
    expect(ids(result)).toEqual([HOUSEKEEPING, NURSING, ICU, OLD, PHARMACY, RECORDS, STORES]);
    expect(result.total).toBe(7);
    expect(rowOf(result, OLD)).toEqual({ departmentId: OLD, name: "Old ward", depth: 0, isActive: false, employees: 2, status: "OPEN", blockerCount: 0, jobState: null, progress: { done: 0, total: 0 } });
    expect(rowOf(result, HOUSEKEEPING).isActive).toBe(true);
    // ONE grouped count decides for all the inactive candidates at once, then the page is described as usual.
    expect(listRepo.countPayingEmployees).toHaveBeenNthCalledWith(1, [OLD, OLDER], BOUNDS);
    expect(listRepo.countPayingEmployees).toHaveBeenCalledTimes(2);
    expect(listRepo.listPeriodsOfMonth).toHaveBeenCalledWith([HOUSEKEEPING, NURSING, ICU, OLD, PHARMACY, RECORDS, STORES], MONTH);
  });

  it("an inactive department with nobody to pay is not listed and not a Start all target", async () => {
    // (The Start all half is in payroll-period-service.test.js under the same name.)
    deptRepo.listScopedDepartments.mockResolvedValue(WITH_CLOSED);
    payingCounts(COUNTS);
    const result = await payrollReviewService.listDepartments(reader, input);
    expect(ids(result)).toEqual(ALL_IDS);
    expect(result.total).toBe(6);
    expect(listRepo.countPayingEmployees).toHaveBeenNthCalledWith(1, [OLD, OLDER], BOUNDS);
    for (const read of [listRepo.listPeriodsOfMonth, listRepo.countPersonBlockers, listRepo.countOtherLockedMonths]) expect(read.mock.calls.at(-1)[0]).toEqual(ALL_IDS);
    // With a status filter and a page the total and paging count the same list: the idle inactive departments are dropped before both.
    const open = await payrollReviewService.listDepartments(reader, { ...input, status: "OPEN", pageSize: 1 });
    expect(open).toMatchObject({ total: 2, pageSize: 1 });
    expect(ids(open)).toEqual([NURSING]);
    const second = await payrollReviewService.listDepartments(reader, { ...input, page: 2, pageSize: 3 });
    expect(second.total).toBe(6);
    expect(ids(second)).toEqual([PHARMACY, RECORDS, STORES]);
    // A search that matches only the idle inactive departments is an empty page; no inactive candidate left = no extra count.
    expect(await payrollReviewService.listDepartments(reader, { ...input, q: "ward" })).toEqual({ rows: [], total: 0, page: 1, pageSize: 25 });
    listRepo.countPayingEmployees.mockClear();
    await payrollReviewService.listDepartments(reader, { ...input, q: "stores" });
    expect(listRepo.countPayingEmployees).toHaveBeenCalledTimes(1);
    expect(listRepo.countPayingEmployees).toHaveBeenCalledWith([STORES], BOUNDS);
  });

  it("net is absent without PAYROLL.VIEW", async () => {
    // Without the right, without the switch, or with the right for another department only: no row has `net`, no total is read, nothing is audited.
    const nursingView = makeActor({ permissions: ["HR.PAYROLL.ACCESS"], sensitiveAccess: true, scoped: { "PAYROLL.VIEW": { departmentIds: [NURSING] } } });
    for (const actor of [noView, noSwitch, nursingView]) {
      const result = await payrollReviewService.listDepartments(actor, input);
      expect(result.rows).toHaveLength(6);
      for (const row of result.rows) expect(row).not.toHaveProperty("net");
      expect(amountKeys(result)).toEqual([]);
    }
    expect(listRepo.netTotalsOfPeriods).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();

    // With PAYROLL.VIEW and the switch: `net` on the calculated runs only (READY, FINALISED), as DECIMAL strings; one SENSITIVE_READ row in the same
    // transaction, with ids and the month and no amount.
    const result = await payrollReviewService.listDepartments(viewer, input);
    expect(rowOf(result, HOUSEKEEPING).net).toBe("26500.00");
    expect(rowOf(result, RECORDS).net).toBe("41000.50");
    for (const departmentId of [NURSING, ICU, PHARMACY, STORES]) expect(rowOf(result, departmentId)).not.toHaveProperty("net");
    expect(listRepo.netTotalsOfPeriods).toHaveBeenCalledTimes(1);
    expect(listRepo.netTotalsOfPeriods).toHaveBeenCalledWith([91, 93], TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "SENSITIVE_READ", entityType: "payroll_periods", newValues: { organizationId: ORG, month: MONTH, periodIds: [91, 93] } });
    expect(auditService.record.mock.calls[0][1]).toBe(TX);
    const audited = JSON.stringify(auditService.record.mock.calls);
    expect(audited).toMatch(/salary/);
    expect(audited).not.toMatch(/26500|41000|"net"|gross|deductions|amount|total/i);

    // A calculated run with no line yet totals "0.00"; PAYROLL.VIEW scoped to the parent Nursing reaches ICU's run, not Housekeeping's.
    listRepo.listPeriodsOfMonth.mockResolvedValue(new Map([[ICU, listPeriod({ id: 94 })], [HOUSEKEEPING, listPeriod({ id: 91 })]]));
    listRepo.netTotalsOfPeriods.mockResolvedValue(new Map());
    const scoped = await payrollReviewService.listDepartments(nursingView, input);
    expect(rowOf(scoped, ICU).net).toBe("0.00");
    expect(rowOf(scoped, HOUSEKEEPING)).not.toHaveProperty("net");
    expect(listRepo.netTotalsOfPeriods).toHaveBeenLastCalledWith([94], TX);
  });

  it("the query count does not grow with the number of departments", async () => {
    // The real grouped reads on a stand-in connection: every execute is one statement. Each department has a calculated run (READY), so the gated
    // total read runs too.
    for (const name of Object.keys(actualListRepo)) listRepo[name].mockImplementation(actualListRepo[name]);
    withTransaction.mockImplementation(async (callback) => callback(db));
    db.execute.mockImplementation(async (sql, params = []) => {
      if (/FROM payroll_periods WHERE period_month = \?/.test(sql)) {
        return [params.slice(1).map((id) => ({ id: id + 1000, department_id: id, status: "LOCKED", job_state: "DONE", employees_total: 1, employees_done: 1, cancel_requested: 0 }))];
      }
      return [[]];
    });
    const departments = (n) => Array.from({ length: n }, (_, i) => dept(100 + i, `Department ${String(i).padStart(3, "0")}`));
    async function statementsFor(n, extra = {}) {
      deptRepo.listScopedDepartments.mockResolvedValue(departments(n));
      db.execute.mockClear();
      const result = await payrollReviewService.listDepartments(viewer, { ...input, pageSize: 50, ...extra });
      // Every statement has exactly as many values as placeholders.
      for (const [sql, params] of db.execute.mock.calls) expect((sql.match(/\?/g) ?? []).length).toBe(params.length);
      return { count: db.execute.mock.calls.length, result };
    }
    try {
      const five = await statementsFor(5);
      const fifty = await statementsFor(50);
      expect(five.result.rows).toHaveLength(5);
      expect(fifty.result.rows).toHaveLength(50);
      expect(fifty.result.rows.every((row) => row.status === "READY" && row.net === "0.00")).toBe(true);
      // The month's periods, the paying people, the person blockers, the other locked months, the run totals: five statements, for 5 as for 50.
      expect(five.count).toBe(5);
      expect(fifty.count).toBe(five.count);
      // With a status filter every department of the organization is described, still in the same five statements (here 200, one page shown).
      const filteredFive = await statementsFor(5, { status: "READY" });
      const filteredMany = await statementsFor(200, { status: "READY" });
      expect(filteredFive.count).toBe(5);
      expect(filteredMany.count).toBe(5);
      expect(filteredMany.result).toMatchObject({ total: 200, pageSize: 50 });
      expect(filteredMany.result.rows).toHaveLength(50);
    } finally {
      withTransaction.mockImplementation(fakeWithTransaction);
      db.execute.mockImplementation(async () => [[]]);
    }
  });

  it("the page size is clamped to 50", async () => {
    deptRepo.listScopedDepartments.mockResolvedValue(Array.from({ length: 60 }, (_, i) => dept(100 + i, `Ward ${String(i).padStart(2, "0")}`)));
    const big = await payrollReviewService.listDepartments(reader, { ...input, pageSize: 500 });
    expect(big).toMatchObject({ total: 60, page: 1, pageSize: 50 });
    expect(big.rows).toHaveLength(50);
    expect(listRepo.listPeriodsOfMonth.mock.calls.at(-1)[0]).toHaveLength(50);
    const rest = await payrollReviewService.listDepartments(reader, { ...input, page: 2, pageSize: 500 });
    expect(ids(rest)).toEqual(Array.from({ length: 10 }, (_, i) => 150 + i));
    // The default page size is 25; a page size or page below 1 and a bad month are refused.
    const standard = await payrollReviewService.listDepartments(reader, input);
    expect(standard).toMatchObject({ total: 60, page: 1, pageSize: 25 });
    expect(standard.rows).toHaveLength(25);
    await expect(payrollReviewService.listDepartments(reader, { ...input, pageSize: 0 })).rejects.toMatchObject({ name: "ZodError" });
    await expect(payrollReviewService.listDepartments(reader, { ...input, page: 0 })).rejects.toMatchObject({ name: "ZodError" });
    await expect(payrollReviewService.listDepartments(reader, { ...input, month: "2026-13" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
