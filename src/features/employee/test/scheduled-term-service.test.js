import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/employee/services/employmentService", () => ({ employmentService: { assertNextTermAllowed: vi.fn() } }));
vi.mock("@/features/employee/repositories/employeeRepository", () => ({ getEmployee: vi.fn() }));
vi.mock("@/features/employee/repositories/scheduledTermRepository", () => ({ insert: vi.fn(), getForUpdate: vi.fn(), markCancelled: vi.fn(), markDone: vi.fn(), markFailed: vi.fn(), latestForTerms: vi.fn() }));

const employees = await import("@/features/employee/repositories/employeeRepository");
const repo = await import("@/features/employee/repositories/scheduledTermRepository");
const { auditService } = await import("@/services/auditService");
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");
const { employmentService } = await import("@/features/employee/services/employmentService");
const { withTransaction } = await import("@/lib/db/transaction");
const { scheduledTermService } = await import("@/features/employee/services/scheduledTermService");

const ORG = 3;
const DEPT = 30;
const POLICY = { renewalReviewDays: 60, autoRenewEnabled: true };
const employee = (patch = {}) => ({ id: 40, campus_id: 1, organization_id: ORG, department_id: DEPT, employee_no: 310, ...patch });
const valid = { action: "RENEW", categoryId: 3, termStart: "2026-12-02" };
const row = (patch = {}) => ({ id: 9, campus_id: 1, employee_id: 40, status: "PENDING", ...patch });
const manager = makeActor({ permissions: ["HR.RENEWAL.VIEW", "HR.RENEWAL.EDIT"] });
const dup = () => Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", errno: 1062 });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-02T06:00:00Z")); // 2 Oct 2026 at the campus
  hrPolicyService.getPolicy.mockResolvedValue(POLICY);
  employees.getEmployee.mockResolvedValue(employee());
  employmentService.assertNextTermAllowed.mockResolvedValue({ current: { id: 40, employee_no: 310 }, toStage: "CONTRACT", category: {}, assignment: {} });
  repo.insert.mockResolvedValue(9);
  repo.getForUpdate.mockResolvedValue(row());
  repo.markCancelled.mockResolvedValue(true);
  repo.latestForTerms.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

const scoped = { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } };
authorizationCases({ name: "scheduledTermService.schedule (term in organization 3)", right: "HR.RENEWAL.EDIT", call: (a) => scheduledTermService.schedule(a, 40, valid), untouched: () => expect(repo.insert).not.toHaveBeenCalled(), scoped });
authorizationCases({ name: "scheduledTermService.cancel (row of a term in organization 3)", right: "HR.RENEWAL.EDIT", call: (a) => scheduledTermService.cancel(a, 9), untouched: () => expect(repo.markCancelled).not.toHaveBeenCalled(), scoped });
authorizationCases({
  name: "scheduledTermService.listForTerms",
  right: "HR.RENEWAL.VIEW", call: (a) => scheduledTermService.listForTerms(a, [40]),
  untouched: () => expect(repo.latestForTerms).not.toHaveBeenCalled(),
  scoped,
  // A list is never refused for a scoped user: the SQL itself is limited to what the scope names.
  outsideSeesNothing: () => {
    expect(repo.latestForTerms.mock.calls.at(-1)[2]).toEqual({ sql: "(e.organization_id IN (?))", params: [9] });
  },
});

