import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { LOCKED_TEXT, lockConn, periodReads } from "./lock-conn.js";

// Task 5, employment changes that feed pay (design 4.4): a joining (engage), a renewal / conversion (the category changes), a leaving date, an
// organization or department transfer and a moved joining date. A change that stays in force is checked from its date to today. The HR daily worker is a system
// job: a locked month DEFERS its renewal / trainee closure (counted, retried by a later run), never fails it. Real guard, fake connection.
// By department (design-hr-payroll-by-department 4.6): a hire and a moved joining date are checked in the TARGET department only (never "any department of
// the organization"); a department change is checked for the department that pays the person now and for the one they join.

let conn = lockConn();
vi.mock("@/lib/db/mysql", () => ({ db: { execute: vi.fn() } }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(async (fn) => fn(conn)) }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextNumber: vi.fn(async () => 100) } }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/employment-category/repositories/employmentCategoryRepository", () => ({ getRow: vi.fn() }));
vi.mock("@/features/employment-category/services/employmentCategoryService", () => ({ employmentCategoryService: { listActiveByStages: vi.fn() } }));
vi.mock("@/features/hr-master/services/hrMasterService", () => ({ hrMasterService: { listActive: vi.fn() } }));
vi.mock("@/features/profile/services/profileService", () => ({ profileService: { bumpContactToken: vi.fn(), createInitial: vi.fn() } }));
vi.mock("@/features/employee/repositories/employeeRepository", () => ({
  getEmployee: vi.fn(),
  listAssignments: vi.fn(async () => []),
  updatePerson: vi.fn(),
  getPersonForUpdate: vi.fn(async () => ({ id: 7, mobile_no: null, email: null })),
  getStaffGroup: vi.fn(),
  updateEmployee: vi.fn(),
  insertAssignment: vi.fn(),
  closeOpenAssignment: vi.fn(),
  getOrganization: vi.fn(),
  getDepartment: vi.fn(),
  getDesignation: vi.fn(),
}));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({
  insertEmployment: vi.fn(async () => 70),
  lockPerson: vi.fn(),
  findLatestEmployment: vi.fn(async () => null),
  reopenEmployment: vi.fn(),
  endEmploymentRow: vi.fn(),
  getTermForUpdate: vi.fn(),
  getTerm: vi.fn(async () => null),
  closeTerm: vi.fn(async () => true),
  markTermLeft: vi.fn(async () => true),
  insertTerm: vi.fn(async () => 41),
  getOpenAssignment: vi.fn(async () => ({ organization_id: 3, department_id: 30, designation_id: 50 })),
  listPostRetirementTerms: vi.fn(async () => []),
  insertProbation: vi.fn(),
  updateTermDates: vi.fn(),
  moveAssignmentStart: vi.fn(),
  // No assignment starts on the old joining date unless a test says so: the current department is checked (the fallback).
  listAssignmentDepartmentsStartingOn: vi.fn(async () => []),
  moveProbationStart: vi.fn(),
  listExpiredTraineeTerms: vi.fn(async () => []),
  countOpenEndedTraineeTerms: vi.fn(async () => 0),
}));
vi.mock("@/features/employee/repositories/scheduledTermRepository", () => ({ cancelPendingForTerm: vi.fn(async () => 0), listDue: vi.fn(async () => []), getForUpdate: vi.fn() }));
vi.mock("@/features/employee/repositories/jobRunRepository", () => ({ claimRun: vi.fn(async () => 77), finishRun: vi.fn(), listActiveCampusIds: vi.fn(async () => [1]) }));
vi.mock("@/features/employee/repositories/probationRepository", () => ({ listAutoConfirmCandidates: vi.fn(async () => []) }));
vi.mock("@/features/employee/services/scheduledTermService", () => ({ scheduledTermService: { markDoneBySystem: vi.fn(), markFailedBySystem: vi.fn(), markCancelledBySystem: vi.fn() } }));
vi.mock("@/features/employee/services/probationService", () => ({ probationService: { autoConfirm: vi.fn() } }));

