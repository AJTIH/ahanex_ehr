import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, makeActor } from "../../../../test-support/actors.js";

// The payroll month lock (Task 5) is tested in src/features/payroll/test/payroll-guard-wiring.test.js; here every month is open.
vi.mock("@/features/payroll/services/payrollLockGuard", () => ({
  assertRangeOpen: vi.fn(async () => {}),
  assertCampusRangeOpen: vi.fn(async () => {}),
  assertRangeOpenForEmployee: vi.fn(async () => {}),
  assertRangeOpenForDepartment: vi.fn(async () => {}),
  assertRangeOpenForEmployment: vi.fn(async () => {}),
  isMonthLockedError: (error) => Boolean(error?.payrollLocked),
  throughToday: (date) => date,
}));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextNumber: vi.fn() } }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/employment-category/repositories/employmentCategoryRepository", () => ({ getRow: vi.fn() }));
vi.mock("@/features/employee/repositories/employeeRepository", () => ({ insertAssignment: vi.fn(), closeOpenAssignment: vi.fn() }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({
  insertEmployment: vi.fn(),
  lockPerson: vi.fn(),
  findLatestEmployment: vi.fn(),
  reopenEmployment: vi.fn(),
  endEmploymentRow: vi.fn(),
  getTermForUpdate: vi.fn(),
  closeTerm: vi.fn(),
  markTermLeft: vi.fn(),
  insertTerm: vi.fn(),
  getOpenAssignment: vi.fn(),
  listPostRetirementTerms: vi.fn(),
  insertProbation: vi.fn(),
}));

vi.mock("@/features/employee/repositories/scheduledTermRepository", () => ({ cancelPendingForTerm: vi.fn() }));

const { auditService } = await import("@/services/auditService");
const { sequenceService } = await import("@/services/sequenceService");
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");
const categories = await import("@/features/employment-category/repositories/employmentCategoryRepository");
const employees = await import("@/features/employee/repositories/employeeRepository");
const repo = await import("@/features/employee/repositories/employmentRepository");
const scheduled = await import("@/features/employee/repositories/scheduledTermRepository");
const { employmentService } = await import("@/features/employee/services/employmentService");

const actor = makeActor({ permissions: [] });
const category = (patch = {}) => ({ id: 3, campus_id: 1, name: "Contract", stage: "CONTRACT", term_months: 12, max_total_months: null, has_probation: 1, is_active: 1, ...patch });
const term = (patch = {}) => ({ id: 40, campus_id: 1, person_id: 9, employment_id: 7, employment_category_id: 3, organization_id: 2, staff_group_id: null, employee_no: 310, status: "ACTIVE", term_start: "2026-06-01", term_end: "2027-05-31", stage: "CONTRACT", ...patch });
const POLICY = { reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60 };
const joining = { personId: 9, organizationId: 2, categoryId: 3, staffGroupId: null, startedOn: "2026-06-01", departmentId: 5, designationId: 6 };

let numbers;
beforeEach(() => {
  vi.clearAllMocks();
  numbers = { EMP_ID: 100, EMPLOYEE: 500 };
  sequenceService.nextNumber.mockImplementation(async (conn, { documentType }) => ++numbers[documentType]);
  hrPolicyService.getPolicy.mockResolvedValue(POLICY);
  categories.getRow.mockResolvedValue(category());
  repo.insertEmployment.mockResolvedValue(70);
  repo.insertTerm.mockResolvedValue(41);
  repo.findLatestEmployment.mockResolvedValue(null);
  repo.getTermForUpdate.mockResolvedValue(term());
  repo.closeTerm.mockResolvedValue(true);
  repo.markTermLeft.mockResolvedValue(true);
  repo.getOpenAssignment.mockResolvedValue({ organization_id: 2, department_id: 5, designation_id: 6 });
  repo.listPostRetirementTerms.mockResolvedValue([]);
});

describe("issuing numbers", () => {
  it("uses the right series and the caller's transaction, and refuses to run without one", async () => {
    await expect(employmentService.issueEmpId(TX, 1)).resolves.toBe(101);
    await expect(employmentService.issueEmpNo(TX, 1)).resolves.toBe(501);
    expect(sequenceService.nextNumber).toHaveBeenNthCalledWith(1, TX, { campusId: 1, documentType: "EMP_ID" });
    expect(sequenceService.nextNumber).toHaveBeenNthCalledWith(2, TX, { campusId: 1, documentType: "EMPLOYEE" });
    await expect(employmentService.issueEmpId(undefined, 1)).rejects.toThrow(/transaction/);
    await expect(employmentService.issueEmpNo(null, 1)).rejects.toThrow(/transaction/);
    await expect(employmentService.openNewEmployment(undefined, actor, { personId: 1, startedOn: "2026-06-01" })).rejects.toThrow(/transaction/);
  });
});

describe("engage", () => {
  it("opens a new employment and a first term with probation for a brand-new person", async () => {
    await expect(employmentService.engage(TX, actor, joining)).resolves.toMatchObject({ employmentId: 70, empId: 101, employeeId: 41, employeeNo: 501 });
    expect(repo.insertEmployment).toHaveBeenCalledWith(expect.objectContaining({ empId: 101, personId: 9, startedOn: "2026-06-01" }), TX);
    expect(repo.insertTerm).toHaveBeenCalledWith(expect.objectContaining({ employmentId: 70, employeeNo: 501, termStart: "2026-06-01", termEnd: "2027-05-31", previousEmployeeId: null }), TX);
    expect(employees.insertAssignment).toHaveBeenCalledWith(expect.objectContaining({ employeeId: 41, organizationId: 2, departmentId: 5, designationId: 6, effectiveFrom: "2026-06-01" }), TX);
    expect(repo.insertProbation).toHaveBeenCalledWith({ employeeId: 41, startedOn: "2026-06-01", baseDays: 180, createdBy: 10 }, TX);
  });

  it("gives a Permanent term no end date, and a category without probation no probation", async () => {
    categories.getRow.mockResolvedValue(category({ stage: "PERMANENT", term_months: null }));
    await employmentService.engage(TX, actor, joining);
    expect(repo.insertTerm).toHaveBeenCalledWith(expect.objectContaining({ termEnd: null }), TX);
    vi.clearAllMocks();
    sequenceService.nextNumber.mockImplementation(async (conn, { documentType }) => ++numbers[documentType]);
    hrPolicyService.getPolicy.mockResolvedValue(POLICY);
    repo.insertEmployment.mockResolvedValue(70);
    repo.insertTerm.mockResolvedValue(41);
    repo.findLatestEmployment.mockResolvedValue(null);
    categories.getRow.mockResolvedValue(category({ stage: "TRAINEE", has_probation: 0 }));
    await employmentService.engage(TX, actor, joining);
    expect(repo.insertProbation).not.toHaveBeenCalled();
  });

  const finishedTraining = (patch = {}) => ({ id: 61, emp_id: 88, ended_on: "2026-05-31", end_reason: "COMPLETED", last_employee_id: 33, last_stage: "TRAINEE", ...patch });

  it("keeps the Emp ID of a trainee engaged as Contract within the gap, reopens the employment and still serves probation", async () => {
    repo.findLatestEmployment.mockResolvedValue(finishedTraining());
    await expect(employmentService.engage(TX, actor, { ...joining, startedOn: "2026-06-30" })).resolves.toMatchObject({ employmentId: 61, empId: 88 });
    expect(repo.insertEmployment).not.toHaveBeenCalled();
    expect(sequenceService.nextNumber).toHaveBeenCalledTimes(1); // only an Emp No
    expect(repo.reopenEmployment).toHaveBeenCalledWith(61, TX);
    expect(repo.insertTerm).toHaveBeenCalledWith(expect.objectContaining({ employmentId: 61, previousEmployeeId: 33 }), TX);
    expect(repo.insertProbation).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "EMPLOYMENT_REOPENED", entityId: 61 }), TX);
  });

  it("locks the person before it looks at their latest employment, so a double submit cannot open two employments", async () => {
    const order = [];
    repo.lockPerson.mockImplementation(async () => order.push("lock"));
    repo.findLatestEmployment.mockImplementation(async () => (order.push("read"), null));
    await employmentService.engage(TX, actor, joining);
    expect(order).toEqual(["lock", "read"]);
    expect(repo.lockPerson).toHaveBeenCalledWith(9, TX);
  });

  it("opens a NEW employment beyond the gap, after a resignation, and for a retiree", async () => {
    repo.findLatestEmployment.mockResolvedValue(finishedTraining());
    await expect(employmentService.engage(TX, actor, { ...joining, startedOn: "2026-07-01" })).resolves.toMatchObject({ empId: 101 });
    expect(repo.reopenEmployment).not.toHaveBeenCalled();
    vi.clearAllMocks();
    sequenceService.nextNumber.mockImplementation(async (conn, { documentType }) => ++numbers[documentType]);
    hrPolicyService.getPolicy.mockResolvedValue(POLICY);
    categories.getRow.mockResolvedValue(category());
    repo.insertEmployment.mockResolvedValue(71);
    repo.insertTerm.mockResolvedValue(42);
    repo.findLatestEmployment.mockResolvedValue(finishedTraining({ end_reason: "RESIGNED", last_stage: "CONTRACT" }));
    await expect(employmentService.engage(TX, actor, { ...joining, startedOn: "2026-06-05" })).resolves.toMatchObject({ employmentId: 71 });
    expect(repo.reopenEmployment).not.toHaveBeenCalled();
  });

  it("follows the setting: a 15-day gap makes day 16 a new employment", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...POLICY, reengageMaxGapDays: 15 });
    repo.findLatestEmployment.mockResolvedValue(finishedTraining());
    await employmentService.engage(TX, actor, { ...joining, startedOn: "2026-06-16" });
    expect(repo.insertEmployment).toHaveBeenCalledTimes(1);
  });

  it("allows only Contract after training within the gap", async () => {
    repo.findLatestEmployment.mockResolvedValue(finishedTraining());
    categories.getRow.mockResolvedValue(category({ stage: "PERMANENT", term_months: null }));
    await expect(employmentService.engage(TX, actor, { ...joining, startedOn: "2026-06-10" })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("only be engaged as Contract") });
    expect(repo.insertTerm).not.toHaveBeenCalled();
  });

  it("refuses a person who is already employed and a start before the earlier employment ended", async () => {
    repo.findLatestEmployment.mockResolvedValue(finishedTraining({ ended_on: null, end_reason: null }));
    await expect(employmentService.engage(TX, actor, joining)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("already employed") });
    repo.findLatestEmployment.mockResolvedValue(finishedTraining());
    await expect(employmentService.engage(TX, actor, { ...joining, startedOn: "2026-05-30" })).rejects.toMatchObject({ status: 400 });
  });

  it("refuses an inactive, missing or other-campus category", async () => {
    for (const row of [null, category({ is_active: 0 }), category({ campus_id: 2 })]) {
      categories.getRow.mockResolvedValue(row);
      await expect(employmentService.engage(TX, actor, joining)).rejects.toMatchObject({ status: 400 });
    }
    expect(repo.insertTerm).not.toHaveBeenCalled();
  });

  it("refuses a 7th post-retirement term but allows the 6th", async () => {
    categories.getRow.mockResolvedValue(category({ stage: "POST_RETIREMENT", term_months: 6, max_total_months: 36, has_probation: 0 }));
    repo.listPostRetirementTerms.mockResolvedValue(Array.from({ length: 5 }, () => ({ termMonths: 6 })));
    await expect(employmentService.engage(TX, actor, joining)).resolves.toMatchObject({ employeeId: 41 });
    repo.listPostRetirementTerms.mockResolvedValue(Array.from({ length: 6 }, () => ({ termMonths: 6 })));
    await expect(employmentService.engage(TX, actor, joining)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("consultancy") });
  });
});

