import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { CLOSED_TREE, OLD_ANNEXE, OLD_WARD, TREE, fakeListScopedDepartments, fakeListScopedDepartmentsOf } from "./department-tree.js";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
// The pool. Only the call-order test below lets the real repository reach it (with a recording fake); every other test mocks the repository.
vi.mock("@/lib/db/mysql", () => ({ db: { execute: vi.fn() } }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/payroll/repositories/payrollPeriodRepository", () => ({
  findDepartment: vi.fn(),
  findPeriodForUpdate: vi.fn(),
  insertLocked: vi.fn(),
  insertEvent: vi.fn(),
  setCancelRequested: vi.fn(),
  deleteOpenable: vi.fn(),
}));
// "Start all" counts the people a department pays before it starts the department.
vi.mock("@/features/payroll/repositories/payrollRunRepository", () => ({ countEmployeesForDepartment: vi.fn() }));
vi.mock("@/features/payroll/services/payrollPrecheckService", () => ({ payrollPrecheckService: { run: vi.fn() } }));
// The department tree of a department scope (payroll's own read), answered by a small fake tree (department-tree.js).
// Payroll reads departments through its own repository (inactive departments included); Team attendance's repository is still stubbed for teamAttendanceCore's import.
vi.mock("@/features/payroll/repositories/payrollDepartmentRepository", () => ({ listScopedDepartments: vi.fn() }));
vi.mock("@/features/attendance/repositories/teamAttendanceRepository", () => ({}));
// teamAttendanceCore (the real arrange() and subtreeIds() are used) imports the month reader; the department tree needs none of it.
vi.mock("@/features/attendance/services/attendanceMonthReader", () => ({}));

const repo = await import("@/features/payroll/repositories/payrollPeriodRepository");
const deptRepo = await import("@/features/payroll/repositories/payrollDepartmentRepository");
const runRepo = await import("@/features/payroll/repositories/payrollRunRepository");
const { logger } = await import("@/lib/logger");
const actualRepo = await vi.importActual("@/features/payroll/repositories/payrollPeriodRepository");
const { db } = await import("@/lib/db/mysql");
const { withTransaction } = await import("@/lib/db/transaction");
const { auditService } = await import("@/services/auditService");
const { payrollPrecheckService } = await import("@/features/payroll/services/payrollPrecheckService");
const { payrollPeriodService } = await import("@/features/payroll/services/payrollPeriodService");
const { campusToday } = await import("@/features/employee/rules/termRules");
const { errors } = await import("@/lib/errors");

const ORG = 3;
const DEPT = 30; // Nursing, a department of ORG
const OTHER_DEPT = 31; // Housekeeping, another department of ORG
const CHILD_DEPT = 32; // ICU, a child department of Nursing
const runner = makeActor({ permissions: ["PAYROLL.RUN"] });
const outsider = makeActor({ permissions: [] });
const input = { departmentId: DEPT, month: "2026-03" };
const period = (patch = {}) => ({ id: 9, campusId: 1, organizationId: ORG, departmentId: DEPT, month: "2026-03", status: "LOCKED", jobState: "DONE", cancelRequested: false, ...patch });
const scopedTo = (scope) => makeActor({ permissions: [], scoped: { "PAYROLL.RUN": scope } });

beforeEach(() => {
  vi.clearAllMocks();
  repo.findDepartment.mockResolvedValue({ id: DEPT, organizationId: ORG, campusId: 1, name: "Nursing" });
  deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartments);
  repo.findPeriodForUpdate.mockResolvedValue(null);
  repo.insertLocked.mockResolvedValue(9);
  payrollPrecheckService.run.mockResolvedValue({ blockers: [], warnings: [] });
});