const { auditService } = await import("@/services/auditService");
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");
const categories = await import("@/features/employment-category/repositories/employmentCategoryRepository");
const employees = await import("@/features/employee/repositories/employeeRepository");
const employments = await import("@/features/employee/repositories/employmentRepository");
const scheduled = await import("@/features/employee/repositories/scheduledTermRepository");
const jobRuns = await import("@/features/employee/repositories/jobRunRepository");
const { scheduledTermService } = await import("@/features/employee/services/scheduledTermService");
const { employmentService } = await import("@/features/employee/services/employmentService");
const { employeeService } = await import("@/features/employee/services/employeeService");
const { runHrDaily } = await import("@/features/employee/services/hrDailyJob");

const actor = makeActor({ permissions: ["HR.EMPLOYEE.ACCESS", "HR.EMPLOYEE.VIEW", "HR.EMPLOYEE.EDIT"] });
const POLICY = { reengageMaxGapDays: 30, probationDays: 180, joiningBackdateMaxDays: 400, joiningFutureMaxDays: 30, autoRenewEnabled: false, probationAutoConfirmEnabled: false, autoCloseTraineeEnabled: false };
const term = (patch = {}) => ({ id: 40, campus_id: 1, person_id: 9, employment_id: 7, organization_id: 3, staff_group_id: null, employee_no: 310, status: "ACTIVE", term_start: "2025-03-01", term_end: "2026-02-28", stage: "CONTRACT", ...patch });
const emp = (patch = {}) => ({
  id: 41, campus_id: 1, person_id: 7, organization_id: 3, employee_no: 7007, employment_id: 5, staff_group_id: null, term_start: "2026-01-05", joined_on: "2026-01-05", status: "ACTIVE",
  left_on: null, full_name: "Asha Nair", mobile_no: null, email: null, department_id: 30, designation_id: 50, effective_from: "2026-01-05", ...patch,
});
const update = { fullName: "Asha Nair", mobileNo: "", email: "", organizationId: 3, departmentId: 30, designationId: 50, staffGroupId: "", joinedOn: "2026-01-05", effectiveFrom: "", status: "ACTIVE", leftOn: "", endReason: "" };
const termWrites = () => [employments.insertEmployment, employments.reopenEmployment, employments.insertTerm, employments.closeTerm, employments.markTermLeft, employments.endEmploymentRow, employees.insertAssignment, employees.closeOpenAssignment, scheduled.cancelPendingForTerm, auditService.record];
const editWrites = () => [employees.updatePerson, employees.updateEmployee, employees.insertAssignment, employees.closeOpenAssignment, employments.updateTermDates, auditService.record];

async function expectGuarded(call, { writes, wrote }) {
  conn = lockConn({ locked: true });
  await expect(call()).rejects.toThrow(LOCKED_TEXT);
  expect(periodReads(conn).length).toBeGreaterThan(0);
  for (const write of writes()) expect(write).not.toHaveBeenCalled();
  vi.clearAllMocks();
  conn = lockConn({ locked: false });
  await call();
  wrote();
}

beforeEach(() => {
  vi.clearAllMocks();
  conn = lockConn();
  hrPolicyService.getPolicy.mockResolvedValue(POLICY);
  categories.getRow.mockResolvedValue({ id: 3, campus_id: 1, name: "Contract", stage: "CONTRACT", term_months: 12, max_total_months: null, has_probation: 0, is_active: 1 });
  employments.getTermForUpdate.mockResolvedValue(term());
  employees.getEmployee.mockResolvedValue(emp());
  employees.getOrganization.mockResolvedValue({ id: 4, campus_id: 1, is_active: 1 });
  employees.getDepartment.mockImplementation(async (id) => ({ id: Number(id), organization_id: 4, is_active: 1 }));
  employees.getDesignation.mockImplementation(async (id) => ({ id: Number(id), organization_id: 4, is_active: 1 }));
});