describe("issueNextTerm", () => {
  const issue = (patch = {}) => employmentService.issueNextTerm(TX, actor, { employeeId: 40, action: "RENEW", categoryId: 3, termStart: "2027-06-01", ...patch });

  it("closes the current term, then opens the next one in the same employment, copying the placement", async () => {
    const order = [];
    repo.closeTerm.mockImplementation(async () => (order.push("close"), true));
    repo.insertTerm.mockImplementation(async () => (order.push("open"), 41));
    await expect(issue()).resolves.toEqual({ employeeId: 41, employeeNo: 501 });
    expect(order).toEqual(["close", "open"]);
    expect(repo.getTermForUpdate).toHaveBeenCalledWith(40, TX);
    expect(repo.closeTerm).toHaveBeenCalledWith(40, { closedReason: "RENEWED", termEnd: "2027-05-31", updatedBy: 10 }, TX);
    expect(employees.closeOpenAssignment).toHaveBeenCalledWith(40, "2027-05-31", TX);
    expect(repo.insertTerm).toHaveBeenCalledWith(expect.objectContaining({ employmentId: 7, previousEmployeeId: 40, organizationId: 2, termStart: "2027-06-01", termEnd: "2028-05-31" }), TX);
    expect(employees.insertAssignment).toHaveBeenCalledWith(expect.objectContaining({ employeeId: 41, organizationId: 2, departmentId: 5, designationId: 6, effectiveFrom: "2027-06-01" }), TX);
    expect(repo.insertProbation).not.toHaveBeenCalled(); // moving on from a contract: no probation
  });

  it("converts Contract to Permanent with no end date and no new probation", async () => {
    categories.getRow.mockResolvedValue(category({ id: 4, stage: "PERMANENT", term_months: null }));
    await issue({ action: "CONVERT", categoryId: 4 });
    expect(repo.closeTerm).toHaveBeenCalledWith(40, expect.objectContaining({ closedReason: "CONVERTED" }), TX);
    expect(repo.insertTerm).toHaveBeenCalledWith(expect.objectContaining({ termEnd: null }), TX);
    expect(repo.insertProbation).not.toHaveBeenCalled();
  });

  it("writes exactly one TERM_ISSUED audit event naming the old and the new number (plus the new term's own CREATE)", async () => {
    await issue();
    const issued = auditService.record.mock.calls.filter(([entry]) => entry.eventType === "TERM_ISSUED");
    expect(issued).toHaveLength(1);
    expect(issued[0][0]).toMatchObject({ oldValues: { employeeNo: 310 }, newValues: { employeeNo: 501 }, entityId: 41 });
    expect(issued[0][0].newValues).not.toHaveProperty("scheduledTermsCancelled"); // nothing was cancelled
  });

  it("records how many scheduled approvals it cancelled in the TERM_ISSUED event, without a second audit row", async () => {
    scheduled.cancelPendingForTerm.mockResolvedValueOnce(1);
    await issue();
    const issued = auditService.record.mock.calls.filter(([entry]) => entry.eventType === "TERM_ISSUED");
    expect(issued).toHaveLength(1);
    expect(issued[0][0].newValues).toMatchObject({ employeeNo: 501, scheduledTermsCancelled: 1 });
  });

  it("refuses a term that is not ACTIVE, or that someone else changed first", async () => {
    repo.getTermForUpdate.mockResolvedValue(term({ status: "CLOSED" }));
    await expect(issue()).rejects.toMatchObject({ status: 409 });
    repo.getTermForUpdate.mockResolvedValue(term());
    repo.closeTerm.mockResolvedValue(false);
    await expect(issue()).rejects.toMatchObject({ status: 409 });
    expect(repo.insertTerm).not.toHaveBeenCalled();
  });

  it("refuses stages with no next term, a convert of a post-retirement term and an unknown action", async () => {
    for (const stage of ["PERMANENT", "TRAINEE", "NATS"]) {
      repo.getTermForUpdate.mockResolvedValue(term({ stage }));
      await expect(issue(), stage).rejects.toMatchObject({ status: 400 });
    }
    repo.getTermForUpdate.mockResolvedValue(term({ stage: "POST_RETIREMENT" }));
    await expect(issue({ action: "CONVERT" })).rejects.toMatchObject({ status: 400 });
    repo.getTermForUpdate.mockResolvedValue(term());
    await expect(issue({ action: "EXTEND" })).rejects.toMatchObject({ status: 400 });
  });

  it("refuses an inactive or wrong-stage category", async () => {
    categories.getRow.mockResolvedValue(category({ is_active: 0 }));
    await expect(issue()).rejects.toMatchObject({ status: 400 });
    categories.getRow.mockResolvedValue(category({ stage: "TRAINEE" }));
    await expect(issue()).rejects.toMatchObject({ status: 400 });
    expect(repo.closeTerm).not.toHaveBeenCalled();
  });

  it("refuses a start that is not after the current start, or that leaves a gap after the current end", async () => {
    await expect(issue({ termStart: "2026-06-01" })).rejects.toMatchObject({ status: 400 });
    await expect(issue({ termStart: "2027-06-03" })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("no gap") });
    await expect(issue({ termStart: "2027-05-20" })).resolves.toBeTruthy(); // converting a little early is fine
  });

  it("refuses the 7th post-retirement term", async () => {
    repo.getTermForUpdate.mockResolvedValue(term({ stage: "POST_RETIREMENT", term_end: "2026-11-30" }));
    categories.getRow.mockResolvedValue(category({ stage: "POST_RETIREMENT", term_months: 6, max_total_months: 36, has_probation: 0 }));
    repo.listPostRetirementTerms.mockResolvedValue(Array.from({ length: 6 }, () => ({ termMonths: 6 })));
    await expect(issue({ termStart: "2026-12-01" })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("consultancy") });
  });

  it("turns a duplicate-key error into a conflict", async () => {
    repo.insertTerm.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", errno: 1062 }));
    await expect(issue()).rejects.toMatchObject({ status: 409, message: expect.stringContaining("already changed") });
  });

  it("refuses an employee of another campus and one with no current placement", async () => {
    repo.getTermForUpdate.mockResolvedValue(term({ campus_id: 2 }));
    await expect(issue()).rejects.toMatchObject({ status: 404 });
    repo.getTermForUpdate.mockResolvedValue(term());
    repo.getOpenAssignment.mockResolvedValue(null);
    await expect(issue()).rejects.toMatchObject({ status: 409 });
  });
});