describe("scheduledTermService.schedule", () => {
  it("checks the next-term rules inside one transaction, inserts a PENDING row approved by the actor and writes one audit event", async () => {
    await expect(scheduledTermService.schedule(manager, 40, valid)).resolves.toEqual({ id: 9 });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(employmentService.assertNextTermAllowed).toHaveBeenCalledWith(TX, manager, { employeeId: 40, action: "RENEW", categoryId: 3, termStart: "2026-12-02" });
    expect(repo.insert).toHaveBeenCalledWith({ campusId: 1, employeeId: 40, action: "RENEW", categoryId: 3, termStart: "2026-12-02", approvedBy: 10 }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "SCHEDULED_TERM_CREATED", entityType: "employee_scheduled_terms", entityId: 9, actorUserId: 10 }),
      TX,
    );
    expect(repo.insert.mock.invocationCallOrder[0]).toBeLessThan(auditService.record.mock.invocationCallOrder[0]);
  });

  it("is refused when automatic renewal is switched off, and touches nothing", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...POLICY, autoRenewEnabled: false });
    await expect(scheduledTermService.schedule(manager, 40, valid)).rejects.toMatchObject({ status: 400, message: "Automatic renewal is switched off in the policy settings." });
    expect(withTransaction).not.toHaveBeenCalled();
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it("is refused for a start today or earlier (that is done now through the normal approval)", async () => {
    for (const termStart of ["2026-10-02", "2026-09-30"]) {
      await expect(scheduledTermService.schedule(manager, 40, { ...valid, termStart }), termStart).rejects.toMatchObject({ status: 400 });
    }
    await expect(scheduledTermService.schedule(manager, 40, { ...valid, termStart: "2026-10-03" })).resolves.toEqual({ id: 9 });
    expect(repo.insert).toHaveBeenCalledTimes(1);
  });

  it("passes on what the next-term rules refuse (gap, wrong category stage, Permanent or Trainee term) and inserts nothing", async () => {
    for (const status of [400, 409]) {
      employmentService.assertNextTermAllowed.mockRejectedValue(Object.assign(new Error("refused"), { status }));
      await expect(scheduledTermService.schedule(manager, 40, valid)).rejects.toMatchObject({ status });
    }
    expect(repo.insert).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("turns a second PENDING row for the term into a conflict, with no audit event", async () => {
    repo.insert.mockRejectedValue(dup());
    await expect(scheduledTermService.schedule(manager, 40, valid)).rejects.toMatchObject({ status: 409, message: "A renewal is already scheduled for this term." });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses an invalid input and an employee that is missing or of another campus", async () => {
    for (const bad of [{ ...valid, action: "EXTEND" }, { ...valid, categoryId: 0 }, { ...valid, termStart: "" }, {}]) {
      await expect(scheduledTermService.schedule(manager, 40, bad), JSON.stringify(bad)).rejects.toBeTruthy();
    }
    employees.getEmployee.mockResolvedValue(null);
    await expect(scheduledTermService.schedule(manager, 40, valid)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND" });
    employees.getEmployee.mockResolvedValue(employee({ campus_id: 2 }));
    await expect(scheduledTermService.schedule(manager, 40, valid)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND" });
    expect(repo.insert).not.toHaveBeenCalled();
  });
});

describe("scheduledTermService.cancel", () => {
  it("cancels a PENDING row (locked first), records who and why, and writes one audit event", async () => {
    await expect(scheduledTermService.cancel(manager, 9)).resolves.toEqual({ ok: true });
    expect(repo.getForUpdate).toHaveBeenCalledWith(9, TX);
    expect(repo.markCancelled).toHaveBeenCalledWith(9, { reason: "Cancelled by HR", cancelledBy: 10 }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SCHEDULED_TERM_CANCELLED", entityType: "employee_scheduled_terms", entityId: 9 }), TX);
  });

  it("refuses a row that is not PENDING any more", async () => {
    for (const status of ["DONE", "FAILED", "CANCELLED"]) {
      repo.getForUpdate.mockResolvedValue(row({ status }));
      await expect(scheduledTermService.cancel(manager, 9), status).rejects.toMatchObject({ status: 409 });
    }
    repo.getForUpdate.mockResolvedValue(row());
    repo.markCancelled.mockResolvedValue(false); // changed between the lock and the update
    await expect(scheduledTermService.cancel(manager, 9)).rejects.toMatchObject({ status: 409 });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("treats a missing row or a row of another campus as not found", async () => {
    repo.getForUpdate.mockResolvedValue(null);
    await expect(scheduledTermService.cancel(manager, 9)).rejects.toMatchObject({ status: 404 });
    repo.getForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(scheduledTermService.cancel(manager, 9)).rejects.toMatchObject({ status: 404 });
    expect(repo.markCancelled).not.toHaveBeenCalled();
  });
});

describe("scheduledTermService.listForTerms", () => {
  it("returns the newest PENDING or FAILED row per term, keyed by employee id", async () => {
    repo.latestForTerms.mockResolvedValue([
      { id: 12, employee_id: 40, action: "RENEW", term_start: "2026-12-02", status: "PENDING", reason: null, approved_by_name: "Asha HR" },
      { id: 8, employee_id: 40, action: "RENEW", term_start: "2026-11-01", status: "FAILED", reason: "old", approved_by_name: "Old HR" },
      { id: 10, employee_id: 41, action: "CONVERT", term_start: "2026-12-02", status: "FAILED", reason: "The term changed", approved_by_name: "Asha HR" },
    ]);
    const result = await scheduledTermService.listForTerms(manager, ["40", 41, 41, "x", -2]);
    expect(repo.latestForTerms).toHaveBeenCalledWith(1, [40, 41], { sql: "1 = 1", params: [] });
    expect(result).toBeInstanceOf(Map);
    expect(result.get(40)).toEqual({ id: 12, action: "RENEW", termStart: "2026-12-02", status: "PENDING", reason: null, approvedByName: "Asha HR" });
    expect(result.get(41)).toMatchObject({ id: 10, status: "FAILED", reason: "The term changed" });
  });

  it("asks nothing meaningful for no ids", async () => {
    const result = await scheduledTermService.listForTerms(manager, []);
    expect(result.size).toBe(0);
  });
});

describe("scheduledTermService worker marks (System actor, audited in the caller's transaction)", () => {
  const system = { id: null, activeCampusId: 1 };
  const cases = [
    ["markDoneBySystem", "markDone", [41], "SCHEDULED_TERM_DONE", "DONE", () => [9, 41, TX]],
    ["markCancelledBySystem", "markCancelled", ["Term changed before the start date"], "SCHEDULED_TERM_CANCELLED", "CANCELLED", () => [9, { reason: "Term changed before the start date" }, TX]],
    ["markFailedBySystem", "markFailed", ["Some reason"], "SCHEDULED_TERM_FAILED", "FAILED", () => [9, "Some reason", TX]],
  ];
  for (const [method, repoFn, args, eventType, status, repoArgs] of cases) {
    it(`${method}: marks the row and writes one audit event with no actor and fixed text`, async () => {
      repo[repoFn].mockResolvedValue(true);
      await expect(scheduledTermService[method](TX, system, row(), ...args)).resolves.toBe(true);
      expect(repo[repoFn]).toHaveBeenCalledWith(...repoArgs());
      expect(auditService.record).toHaveBeenCalledTimes(1);
      expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: null, campusId: 1, entityType: "employee_scheduled_terms", entityId: 9, eventType, newValues: { employeeId: 40, status } }), TX);
      expect(JSON.stringify(auditService.record.mock.calls)).not.toContain("Some reason");
    });

    it(`${method}: writes no audit event when the guarded mark changed nothing`, async () => {
      repo[repoFn].mockResolvedValue(false);
      await expect(scheduledTermService[method](TX, system, row(), ...args)).resolves.toBe(false);
      expect(auditService.record).not.toHaveBeenCalled();
    });
  }
});