describe("employmentService (the term owner, inside the caller's transaction)", () => {
  it("engage: a joining dated in a locked month is refused in the department joined", async () => {
    const joining = { personId: 9, organizationId: 3, categoryId: 3, staffGroupId: null, startedOn: "2026-03-10", departmentId: 30, designationId: 50 };
    await expectGuarded(() => employmentService.engage(conn, actor, joining), { writes: termWrites, wrote: () => expect(employments.insertTerm).toHaveBeenCalledTimes(1) });
    expect(periodReads(conn)[0][1].slice(0, 2)).toEqual([30, "2026-03"]);
  });

  it("a hire into a department calls the guard for that department only", async () => {
    const joining = { personId: 9, organizationId: 3, categoryId: 3, staffGroupId: null, startedOn: "2026-03-10", departmentId: 30, designationId: 50 };
    // Department 31 (another department of the same organization) is Locked for March; the hire is into department 30: allowed, one read, keyed by the department.
    conn = lockConn({ locks: [{ departmentId: 31, organizationId: 3, month: "2026-03" }] });
    await employmentService.engage(conn, actor, joining);
    expect(employments.insertTerm).toHaveBeenCalledTimes(1);
    const reads = periodReads(conn);
    expect(reads).toHaveLength(1);
    expect(reads[0][0]).toContain("WHERE department_id = ?");
    expect(reads[0][0]).not.toContain("organization_id = ?");
    expect(reads[0][1].slice(0, 2)).toEqual([30, "2026-03"]);
    // The department joined being Locked refuses the same hire, and nothing is written.
    vi.clearAllMocks();
    conn = lockConn({ locks: [{ departmentId: 30, organizationId: 3, month: "2026-03" }] });
    await expect(employmentService.engage(conn, actor, joining)).rejects.toThrow(LOCKED_TEXT);
    for (const write of termWrites()) expect(write).not.toHaveBeenCalled();
  });

  it("issueNextTerm (renewal / conversion): the new term's start", async () => {
    await expectGuarded(() => employmentService.issueNextTerm(conn, actor, { employeeId: 40, action: "RENEW", categoryId: 3, termStart: "2026-03-01" }), {
      writes: termWrites,
      wrote: () => expect(employments.closeTerm).toHaveBeenCalledTimes(1),
    });
  });

  it("endEmployment: from the day after the leaving date", async () => {
    await expectGuarded(() => employmentService.endEmployment(conn, actor, { employeeId: 40, leftOn: "2026-03-15", reason: "RESIGNED" }), {
      writes: termWrites,
      wrote: () => expect(employments.markTermLeft).toHaveBeenCalledTimes(1),
    });
    expect(periodReads(conn)[0][1][1]).toBe("2026-03");
  });
});