describe("assertNextTermAllowed", () => {
  const check = (patch = {}) => employmentService.assertNextTermAllowed(TX, actor, { employeeId: 40, action: "RENEW", categoryId: 3, termStart: "2027-06-01", ...patch });

  it("returns the locked term, the target stage, the category and the placement, and changes nothing", async () => {
    const result = await check();
    expect(result).toMatchObject({ current: { id: 40 }, toStage: "CONTRACT", category: { id: 3 }, assignment: { department_id: 5 } });
    expect(repo.getTermForUpdate).toHaveBeenCalledWith(40, TX);
    expect(repo.closeTerm).not.toHaveBeenCalled();
    expect(repo.insertTerm).not.toHaveBeenCalled();
    expect(scheduled.cancelPendingForTerm).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses what issueNextTerm refuses: not ACTIVE, other campus, no next stage, bad category, gap, no placement", async () => {
    repo.getTermForUpdate.mockResolvedValue(term({ status: "CLOSED" }));
    await expect(check()).rejects.toMatchObject({ status: 409 });
    repo.getTermForUpdate.mockResolvedValue(term({ campus_id: 2 }));
    await expect(check()).rejects.toMatchObject({ status: 404 });
    for (const stage of ["PERMANENT", "TRAINEE", "NATS"]) {
      repo.getTermForUpdate.mockResolvedValue(term({ stage }));
      await expect(check(), stage).rejects.toMatchObject({ status: 400 });
    }
    repo.getTermForUpdate.mockResolvedValue(term());
    categories.getRow.mockResolvedValue(category({ stage: "TRAINEE" }));
    await expect(check()).rejects.toMatchObject({ status: 400 });
    categories.getRow.mockResolvedValue(category());
    await expect(check({ termStart: "2026-06-01" })).rejects.toMatchObject({ status: 400 });
    await expect(check({ termStart: "2027-06-03" })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("no gap") });
    repo.getOpenAssignment.mockResolvedValue(null);
    await expect(check()).rejects.toMatchObject({ status: 409 });
  });

  it("refuses to run without the caller's transaction", async () => {
    await expect(employmentService.assertNextTermAllowed(undefined, actor, { employeeId: 40, action: "RENEW", categoryId: 3, termStart: "2027-06-01" })).rejects.toThrow(/transaction/);
  });
});