describe("payrollPeriodService.start", () => {
  it("locks the department's month, writes the STARTED event and one audit row without any amount", async () => {
    await expect(payrollPeriodService.start(runner, input)).resolves.toMatchObject({ periodId: 9 });
    // The start asks for the locking read of the department's other Locked months (a concurrent start of another month must not be missed).
    expect(payrollPrecheckService.run).toHaveBeenCalledWith(TX, { departmentId: DEPT, month: "2026-03", lockOtherMonths: true });
    expect(repo.findPeriodForUpdate).toHaveBeenCalledWith(DEPT, "2026-03", TX);
    expect(repo.insertLocked.mock.invocationCallOrder[0]).toBeLessThan(payrollPrecheckService.run.mock.invocationCallOrder[0]);
    expect(repo.insertLocked).toHaveBeenCalledWith({ campusId: 1, organizationId: ORG, departmentId: DEPT, month: "2026-03", startedBy: runner.id }, TX);
    expect(repo.insertEvent).toHaveBeenCalledWith(expect.objectContaining({ event: "STARTED", month: "2026-03" }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(auditService.record.mock.calls)).not.toMatch(/amount|gross|net|total/i);
    expect(auditService.record.mock.calls[0][1]).toBe(TX);
  });

  it("start and cancel write events carrying the department", async () => {
    await payrollPeriodService.start(runner, input);
    expect(repo.insertEvent).toHaveBeenLastCalledWith({ periodId: 9, campusId: 1, organizationId: ORG, departmentId: DEPT, month: "2026-03", event: "STARTED", actorId: runner.id }, TX);
    expect(auditService.record.mock.calls[0][0].newValues).toEqual({ organizationId: ORG, departmentId: DEPT, month: "2026-03", action: "payroll.period.started" });

    repo.findPeriodForUpdate.mockResolvedValue(period({ jobState: "DONE" }));
    await payrollPeriodService.cancel(runner, { ...input, reason: "Wrong month picked" });
    expect(repo.insertEvent).toHaveBeenLastCalledWith({ periodId: 9, campusId: 1, organizationId: ORG, departmentId: DEPT, month: "2026-03", event: "CANCELLED", actorId: runner.id, reason: "Wrong month picked" }, TX);
    expect(auditService.record.mock.calls[1][0].newValues).toEqual({ organizationId: ORG, departmentId: DEPT, month: "2026-03", action: "payroll.period.cancelled" });
  });

  it("refuses a second start for the same department and month with a conflict and inserts nothing", async () => {
    repo.findPeriodForUpdate.mockResolvedValue(period());
    await expect(payrollPeriodService.start(runner, input)).rejects.toMatchObject({ code: "CONFLICT", message: "A payroll run already exists for this department and month." });
    expect(repo.insertLocked).not.toHaveBeenCalled();
  });

  it("turns a duplicate-key error of a racing start into the same conflict", async () => {
    repo.insertLocked.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(payrollPeriodService.start(runner, input)).rejects.toMatchObject({ code: "CONFLICT", message: "A payroll run already exists for this department and month." });
  });

  it("returns the blocker list and inserts nothing when the pre-check blocks", async () => {
    const blockers = [{ code: "PENDING_LEAVE", label: "Leave applications waiting for a decision", count: 2, href: "/hr/leave/applications" }];
    payrollPrecheckService.run.mockResolvedValue({ blockers, warnings: [] });
    await expect(payrollPeriodService.start(runner, input)).resolves.toMatchObject({ periodId: null, blockers });
    expect(repo.insertLocked).toHaveBeenCalled(); // inserted first, rolled back with the transaction
    expect(repo.insertEvent).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses the current month", async () => {
    await expect(payrollPeriodService.start(runner, { ...input, month: campusToday().slice(0, 7) })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.insertLocked).not.toHaveBeenCalled();
  });

  it("refuses input that names an organization instead of a department", async () => {
    await expect(payrollPeriodService.start(runner, { organizationId: ORG, month: "2026-03" })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.findDepartment).not.toHaveBeenCalled();
    expect(repo.insertLocked).not.toHaveBeenCalled();
  });

  it("succeeds for an actor scoped to the department's organization or to the department itself", async () => {
    await expect(payrollPeriodService.start(scopedTo({ organizationIds: [ORG] }), input)).resolves.toMatchObject({ periodId: 9 });
    await expect(payrollPeriodService.start(scopedTo({ departmentIds: [DEPT] }), input)).resolves.toMatchObject({ periodId: 9 });
  });

  it("start refuses a department outside the actor's scope and audits PERMISSION_DENIED", async () => {
    const elsewhere = scopedTo({ organizationIds: [99] });
    await expect(payrollPeriodService.start(elsewhere, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledTimes(1);
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", entityType: "payroll_periods", entityId: DEPT }));
    expect(repo.findPeriodForUpdate).not.toHaveBeenCalled();
    expect(repo.insertLocked).not.toHaveBeenCalled();
    expect(withTransaction).not.toHaveBeenCalled(); // authorized on the pool, before any transaction; the refusal audit is not tied to one
  });

  it("a Housekeeping-only scope cannot start Nursing, in the same organization", async () => {
    const housekeepingOnly = scopedTo({ departmentIds: [OTHER_DEPT] });
    await expect(payrollPeriodService.start(housekeepingOnly, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED" }));
    expect(repo.insertLocked).not.toHaveBeenCalled();
  });

  // Task 10: a department scope covers the department and its child departments (design-hr-payroll-by-department 4.7). Opening and listing a run are in
  // payroll-review-service.test.js; their refusal carries no audit row (as before this task), the refusal of a start or a cancel does.
  it("a Nursing-scoped actor cannot start, cancel, open or list Housekeeping's run and gets PERMISSION_DENIED audited", async () => {
    repo.findDepartment.mockResolvedValue({ id: OTHER_DEPT, organizationId: ORG, campusId: 1, name: "Housekeeping" });
    const nursingScoped = scopedTo({ departmentIds: [DEPT] });
    await expect(payrollPeriodService.start(nursingScoped, { departmentId: OTHER_DEPT, month: "2026-03" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(payrollPeriodService.cancel(nursingScoped, { departmentId: OTHER_DEPT, month: "2026-03", reason: "Wrong month picked" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledTimes(2);
    for (const [event] of auditService.recordSafe.mock.calls) {
      expect(event).toMatchObject({ actorUserId: nursingScoped.id, eventType: "PERMISSION_DENIED", entityType: "payroll_periods", entityId: OTHER_DEPT });
    }
    expect(withTransaction).not.toHaveBeenCalled();
    expect(repo.findPeriodForUpdate).not.toHaveBeenCalled();
    expect(repo.insertLocked).not.toHaveBeenCalled();
    expect(repo.deleteOpenable).not.toHaveBeenCalled();
  });

  it("a Nursing-scoped actor can start and cancel the run of its child department ICU, the tree being read on the pool before the transaction", async () => {
    repo.findDepartment.mockResolvedValue({ id: CHILD_DEPT, organizationId: ORG, campusId: 1, name: "ICU" });
    const nursingScoped = scopedTo({ departmentIds: [DEPT] });
    await expect(payrollPeriodService.start(nursingScoped, { departmentId: CHILD_DEPT, month: "2026-03" })).resolves.toMatchObject({ periodId: 9 });
    expect(repo.insertLocked).toHaveBeenCalledWith({ campusId: 1, organizationId: ORG, departmentId: CHILD_DEPT, month: "2026-03", startedBy: nursingScoped.id }, TX);
    expect(deptRepo.listScopedDepartments).toHaveBeenCalledTimes(1);
    // Exactly (campus, the department entries): no connection argument, so it is the pool and not the start transaction's connection.
    expect(deptRepo.listScopedDepartments).toHaveBeenCalledWith(1, { all: false, organizationIds: [], departmentIds: [DEPT], self: false });
    expect(deptRepo.listScopedDepartments.mock.invocationCallOrder[0]).toBeLessThan(withTransaction.mock.invocationCallOrder[0]);
    expect(auditService.recordSafe).not.toHaveBeenCalled();

    repo.findPeriodForUpdate.mockResolvedValue(period({ departmentId: CHILD_DEPT, jobState: "DONE" }));
    await expect(payrollPeriodService.cancel(nursingScoped, { departmentId: CHILD_DEPT, month: "2026-03", reason: "Wrong month picked" })).resolves.toEqual({ periodId: 9 });
    expect(repo.deleteOpenable).toHaveBeenCalledWith(9, TX);
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("a department scope does not reach up to the parent, and one whose department is not in the tree covers nothing (audited refusals)", async () => {
    await expect(payrollPeriodService.start(scopedTo({ departmentIds: [CHILD_DEPT] }), input)).rejects.toMatchObject({ code: "FORBIDDEN" }); // ICU scope, Nursing run
    await expect(payrollPeriodService.start(scopedTo({ departmentIds: [999] }), input)).rejects.toMatchObject({ code: "FORBIDDEN" }); // an unknown department (an inactive one is covered: Ruling 14)
    expect(auditService.recordSafe).toHaveBeenCalledTimes(2);
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", entityId: DEPT }));
    expect(repo.insertLocked).not.toHaveBeenCalled();
  });

  it("an inactive scope root still covers itself and its subtree", async () => {
    // Final fix wave Ruling 14 (reverses the Task 10 note): a scope on the inactive Old ward covers Old ward and its inactive annexe, never its parent Nursing.
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartmentsOf(CLOSED_TREE));
    const oldWardScoped = scopedTo({ departmentIds: [OLD_WARD] });
    for (const [id, name] of [[OLD_WARD, "Old ward"], [OLD_ANNEXE, "Old ward annexe"]]) {
      repo.findDepartment.mockResolvedValue({ id, organizationId: ORG, campusId: 1, name });
      await expect(payrollPeriodService.start(oldWardScoped, { departmentId: id, month: "2026-03" })).resolves.toMatchObject({ periodId: 9 });
    }
    expect(repo.insertLocked.mock.calls.map(([entry]) => entry.departmentId)).toEqual([OLD_WARD, OLD_ANNEXE]);
    repo.findDepartment.mockResolvedValue({ id: DEPT, organizationId: ORG, campusId: 1, name: "Nursing" });
    await expect(payrollPeriodService.start(oldWardScoped, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledTimes(1);
  });

  it("reads no department tree for a campus-wide scope, an organization scope, or a scope that names no department", async () => {
    await payrollPeriodService.start(runner, input);
    await payrollPeriodService.start(scopedTo({ organizationIds: [ORG] }), input);
    await payrollPeriodService.start(scopedTo({ organizationIds: [ORG], departmentIds: [OTHER_DEPT] }), input); // the organization already covers it
    await expect(payrollPeriodService.start(scopedTo({ organizationIds: [99] }), input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(deptRepo.listScopedDepartments).not.toHaveBeenCalled();
  });

  it("answers not found for a department of another campus or one that does not exist, before any scope check", async () => {
    repo.findDepartment.mockResolvedValue({ id: DEPT, organizationId: ORG, campusId: 2, name: "Nursing" });
    await expect(payrollPeriodService.start(runner, input)).rejects.toMatchObject({ code: "NOT_FOUND", message: "Department not found." });
    repo.findDepartment.mockResolvedValue(null);
    await expect(payrollPeriodService.start(runner, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(auditService.recordSafe).not.toHaveBeenCalled();
    expect(repo.insertLocked).not.toHaveBeenCalled();
  });

  // Under REPEATABLE READ the first plain (consistent) SELECT of a transaction fixes its read view. The lock insert waits for in-flight writers; the pre-check must
  // read AFTER that, so nothing may read through the transaction's connection with a plain SELECT before insertLocked. This test runs the REAL repository SQL
  // against recording fakes (the pool and the transaction's connection) and pins the order of the statements.
  it("start reads nothing with a plain select before it takes the lock", async () => {
    const log = []; // every statement in order, with the connection it ran on
    const clean = (sql) => sql.replace(/\s+/g, " ").trim();
    const answer = (sql) => {
      if (sql.includes("FROM departments d")) return [[{ id: DEPT, organization_id: ORG, campus_id: 1, name: "Nursing" }]];
      if (sql.startsWith("INSERT INTO payroll_periods ")) return [{ insertId: 9 }];
      return [[]]; // the period key is free; the event insert
    };
    const record = (on) => async (sql) => {
      log.push({ on, sql: clean(sql) });
      return answer(clean(sql));
    };
    const txConn = { execute: vi.fn(record("tx")) };
    db.execute.mockImplementation(record("pool"));
    withTransaction.mockImplementationOnce(async (callback) => {
      log.push({ on: "tx", sql: "BEGIN" });
      return callback(txConn);
    });
    for (const name of ["findDepartment", "findPeriodForUpdate", "insertLocked", "insertEvent"]) repo[name].mockImplementationOnce(actualRepo[name]);
    payrollPrecheckService.run.mockImplementationOnce(async (conn) => {
      log.push({ on: conn === txConn ? "tx" : "pool", sql: "<pre-check: plain reads>" });
      return { blockers: [], warnings: [] };
    });

    await expect(payrollPeriodService.start(runner, input)).resolves.toMatchObject({ periodId: 9 });

    const lockAt = log.findIndex((entry) => entry.sql.startsWith("INSERT INTO payroll_periods "));
    expect(lockAt).toBeGreaterThan(0);
    // The department is read on the POOL, before the transaction begins.
    const departmentAt = log.findIndex((entry) => entry.sql.includes("FROM departments d"));
    expect(log[departmentAt].on).toBe("pool");
    expect(departmentAt).toBeLessThan(log.findIndex((entry) => entry.sql === "BEGIN"));
    // On the transaction's connection, the only statement before the lock insert is the LOCKING read of the period key (FOR UPDATE does not fix the read view).
    const beforeLock = log.slice(0, lockAt).filter((entry) => entry.on === "tx" && entry.sql !== "BEGIN");
    expect(beforeLock).toHaveLength(1);
    expect(beforeLock[0].sql).toMatch(/FROM payroll_periods WHERE department_id = \? AND period_month = \? LIMIT 1 FOR UPDATE$/);
    // After the lock: the pre-check (its plain reads come first now), then the STARTED event.
    expect(log.slice(lockAt + 1).map((entry) => entry.sql)).toEqual(["<pre-check: plain reads>", expect.stringMatching(/^INSERT INTO payroll_period_events /)]);
    expect(log[lockAt + 1].on).toBe("tx");
  });

  it("records the start audit as CREATE", async () => {
    await payrollPeriodService.start(runner, input);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "CREATE" });
  });

  it("turns a deadlock or lock timeout into the friendly conflict", async () => {
    for (const code of ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"]) {
      repo.insertLocked.mockRejectedValueOnce(Object.assign(new Error("db"), { code }));
      await expect(payrollPeriodService.start(runner, input)).rejects.toMatchObject({ code: "CONFLICT", message: "Another change is in progress for this department and month. Please try again." });
    }
  });

  it("is forbidden without PAYROLL.RUN", async () => {
    await expect(payrollPeriodService.start(outsider, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.findDepartment).not.toHaveBeenCalled();
    expect(repo.insertLocked).not.toHaveBeenCalled();
  });
});

// Task 11, "Start all clean departments" (design-hr-payroll-by-department 4.5). The service starts one department at a time through start(); the repository, the
// pre-check and the scoped department read are fakes, so these tests pin who is tried, in what order, and how each outcome is classed. The rows that really
// exist (no row for a department with nobody, the others committed) are proved on MySQL in the integration file.
describe("payrollPeriodService.startMany", () => {
  const PHARMACY = 33; // a department of ORG, with no children
  const month = "2026-03";
  const RADIOLOGY = 34;
  const RECORDS = 35;
  const STORES = 36;
  const names = { [DEPT]: "Nursing", [OTHER_DEPT]: "Housekeeping", [CHILD_DEPT]: "ICU", [PHARMACY]: "Pharmacy", [RADIOLOGY]: "Radiology", [RECORDS]: "Records", [STORES]: "Stores" };
  const row = (id, name, parentId = null) => ({ id, name, parentId, organizationId: ORG, organizationName: "Medicity", depth: 0 });
  // The scoped read answers by name: Housekeeping, Nursing, Pharmacy (all top level), so the batch tries them in that order.
  const THREE = [row(OTHER_DEPT, "Housekeeping"), row(DEPT, "Nursing"), row(PHARMACY, "Pharmacy")];
  // Six top-level departments, tried in this order: Housekeeping, Nursing, Pharmacy, Radiology, Records, Stores.
  const SIX = [...THREE, row(RADIOLOGY, "Radiology"), row(RECORDS, "Records"), row(STORES, "Stores")];
  const SIX_IDS = [OTHER_DEPT, DEPT, PHARMACY, RADIOLOGY, RECORDS, STORES];
  const FAILED = "Something went wrong while starting this department. Nothing was started for it.";
  const NOT_TRIED_IN_A_ROW = "Not tried because several departments failed in a row.";
  const locked = () => repo.insertLocked.mock.calls.map(([entry]) => entry.departmentId); // the departments a lock was inserted for, in order
  const ids = (list) => list.map((entry) => entry.departmentId);
  // A database failure (never an AppError) when a lock is inserted for one of these departments; the message holds SQL that must never reach a screen.
  const failInsertFor = (...failing) =>
    repo.insertLocked.mockImplementation(async ({ departmentId }) => {
      if (failing.includes(departmentId)) throw Object.assign(new Error("Unknown column 'secret_column' in SELECT"), { code: "ER_BAD_FIELD_ERROR" });
      return 1000 + departmentId;
    });
  // Every target is in exactly one of started / blocked / skipped.
  const listedOnce = (result) => [...ids(result.started), ...ids(result.blocked), ...ids(result.skipped)].sort((a, b) => a - b);
  const blockers = [{ code: "PENDING_LEAVE", label: "Leave applications still waiting for a decision", count: 2, href: "/hr/leave/applications" }];

  beforeEach(() => {
    deptRepo.listScopedDepartments.mockImplementation(async () => THREE);
    repo.findDepartment.mockImplementation(async (id) => ({ id, organizationId: ORG, campusId: 1, name: names[id] }));
    repo.insertLocked.mockImplementation(async ({ departmentId }) => 1000 + departmentId);
    runRepo.countEmployeesForDepartment.mockResolvedValue(4);
  });

  it("with Housekeeping blocked, Nursing and Pharmacy are started and Housekeeping is listed with its blockers", async () => {
    payrollPrecheckService.run.mockImplementation(async (conn, { departmentId }) => ({ blockers: departmentId === OTHER_DEPT ? blockers : [], warnings: [] }));
    const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    expect(result).toEqual({
      started: [
        { departmentId: DEPT, periodId: 1000 + DEPT },
        { departmentId: PHARMACY, periodId: 1000 + PHARMACY },
      ],
      blocked: [{ departmentId: OTHER_DEPT, blockers }],
      skipped: [],
    });
    expect(locked()).toEqual([OTHER_DEPT, DEPT, PHARMACY]); // Housekeeping came first and did not hold the other two up
    expect(withTransaction).toHaveBeenCalledTimes(3); // each department is its own transaction
    expect(repo.insertEvent.mock.calls.map(([entry]) => entry.departmentId)).toEqual([DEPT, PHARMACY]); // the blocked one wrote nothing but its rolled-back lock
    expect(auditService.record).toHaveBeenCalledTimes(2); // the audit of each start, nothing else
    expect(JSON.stringify(auditService.record.mock.calls)).not.toMatch(/amount|gross|net|total/i);
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("a department with no employees is skipped and gets no row", async () => {
    runRepo.countEmployeesForDepartment.mockImplementation(async ({ departmentId }) => (departmentId === PHARMACY ? 0 : 4));
    const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    expect(result.skipped).toEqual([{ departmentId: PHARMACY, reason: "Nobody is paid from this department in this month, so there is nothing to run." }]);
    expect(ids(result.started)).toEqual([OTHER_DEPT, DEPT]);
    expect(runRepo.countEmployeesForDepartment).toHaveBeenCalledWith({ departmentId: PHARMACY, month });
    expect(repo.findDepartment).not.toHaveBeenCalledWith(PHARMACY); // start() was never called for it
    expect(locked()).not.toContain(PHARMACY);
    expect(repo.insertEvent.mock.calls.map(([entry]) => entry.departmentId)).not.toContain(PHARMACY);
  });

  it("a failure in one department does not undo the others", async () => {
    // A duplicate start: Nursing already holds the month. Housekeeping (before it) and Pharmacy (after it) still start.
    repo.findPeriodForUpdate.mockImplementation(async (departmentId) => (departmentId === DEPT ? period() : null));
    const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    expect(result).toEqual({
      started: [
        { departmentId: OTHER_DEPT, periodId: 1000 + OTHER_DEPT },
        { departmentId: PHARMACY, periodId: 1000 + PHARMACY },
      ],
      blocked: [],
      skipped: [{ departmentId: DEPT, reason: "A payroll run already exists for this department and month." }],
    });
    expect(locked()).toEqual([OTHER_DEPT, PHARMACY]); // no second lock for Nursing
    expect(repo.insertEvent.mock.calls.map(([entry]) => entry.departmentId)).toEqual([OTHER_DEPT, PHARMACY]);
    expect(result.failed).toBeUndefined();
    expect(logger.error).not.toHaveBeenCalled(); // an expected conflict is not an error of the system
  });

  it("a duplicate-key race or a deadlock in one department is listed with the friendly sentence and the rest still start", async () => {
    repo.insertLocked.mockImplementation(async ({ departmentId }) => {
      if (departmentId === OTHER_DEPT) throw Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" });
      if (departmentId === DEPT) throw Object.assign(new Error("db"), { code: "ER_LOCK_DEADLOCK" });
      return 1000 + departmentId;
    });
    const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    expect(result.skipped).toEqual([
      { departmentId: OTHER_DEPT, reason: "A payroll run already exists for this department and month." },
      { departmentId: DEPT, reason: "Another change is in progress for this department and month. Please try again." },
    ]);
    expect(result.started).toEqual([{ departmentId: PHARMACY, periodId: 1000 + PHARMACY }]);
  });

  it("an unexpected failure in one department is reported and the others are still started", async () => {
    failInsertFor(DEPT); // Nursing fails; Housekeeping before it and Pharmacy after it are started
    const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    expect(result.started).toEqual([
      { departmentId: OTHER_DEPT, periodId: 1000 + OTHER_DEPT },
      { departmentId: PHARMACY, periodId: 1000 + PHARMACY },
    ]);
    expect(result.blocked).toEqual([]);
    expect(result.failed).toEqual([{ departmentId: DEPT, reason: FAILED }]); // the extra signal, present only because something unexpected happened
    expect(result.skipped).toEqual([{ departmentId: DEPT, reason: FAILED }]); // and the failed department is in the three lists too
    expect(result.notTried).toBeUndefined(); // the batch was not stopped
    expect(JSON.stringify(result)).not.toMatch(/secret_column|ER_BAD_FIELD|SELECT/); // nothing of the database reaches the screen
    expect(locked()).toEqual([OTHER_DEPT, DEPT, PHARMACY]); // Pharmacy WAS tried after the failure
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith("Payroll start all: a department could not be started", expect.objectContaining({ departmentId: DEPT, month, error: expect.any(Error) }));
  });

  it("after three failures in a row the batch stops and the rest are listed as not tried", async () => {
    deptRepo.listScopedDepartments.mockImplementation(async () => SIX);
    failInsertFor(DEPT, PHARMACY, RADIOLOGY); // Housekeeping starts, then Nursing, Pharmacy and Radiology fail in a row
    const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    expect(result.started).toEqual([{ departmentId: OTHER_DEPT, periodId: 1000 + OTHER_DEPT }]); // committed before the failures, still started
    expect(result.failed).toEqual([
      { departmentId: DEPT, reason: FAILED },
      { departmentId: PHARMACY, reason: FAILED },
      { departmentId: RADIOLOGY, reason: FAILED },
    ]);
    expect(result.notTried).toEqual([RECORDS, STORES]);
    expect(result.skipped).toEqual([
      { departmentId: DEPT, reason: FAILED },
      { departmentId: PHARMACY, reason: FAILED },
      { departmentId: RADIOLOGY, reason: FAILED },
      { departmentId: RECORDS, reason: NOT_TRIED_IN_A_ROW },
      { departmentId: STORES, reason: NOT_TRIED_IN_A_ROW },
    ]);
    expect(locked()).toEqual([OTHER_DEPT, DEPT, PHARMACY, RADIOLOGY]); // Records and Stores were not touched at all
    expect(runRepo.countEmployeesForDepartment).not.toHaveBeenCalledWith(expect.objectContaining({ departmentId: RECORDS }));
    expect(runRepo.countEmployeesForDepartment).not.toHaveBeenCalledWith(expect.objectContaining({ departmentId: STORES }));
    expect(logger.error).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(result)).not.toMatch(/secret_column|ER_BAD_FIELD|SELECT/);
  });

  it("failures that are not in a row do not stop the batch", async () => {
    deptRepo.listScopedDepartments.mockImplementation(async () => SIX);
    failInsertFor(DEPT, PHARMACY, RECORDS); // two failures, a success (Radiology) that resets the count, a third failure, a last success
    const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    expect(ids(result.started)).toEqual([OTHER_DEPT, RADIOLOGY, STORES]);
    expect(ids(result.failed)).toEqual([DEPT, PHARMACY, RECORDS]);
    expect(result.notTried).toBeUndefined();
    expect(locked()).toEqual(SIX_IDS); // every department was tried
    expect(listedOnce(result)).toEqual([...SIX_IDS].sort((a, b) => a - b));
  });

  it("every target is in exactly one list even after an unexpected failure", async () => {
    deptRepo.listScopedDepartments.mockImplementation(async () => SIX);
    const everyId = [...SIX_IDS].sort((a, b) => a - b);
    // One of each outcome: Housekeeping blocked, Nursing has nobody to pay, Pharmacy fails unexpectedly, Radiology already holds the month, Records and Stores start.
    payrollPrecheckService.run.mockImplementation(async (conn, { departmentId }) => ({ blockers: departmentId === OTHER_DEPT ? blockers : [], warnings: [] }));
    runRepo.countEmployeesForDepartment.mockImplementation(async ({ departmentId }) => (departmentId === DEPT ? 0 : 4));
    repo.findPeriodForUpdate.mockImplementation(async (departmentId) => (departmentId === RADIOLOGY ? period({ departmentId: RADIOLOGY }) : null));
    failInsertFor(PHARMACY);
    const mixed = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    expect(ids(mixed.started)).toEqual([RECORDS, STORES]);
    expect(ids(mixed.blocked)).toEqual([OTHER_DEPT]);
    expect(ids(mixed.failed)).toEqual([PHARMACY]);
    expect(listedOnce(mixed)).toEqual(everyId); // six targets, six entries, none twice, none missing

    // The batch stops after three failures in a row: the three that failed and the two never tried are in skipped, nothing is missing.
    runRepo.countEmployeesForDepartment.mockResolvedValue(4);
    repo.findPeriodForUpdate.mockResolvedValue(null);
    failInsertFor(DEPT, PHARMACY, RADIOLOGY);
    const stopped = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    expect(ids(stopped.blocked)).toEqual([OTHER_DEPT]); // Housekeeping is still blocked by its pre-check, before the failures
    expect(stopped.notTried).toEqual([RECORDS, STORES]);
    expect(listedOnce(stopped)).toEqual(everyId);
  });

  it("a refusal that is not a conflict is reported with its own plain message and the batch goes on", async () => {
    repo.insertLocked.mockImplementation(async ({ departmentId }) => {
      if (departmentId === DEPT) throw errors.validation("Something specific is wrong with this department.");
      return 1000 + departmentId;
    });
    const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    expect(ids(result.started)).toEqual([OTHER_DEPT, PHARMACY]);
    expect(result.failed).toEqual([{ departmentId: DEPT, reason: "Something specific is wrong with this department." }]);
    expect(result.skipped).toEqual([{ departmentId: DEPT, reason: "Something specific is wrong with this department." }]);
  });

  it("a business refusal other than a conflict or a missing department (the right was taken away mid-run) also stops the batch, with its own plain message", async () => {
    // A permission refusal (FORBIDDEN, UNAUTHENTICATED) is systemic: it would repeat for every department, so the batch stops at once.
    for (const refusal of [errors.forbidden(), errors.unauthenticated()]) {
      repo.findDepartment.mockImplementation(async (id) => {
        if (id === DEPT) throw refusal;
        return { id, organizationId: ORG, campusId: 1, name: names[id] };
      });
      const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
      expect(ids(result.started)).toEqual([OTHER_DEPT]);
      expect(result.failed).toEqual([{ departmentId: DEPT, reason: refusal.message }]);
      expect(result.notTried).toEqual([PHARMACY]);
      expect(result.skipped).toEqual([
        { departmentId: DEPT, reason: refusal.message },
        { departmentId: PHARMACY, reason: "Not tried because an earlier department failed." },
      ]);
      expect(listedOnce(result)).toEqual([DEPT, OTHER_DEPT, PHARMACY].sort((a, b) => a - b));
    }
  });

  it("a department that has just gone (not found) is listed as skipped and the rest still start", async () => {
    repo.findDepartment.mockImplementation(async (id) => (id === DEPT ? null : { id, organizationId: ORG, campusId: 1, name: names[id] }));
    const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    expect(result.skipped).toEqual([{ departmentId: DEPT, reason: "Department not found." }]);
    expect(ids(result.started)).toEqual([OTHER_DEPT, PHARMACY]);
    expect(result.failed).toBeUndefined();
  });

  it("only departments in the actor's scope are touched", async () => {
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartments); // answers what the real SQL does for a scope
    const nursingScoped = scopedTo({ departmentIds: [DEPT] });
    const result = await payrollPeriodService.startMany(nursingScoped, { organizationId: ORG, month });
    expect(ids(result.started)).toEqual([DEPT, CHILD_DEPT]); // Nursing and its child ICU, depth-first
    expect(result).toMatchObject({ blocked: [], skipped: [] });
    expect(deptRepo.listScopedDepartments).toHaveBeenNthCalledWith(1, 1, { all: false, organizationIds: [], departmentIds: [DEPT], self: false });
    // Housekeeping is not a target: not counted, not read, not locked, not audited as a denial, not reported.
    expect(runRepo.countEmployeesForDepartment).not.toHaveBeenCalledWith(expect.objectContaining({ departmentId: OTHER_DEPT }));
    expect(repo.findDepartment).not.toHaveBeenCalledWith(OTHER_DEPT);
    expect(locked()).toEqual([DEPT, CHILD_DEPT]);
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("rows left over from a wider scoped read are dropped by the same scope rule the screen uses", async () => {
    deptRepo.listScopedDepartments.mockImplementation(async () => TREE); // Nursing, Housekeeping, ICU although the scope covers Nursing and ICU only
    const result = await payrollPeriodService.startMany(scopedTo({ departmentIds: [DEPT] }), { organizationId: ORG, month });
    expect(ids(result.started)).toEqual([DEPT, CHILD_DEPT]);
    expect(locked()).toEqual([DEPT, CHILD_DEPT]);
    expect(repo.findDepartment).not.toHaveBeenCalledWith(OTHER_DEPT);
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("a department the caller names outside the scope, or in another organization, is not a target and is not audited as a denial", async () => {
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartments);
    const nursingScoped = scopedTo({ departmentIds: [DEPT] });
    await expect(payrollPeriodService.startMany(nursingScoped, { organizationId: ORG, departmentId: OTHER_DEPT, month })).resolves.toEqual({ started: [], blocked: [], skipped: [] });
    await expect(payrollPeriodService.startMany(runner, { organizationId: ORG + 1, departmentId: DEPT, month })).resolves.toEqual({ started: [], blocked: [], skipped: [] });
    expect(withTransaction).not.toHaveBeenCalled();
    expect(repo.findDepartment).not.toHaveBeenCalled();
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("an actor with PAYROLL.RUN only in another organization gets empty lists and nothing is touched", async () => {
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartments);
    await expect(payrollPeriodService.startMany(scopedTo({ organizationIds: [99] }), { organizationId: ORG, month })).resolves.toEqual({ started: [], blocked: [], skipped: [] });
    expect(runRepo.countEmployeesForDepartment).not.toHaveBeenCalled();
    expect(repo.insertLocked).not.toHaveBeenCalled();
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("includeChildren starts the department and its children, not its siblings", async () => {
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartments);
    const orgScoped = scopedTo({ organizationIds: [ORG] }); // the whole organization is in scope: Nursing, ICU and Housekeeping
    const result = await payrollPeriodService.startMany(orgScoped, { organizationId: ORG, departmentId: DEPT, includeChildren: true, month });
    expect(ids(result.started)).toEqual([DEPT, CHILD_DEPT]);
    expect(locked()).toEqual([DEPT, CHILD_DEPT]); // Housekeeping, a sibling of Nursing, was not touched
    expect(repo.findDepartment).not.toHaveBeenCalledWith(OTHER_DEPT);
    expect(runRepo.countEmployeesForDepartment).not.toHaveBeenCalledWith(expect.objectContaining({ departmentId: OTHER_DEPT }));
  });

  it("without includeChildren only the chosen department is started, and a child alone has no children to add", async () => {
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartments);
    const orgScoped = scopedTo({ organizationIds: [ORG] });
    const alone = await payrollPeriodService.startMany(orgScoped, { organizationId: ORG, departmentId: DEPT, month });
    expect(ids(alone.started)).toEqual([DEPT]);
    const child = await payrollPeriodService.startMany(orgScoped, { organizationId: ORG, departmentId: CHILD_DEPT, includeChildren: true, month });
    expect(ids(child.started)).toEqual([CHILD_DEPT]);
    expect(locked()).toEqual([DEPT, CHILD_DEPT]);
  });

  // Final fix wave Ruling 14: payroll's department read includes inactive departments (CLOSED_TREE: Old ward and its annexe under Nursing, both inactive).
  // A department closed at the end of the month still pays that month, so it is a target while it pays someone.
  const paysIn = (counts) => runRepo.countEmployeesForDepartment.mockImplementation(async ({ departmentId }) => counts[departmentId] ?? 4);

  it("an inactive department that pays people is listed and can be started", async () => {
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartmentsOf(CLOSED_TREE));
    repo.findDepartment.mockImplementation(async (id) => ({ id, organizationId: ORG, campusId: 1, name: String(id) }));
    paysIn({ [OLD_WARD]: 2, [OLD_ANNEXE]: 1 });
    const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    // Depth-first: Housekeeping, Nursing, ICU, Old ward, Old ward annexe; the two inactive ones are started like any other.
    expect(ids(result.started)).toEqual([OTHER_DEPT, DEPT, CHILD_DEPT, OLD_WARD, OLD_ANNEXE]);
    expect(result).toMatchObject({ blocked: [], skipped: [] });
    expect(locked()).toEqual([OTHER_DEPT, DEPT, CHILD_DEPT, OLD_WARD, OLD_ANNEXE]);

    // A single start of the inactive department, by an actor whose scope is on it, works too.
    vi.clearAllMocks();
    repo.findDepartment.mockResolvedValue({ id: OLD_WARD, organizationId: ORG, campusId: 1, name: "Old ward" });
    repo.insertLocked.mockResolvedValue(9);
    payrollPrecheckService.run.mockResolvedValue({ blockers: [], warnings: [] });
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartmentsOf(CLOSED_TREE));
    await expect(payrollPeriodService.start(scopedTo({ departmentIds: [DEPT] }), { departmentId: OLD_WARD, month })).resolves.toMatchObject({ periodId: 9 });
    expect(repo.insertLocked).toHaveBeenCalledWith(expect.objectContaining({ departmentId: OLD_WARD }), TX);
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("an inactive department with nobody to pay is not listed and not a Start all target", async () => {
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartmentsOf(CLOSED_TREE));
    repo.findDepartment.mockImplementation(async (id) => ({ id, organizationId: ORG, campusId: 1, name: String(id) }));
    paysIn({ [OLD_WARD]: 0, [OLD_ANNEXE]: 3 });
    const result = await payrollPeriodService.startMany(runner, { organizationId: ORG, month });
    // Old ward pays nobody: it is not a target, so it is in none of the three lists (not even skipped); every target is in exactly one.
    expect(ids(result.started)).toEqual([OTHER_DEPT, DEPT, CHILD_DEPT, OLD_ANNEXE]);
    expect(listedOnce(result)).toEqual([OTHER_DEPT, DEPT, CHILD_DEPT, OLD_ANNEXE].sort((a, b) => a - b));
    expect(result.failed).toBeUndefined();
    expect(repo.findDepartment).not.toHaveBeenCalledWith(OLD_WARD);
    expect(locked()).not.toContain(OLD_WARD);
    // It was counted once, to decide (never started); an ACTIVE department is not counted while the targets are chosen, only once in its own start.
    expect(runRepo.countEmployeesForDepartment.mock.calls.filter(([arg]) => arg.departmentId === OLD_WARD)).toHaveLength(1);
    expect(runRepo.countEmployeesForDepartment.mock.calls.filter(([arg]) => arg.departmentId === DEPT)).toHaveLength(1);

    // With includeChildren on Nursing the same rule holds: the idle inactive ward is dropped, its paying annexe below it is still a target.
    vi.clearAllMocks();
    deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartmentsOf(CLOSED_TREE));
    repo.findDepartment.mockImplementation(async (id) => ({ id, organizationId: ORG, campusId: 1, name: String(id) }));
    repo.insertLocked.mockImplementation(async ({ departmentId }) => 1000 + departmentId);
    payrollPrecheckService.run.mockResolvedValue({ blockers: [], warnings: [] });
    paysIn({ [OLD_WARD]: 0, [OLD_ANNEXE]: 3 });
    const subtree = await payrollPeriodService.startMany(runner, { organizationId: ORG, departmentId: DEPT, includeChildren: true, month });
    expect(ids(subtree.started)).toEqual([DEPT, CHILD_DEPT, OLD_ANNEXE]);
    expect(subtree.skipped).toEqual([]);
  });

  it("is forbidden without PAYROLL.RUN and refuses the current month, a missing organization and a month that is not a month", async () => {
    await expect(payrollPeriodService.startMany(outsider, { organizationId: ORG, month })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(payrollPeriodService.startMany(runner, { organizationId: ORG, month: campusToday().slice(0, 7) })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(payrollPeriodService.startMany(runner, { organizationId: ORG, month: "2026-13" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(payrollPeriodService.startMany(runner, { month })).rejects.toMatchObject({ name: "ZodError" });
    expect(deptRepo.listScopedDepartments).not.toHaveBeenCalled();
    expect(repo.insertLocked).not.toHaveBeenCalled();
  });
});

describe("payrollPeriodService.cancel", () => {
  const cancelInput = { departmentId: DEPT, month: "2026-03", reason: "Wrong month picked" };

  it("deletes a period whose job is not running, in the same transaction, with a CANCELLED event and audit", async () => {
    repo.findPeriodForUpdate.mockResolvedValue(period({ jobState: "DONE" }));
    await expect(payrollPeriodService.cancel(runner, cancelInput)).resolves.toEqual({ periodId: 9 });
    expect(repo.findPeriodForUpdate).toHaveBeenCalledWith(DEPT, "2026-03", TX);
    expect(repo.setCancelRequested).toHaveBeenCalledWith(9, TX);
    expect(repo.deleteOpenable).toHaveBeenCalledWith(9, TX);
    expect(repo.insertEvent).toHaveBeenCalledWith(expect.objectContaining({ event: "CANCELLED", departmentId: DEPT, reason: "Wrong month picked" }), TX);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "DELETE" });
    expect(JSON.stringify(auditService.record.mock.calls)).not.toMatch(/amount|gross|net|total/i);
  });

  it("authorizes before the transaction opens and takes the locking read of the period first", async () => {
    repo.findPeriodForUpdate.mockResolvedValue(period({ jobState: "DONE" }));
    await payrollPeriodService.cancel(runner, cancelInput);
    expect(repo.findDepartment).toHaveBeenCalledWith(DEPT); // the pool, no transaction connection
    expect(repo.findDepartment.mock.invocationCallOrder[0]).toBeLessThan(withTransaction.mock.invocationCallOrder[0]);
    expect(repo.findDepartment.mock.invocationCallOrder[0]).toBeLessThan(repo.findPeriodForUpdate.mock.invocationCallOrder[0]);
  });

  it("only asks a running job to stop; the job deletes at its next chunk", async () => {
    repo.findPeriodForUpdate.mockResolvedValue(period({ jobState: "RUNNING" }));
    await payrollPeriodService.cancel(runner, cancelInput);
    expect(repo.setCancelRequested).toHaveBeenCalledWith(9, TX);
    expect(repo.deleteOpenable).not.toHaveBeenCalled();
    expect(repo.insertEvent).toHaveBeenCalledWith(expect.objectContaining({ event: "CANCELLED", periodId: 9, departmentId: DEPT, reason: "Wrong month picked" }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "UPDATE", entityId: 9 });
  });

  it("does not write a second CANCELLED event when a cancel is already requested", async () => {
    repo.findPeriodForUpdate.mockResolvedValue(period({ jobState: "RUNNING", cancelRequested: true }));
    await expect(payrollPeriodService.cancel(runner, cancelInput)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.insertEvent).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a FINALISED month", async () => {
    repo.findPeriodForUpdate.mockResolvedValue(period({ status: "FINALISED" }));
    await expect(payrollPeriodService.cancel(runner, cancelInput)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.deleteOpenable).not.toHaveBeenCalled();
  });

  it("answers a conflict when the department has no run for the month", async () => {
    await expect(payrollPeriodService.cancel(runner, cancelInput)).rejects.toMatchObject({ code: "CONFLICT", message: "There is no payroll run for this department and month." });
    expect(repo.deleteOpenable).not.toHaveBeenCalled();
  });

  it("refuses a department outside the actor's scope (audited) and one of another campus", async () => {
    repo.findPeriodForUpdate.mockResolvedValue(period());
    await expect(payrollPeriodService.cancel(scopedTo({ departmentIds: [OTHER_DEPT] }), cancelInput)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", entityId: DEPT }));
    repo.findDepartment.mockResolvedValue({ id: DEPT, organizationId: ORG, campusId: 2, name: "Nursing" });
    await expect(payrollPeriodService.cancel(runner, cancelInput)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(repo.findPeriodForUpdate).not.toHaveBeenCalled();
    expect(repo.deleteOpenable).not.toHaveBeenCalled();
  });

  it("requires a reason of 3 to 200 characters and a department", async () => {
    await expect(payrollPeriodService.cancel(runner, { ...cancelInput, reason: "x" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(payrollPeriodService.cancel(runner, { organizationId: ORG, month: "2026-03", reason: "Wrong month picked" })).rejects.toMatchObject({ name: "ZodError" });
  });
});

describe("payrollPeriodService.finalise", () => {
  it("always refuses while finalise is switched off", async () => {
    await expect(payrollPeriodService.finalise(runner, {})).rejects.toThrow("Finalise is available after the statutory deductions are built.");
  });
});