describe("employeeService.update (an HR edit)", () => {
  // The department and the designation belong to the employee's own organization (assertPlacement), so a change inside it passes the placement checks.
  const sameOrganization = () => {
    employees.getDepartment.mockImplementation(async (id) => ({ id: Number(id), organization_id: 3, is_active: 1 }));
    employees.getDesignation.mockImplementation(async (id) => ({ id: Number(id), organization_id: 3, is_active: 1 }));
  };
  // Asha is assigned to department 30 (of organization 3) from her joining date, open-ended.
  const assigned = [{ departmentId: 30, organizationId: 3, from: "2026-01-05", to: null }];

  it("an organization transfer: the department that pays her now and the department joined, from the transfer date", async () => {
    const transfer = { ...update, organizationId: 4, departmentId: 45, designationId: 60, effectiveFrom: "2026-03-01" };
    await expectGuarded(() => employeeService.update(actor, 41, transfer), {
      writes: editWrites,
      wrote: () => expect(employees.insertAssignment).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 4, effectiveFrom: "2026-03-01" }), expect.anything()),
    });
    expect(periodReads(conn).map(([, params]) => params[0])).toEqual([3, 45]); // the old paying department (from the assignment), then the department joined (not the organization)
  });

  it("a department change dated in a past month calls the guard for the old and for the new department", async () => {
    sameOrganization();
    const move = { ...update, departmentId: 31, effectiveFrom: "2026-03-01" };
    // Open: the department that pays her now (30, read through her assignment), then the one she joins (31), both from the month of the change.
    conn = lockConn({ locks: [], spans: assigned });
    await employeeService.update(actor, 41, move);
    expect(periodReads(conn).map(([, params]) => params[0])).toEqual([30, 31]);
    expect(periodReads(conn).every(([, params]) => params[1] === "2026-03")).toBe(true);
    expect(employees.insertAssignment).toHaveBeenCalledWith(expect.objectContaining({ departmentId: 31, effectiveFrom: "2026-03-01" }), expect.anything());
    // Either department Locked for March refuses the change, and nothing is written.
    for (const lockedDepartment of [30, 31]) {
      vi.clearAllMocks();
      conn = lockConn({ locks: [{ departmentId: lockedDepartment, organizationId: 3, month: "2026-03" }], spans: assigned });
      await expect(employeeService.update(actor, 41, move)).rejects.toThrow(LOCKED_TEXT);
      for (const write of editWrites()) expect(write).not.toHaveBeenCalled();
    }
  });

  it("a moved joining date: the days between the old and the new date", async () => {
    await expectGuarded(() => employeeService.update(actor, 41, { ...update, joinedOn: "2026-03-02" }), {
      writes: editWrites,
      wrote: () => expect(employees.updateEmployee).toHaveBeenCalledTimes(1),
    });
    expect(periodReads(conn)[0][1]).toEqual([30, "2026-01", "2026-03"]); // the term's department (30), then the assigned days (read through her assignment)
  });

  it("moving the joining date checks the term's department, not the whole organization", async () => {
    const moved = { ...update, joinedOn: "2026-03-02" };
    // Department 31 of the same organization is Locked for March; her term is in department 30: allowed, and every read is keyed by a department.
    conn = lockConn({ locks: [{ departmentId: 31, organizationId: 3, month: "2026-03" }], spans: assigned });
    await employeeService.update(actor, 41, moved);
    expect(employees.updateEmployee).toHaveBeenCalledTimes(1);
    const reads = periodReads(conn);
    expect(reads.length).toBeGreaterThan(0);
    for (const [sql] of reads) {
      expect(sql).toContain("WHERE department_id = ?");
      expect(sql).not.toContain("organization_id = ?");
    }
    expect(reads[0][1]).toEqual([30, "2026-01", "2026-03"]);
    // Her own department Locked for March refuses it, and nothing is written.
    vi.clearAllMocks();
    conn = lockConn({ locks: [{ departmentId: 30, organizationId: 3, month: "2026-03" }], spans: assigned });
    await expect(employeeService.update(actor, 41, moved)).rejects.toThrow(LOCKED_TEXT);
    for (const write of editWrites()) expect(write).not.toHaveBeenCalled();
  });

  // Final fix wave Ruling 15. Rani joined Nursing (30) on 5 January 2026 and moved to ICU (32) on 1 March; HR moves her joining date to 15 December 2025.
  // The added days (15 Dec to 4 Jan) land on her FIRST assignment (Nursing, the one moveAssignmentStart moves), not on ICU.
  it("moving the joining date earlier checks the department of the first assignment, not the current one", async () => {
    const rani = emp({ department_id: 32, effective_from: "2026-03-01" });
    const spans = [{ departmentId: 30, organizationId: 3, from: "2026-01-05", to: "2026-02-28" }, { departmentId: 32, organizationId: 3, from: "2026-03-01", to: null }];
    const earlier = { ...update, departmentId: 32, joinedOn: "2025-12-15" };
    employees.getEmployee.mockResolvedValue(rani);
    employments.listAssignmentDepartmentsStartingOn.mockResolvedValue([30]);

    // Nursing's December is Locked: refused, although her current department (ICU) is open, and nothing is written.
    conn = lockConn({ locks: [{ departmentId: 30, organizationId: 3, month: "2025-12" }], spans });
    await expect(employeeService.update(actor, 41, earlier)).rejects.toThrow(/is running or closed/);
    for (const write of editWrites()) expect(write).not.toHaveBeenCalled();
    expect(employments.listAssignmentDepartmentsStartingOn).toHaveBeenCalledWith(41, "2026-01-05", conn); // read in the edit's transaction
    expect(periodReads(conn)[0][1]).toEqual([30, "2025-12", "2026-01"]);

    // ICU's December Locked instead: ICU has none of the added days, so the change goes through.
    vi.clearAllMocks();
    conn = lockConn({ locks: [{ departmentId: 32, organizationId: 3, month: "2025-12" }], spans });
    await employeeService.update(actor, 41, earlier);
    expect(employees.updateEmployee).toHaveBeenCalledTimes(1);
    expect(periodReads(conn).map(([, params]) => params[0])).not.toContain(32);

    // No assignment starts on the old joining date (nothing is moved): the current department is checked, as before.
    vi.clearAllMocks();
    employments.listAssignmentDepartmentsStartingOn.mockResolvedValue([]);
    conn = lockConn({ locks: [{ departmentId: 32, organizationId: 3, month: "2025-12" }], spans });
    await expect(employeeService.update(actor, 41, earlier)).rejects.toThrow(/is running or closed/);
    expect(periodReads(conn)[0][1]).toEqual([32, "2025-12", "2026-01"]);
  });

  it("a designation change alone does not feed pay and is not checked", async () => {
    employees.getDepartment.mockImplementation(async (id) => ({ id: Number(id), organization_id: 3, is_active: 1 }));
    employees.getDesignation.mockImplementation(async (id) => ({ id: Number(id), organization_id: 3, is_active: 1 }));
    conn = lockConn({ locked: true });
    await employeeService.update(actor, 41, { ...update, designationId: 51, effectiveFrom: "2026-03-01" });
    expect(periodReads(conn)).toHaveLength(0);
    expect(employees.insertAssignment).toHaveBeenCalledTimes(1);
  });
});