describe("hooks: a manual change cancels a PENDING scheduled renewal in the same transaction", () => {
  it("issueNextTerm cancels the PENDING row of the term with the transaction connection", async () => {
    await employmentService.issueNextTerm(TX, actor, { employeeId: 40, action: "RENEW", categoryId: 3, termStart: "2027-06-01" });
    expect(scheduled.cancelPendingForTerm).toHaveBeenCalledWith(40, "Done by hand", TX, { exceptId: null, cancelledBy: 10 });
  });

  it("issueNextTerm skips the row it is executing for the worker (scheduledTermId)", async () => {
    await employmentService.issueNextTerm(TX, actor, { employeeId: 40, action: "RENEW", categoryId: 3, termStart: "2027-06-01", scheduledTermId: 77 });
    expect(scheduled.cancelPendingForTerm).toHaveBeenCalledWith(40, "Done by hand", TX, { exceptId: 77, cancelledBy: 10 });
  });

  it("issueNextTerm does not cancel anything when the checks refuse", async () => {
    repo.getTermForUpdate.mockResolvedValue(term({ status: "CLOSED" }));
    await expect(employmentService.issueNextTerm(TX, actor, { employeeId: 40, action: "RENEW", categoryId: 3, termStart: "2027-06-01" })).rejects.toMatchObject({ status: 409 });
    expect(scheduled.cancelPendingForTerm).not.toHaveBeenCalled();
  });

  it("endEmployment always cancels the PENDING row of the term, with the transaction connection", async () => {
    await employmentService.endEmployment(TX, actor, { employeeId: 40, leftOn: "2027-01-15", reason: "RESIGNED" });
    expect(scheduled.cancelPendingForTerm).toHaveBeenCalledWith(40, "Done by hand", TX, { cancelledBy: 10 });
  });
});