describe("HR daily worker (a system job: deferred, not failed)", () => {
  const NOW = new Date("2026-03-20T06:00:00Z");

  it("a trainee closure in a locked month is deferred: nothing written, counted as closeDeferred, not as a failure", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...POLICY, autoCloseTraineeEnabled: true });
    employments.listExpiredTraineeTerms.mockResolvedValue([{ employee_id: 40, term_end: "2026-03-15" }]);
    conn = lockConn({ locked: true });
    const result = await runHrDaily({ now: NOW });
    expect(employments.markTermLeft).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ran: true, status: "OK", summary: { closed: 0, closeFailed: 0, closeDeferred: 1 } });
  });

  it("a scheduled renewal in a locked month stays PENDING (not marked failed) and is counted as renewalsDeferred", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...POLICY, autoRenewEnabled: true });
    const row = { id: 5, employee_id: 40, action: "RENEW", category_id: 3, term_start: "2026-03-01", status: "PENDING" };
    scheduled.listDue.mockResolvedValue([row]);
    scheduled.getForUpdate.mockResolvedValue(row);
    conn = lockConn({ locked: true });
    const result = await runHrDaily({ now: NOW });
    expect(employments.closeTerm).not.toHaveBeenCalled();
    expect(scheduledTermService.markFailedBySystem).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: "OK", summary: { renewalsDone: 0, renewalsFailed: 0, renewalsDeferred: 1 } });
    expect(jobRuns.finishRun).toHaveBeenCalledWith(77, expect.objectContaining({ summary: expect.objectContaining({ renewalsDeferred: 1 }) }));
  });

  it("with the month open the closure runs as before and no deferred count is reported", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...POLICY, autoCloseTraineeEnabled: true });
    employments.listExpiredTraineeTerms.mockResolvedValue([{ employee_id: 40, term_end: "2026-03-15" }]);
    conn = lockConn({ locked: false });
    const result = await runHrDaily({ now: NOW });
    expect(employments.markTermLeft).toHaveBeenCalledTimes(1);
    expect(result.summary.closed).toBe(1);
    expect(result.summary).not.toHaveProperty("closeDeferred");
  });
});