describe("endEmployment", () => {
  it("ends the term, its assignment and the employment together with one audit event", async () => {
    await employmentService.endEmployment(TX, actor, { employeeId: 40, leftOn: "2027-01-15", reason: "RESIGNED" });
    expect(repo.markTermLeft).toHaveBeenCalledWith(40, { leftOn: "2027-01-15", updatedBy: 10 }, TX);
    expect(employees.closeOpenAssignment).toHaveBeenCalledWith(40, "2027-01-15", TX);
    expect(repo.endEmploymentRow).toHaveBeenCalledWith(7, "2027-01-15", "RESIGNED", TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record.mock.calls[0][0].newValues).toEqual({ leftOn: "2027-01-15", reason: "RESIGNED" });
  });

  it("records how many scheduled approvals it cancelled in the EMPLOYMENT_ENDED event", async () => {
    scheduled.cancelPendingForTerm.mockResolvedValueOnce(1);
    await employmentService.endEmployment(TX, actor, { employeeId: 40, leftOn: "2027-01-15", reason: "RESIGNED" });
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "EMPLOYMENT_ENDED", newValues: { leftOn: "2027-01-15", reason: "RESIGNED", scheduledTermsCancelled: 1 } });
  });

  it("refuses a term that is not ACTIVE or that changed meanwhile, and another campus", async () => {
    repo.getTermForUpdate.mockResolvedValue(term({ status: "CLOSED" }));
    await expect(employmentService.endEmployment(TX, actor, { employeeId: 40, leftOn: "2027-01-15", reason: "RESIGNED" })).rejects.toMatchObject({ status: 409 });
    repo.getTermForUpdate.mockResolvedValue(term());
    repo.markTermLeft.mockResolvedValue(false);
    await expect(employmentService.endEmployment(TX, actor, { employeeId: 40, leftOn: "2027-01-15", reason: "RESIGNED" })).rejects.toMatchObject({ status: 409 });
    repo.getTermForUpdate.mockResolvedValue(term({ campus_id: 2 }));
    await expect(employmentService.endEmployment(TX, actor, { employeeId: 40, leftOn: "2027-01-15", reason: "RESIGNED" })).rejects.toMatchObject({ status: 404 });
    expect(repo.endEmploymentRow).not.toHaveBeenCalled();
  });
});
