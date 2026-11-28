import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction } from "../../../../test-support/actors.js";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/payroll/repositories/payrollPeriodRepository", () => ({
  claimNextForUpdate: vi.fn(),
  findPeriodByIdForUpdate: vi.fn(),
  setJobRunning: vi.fn(),
  setJobProgress: vi.fn(),
  setJobDone: vi.fn(),
  setJobFailed: vi.fn(),
  deleteOpenable: vi.fn(),
  requeueRunning: vi.fn(),
}));
vi.mock("@/features/payroll/repositories/payrollRunRepository", () => ({
  countEmployeesForDepartment: vi.fn(),
  lastEmployeeIdOfPeriod: vi.fn(),
  listEmployeesForDepartment: vi.fn(),
  insertLine: vi.fn(),
  insertItems: vi.fn(),
  countLinesOfPeriod: vi.fn(),
}));
vi.mock("@/features/payroll/services/payrollCalcService", () => ({ payrollCalcService: { calculateEmployees: vi.fn() } }));

const periodRepo = await import("@/features/payroll/repositories/payrollPeriodRepository");
const runRepo = await import("@/features/payroll/repositories/payrollRunRepository");
const { payrollCalcService } = await import("@/features/payroll/services/payrollCalcService");
const { auditService } = await import("@/services/auditService");
const { errors } = await import("@/lib/errors");
const { CHUNK_SIZE } = await import("@/features/payroll/constants/payroll-constants");
const { payrollRunJob } = await import("@/features/payroll/services/payrollRunJob");

// An in-memory payroll_periods row + payroll_run_lines, behind the fake repositories (the SQL is covered by the integration test).
let store;
const EMPLOYEE_COUNT = 250;

const STARTED_AT = "2026-04-02 05:30:00"; // payroll_periods.started_at as the repository reads it (UTC text)
const periodRow = (patch = {}) => ({ id: 7, campusId: 1, organizationId: 3, departmentId: 30, month: "2026-03", status: "LOCKED", startedAt: STARTED_AT, jobState: "QUEUED", employeesTotal: 0, employeesDone: 0, jobError: null, cancelRequested: false, ...patch });

function freshStore(patch = {}) {
  return {
    period: periodRow(patch),
    extra: null, // an optional second period (id 8): see the queue test
    lines: new Map(), // period 7: employeeId -> line
    extraLines: new Map(), // period 8
    items: [],
    heldElsewhere: false, // another transaction holds period 7's row: SKIP LOCKED passes over it
    employees: Array.from({ length: EMPLOYEE_COUNT }, (_, i) => ({ employeeId: i + 1, employmentId: 1000 + i, campusId: 1, status: "ACTIVE" })),
  };
}
const periodOf = (id) => [store.period, store.extra].find((p) => p?.id === id) ?? null;
const linesOf = (id) => (id === 8 ? store.extraLines : store.lines);
const runnable = (p) => p.status === "LOCKED" && (["QUEUED", "RUNNING"].includes(p.jobState) || p.cancelRequested);

function wire() {
  periodRepo.claimNextForUpdate.mockImplementation(async () => {
    const candidates = [store.heldElsewhere ? null : store.period, store.extra].filter((p) => p && runnable(p));
    return candidates[0] ? { ...candidates[0] } : null;
  });
  periodRepo.findPeriodByIdForUpdate.mockImplementation(async (id) => (periodOf(id) ? { ...periodOf(id) } : null));
  periodRepo.setJobRunning.mockImplementation(async (id, total) => Object.assign(periodOf(id), { jobState: "RUNNING", employeesTotal: total, jobError: null }));
  periodRepo.setJobProgress.mockImplementation(async (id, done) => Object.assign(periodOf(id), { employeesDone: done }));
  periodRepo.setJobDone.mockImplementation(async (id, done) => Object.assign(periodOf(id), { jobState: "DONE", employeesDone: done }));
  periodRepo.setJobFailed.mockImplementation(async (id, error) => {
    const p = periodOf(id);
    if (!p || !["QUEUED", "RUNNING"].includes(p.jobState) || p.cancelRequested) return 0;
    Object.assign(p, { jobState: "FAILED", jobError: error });
    return 1;
  });
  periodRepo.deleteOpenable.mockImplementation(async (id) => {
    linesOf(id).clear();
    if (id === 8) store.extra = null;
    else {
      store.items = [];
      store.period = null;
    }
  });
  periodRepo.requeueRunning.mockImplementation(async () => {
    if (store.period?.jobState !== "RUNNING") return 0;
    store.period.jobState = "QUEUED";
    return 1;
  });
  runRepo.countEmployeesForDepartment.mockImplementation(async () => store.employees.length);
  runRepo.lastEmployeeIdOfPeriod.mockImplementation(async (id) => Math.max(0, ...linesOf(id).keys()));
  runRepo.listEmployeesForDepartment.mockImplementation(async ({ afterEmployeeId, limit }) => store.employees.filter((e) => e.employeeId > afterEmployeeId).slice(0, limit));
  runRepo.insertLine.mockImplementation(async (line) => {
    const lines = linesOf(line.periodId);
    if (lines.has(line.employeeId)) return null; // UNIQUE (period_id, employee_id)
    lines.set(line.employeeId, line);
    return line.employeeId + 50_000;
  });
  runRepo.insertItems.mockImplementation(async (lineId, items) => store.items.push(...items.map((item) => ({ lineId, ...item }))));
  runRepo.countLinesOfPeriod.mockImplementation(async (id) => linesOf(id).size);
  payrollCalcService.calculateEmployees.mockImplementation(async ({ employees }) =>
    employees.map((e) => ({
      line: { employeeId: e.employeeId, employmentId: e.employmentId, assignmentId: null, daysInPeriod: 31, paidDays: 31, lopDays: 0, gross: "1000.00", deductions: "0.00", net: "1000.00", status: "OK", note: null },
      items: [{ payHeadId: 1, headName: "Basic", kind: "EARNING", amount: "1000.00" }],
    })),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  store = freshStore();
  wire();
});

describe("payrollRunJob.runNext", () => {
  it("does nothing when no period is waiting", async () => {
    store.period = null;
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: false });
    expect(payrollCalcService.calculateEmployees).not.toHaveBeenCalled();
  });

  it("works 250 employees in three chunks: done 100, 200, then 250 and DONE; employees_total set on the first claim", async () => {
    expect(CHUNK_SIZE).toBe(100);
    const seen = [];
    for (let i = 0; i < 3; i += 1) {
      await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
      seen.push([store.period.employeesDone, store.period.jobState]);
    }
    expect(seen).toEqual([[100, "RUNNING"], [200, "RUNNING"], [250, "DONE"]]);
    expect(store.period.employeesTotal).toBe(250);
    expect(periodRepo.setJobRunning).toHaveBeenCalledTimes(1);
    expect(store.lines.size).toBe(250);
    expect(store.items).toHaveLength(250);
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: false });
    expect(payrollCalcService.calculateEmployees).toHaveBeenCalledTimes(3);
    // keyset chunks: after 0, 100, 200
    expect(runRepo.listEmployeesForDepartment.mock.calls.map(([args]) => args.afterEmployeeId)).toEqual([0, 100, 200]);
    expect(runRepo.listEmployeesForDepartment.mock.calls.every(([args, conn]) => args.limit === CHUNK_SIZE && conn === TX)).toBe(true);
  });

  it("writes the lines, the items and the progress of a chunk in one transaction, and the audit rows carry no amount", async () => {
    store.employees = store.employees.slice(0, 40); // one short chunk: last one
    await payrollRunJob.runNext();
    expect(runRepo.insertLine.mock.calls.every(([line, conn]) => conn === TX && line.periodId === 7)).toBe(true);
    expect(runRepo.insertItems.mock.calls.every((call) => call[2] === TX)).toBe(true);
    expect(store.period).toMatchObject({ jobState: "DONE", employeesDone: 40 });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: null, eventType: "UPDATE", entityId: 7 }), TX);
    expect(JSON.stringify(auditService.record.mock.calls)).not.toMatch(/amount|gross|net|1000/i);
  });

  it("the job writes one line per paying person and stores departmentId in its audit", async () => {
    store.employees = store.employees.slice(0, 40);
    await payrollRunJob.runNext();
    // The department's paying people are counted and listed by the period's department, and calculated for it and its organization.
    expect(runRepo.countEmployeesForDepartment).toHaveBeenCalledWith({ departmentId: 30, month: "2026-03" }, TX);
    expect(runRepo.listEmployeesForDepartment).toHaveBeenCalledWith({ departmentId: 30, month: "2026-03", afterEmployeeId: 0, limit: CHUNK_SIZE }, TX);
    expect(payrollCalcService.calculateEmployees.mock.calls[0][0]).toMatchObject({ month: "2026-03", departmentId: 30, organizationId: 3 });
    expect(store.lines.size).toBe(40);
    expect(runRepo.insertLine).toHaveBeenCalledTimes(40);
    expect(new Set(runRepo.insertLine.mock.calls.map(([line]) => line.employeeId)).size).toBe(40);
    // The DONE audit row names the department, the organization and the month, never an amount.
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: 7, newValues: { departmentId: 30, organizationId: 3, month: "2026-03", action: "payroll.run.done" } }),
      TX,
    );
  });

  it("the failed and removed audit rows also carry the department", async () => {
    payrollCalcService.calculateEmployees.mockRejectedValueOnce(new Error("boom"));
    await payrollRunJob.runNext();
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: expect.objectContaining({ departmentId: 30, action: "payroll.run.failed" }) }), TX);
    store = freshStore({ jobState: "RUNNING", cancelRequested: true });
    await payrollRunJob.runNext();
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: expect.objectContaining({ departmentId: 30, action: "payroll.run.removed" }) }), TX);
  });

  it("finishes an exact multiple of the chunk size with a final empty step", async () => {
    store.employees = store.employees.slice(0, 200);
    await payrollRunJob.runNext();
    await payrollRunJob.runNext();
    expect(store.period).toMatchObject({ jobState: "RUNNING", employeesDone: 200 });
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
    expect(store.period).toMatchObject({ jobState: "DONE", employeesDone: 200 });
    expect(payrollCalcService.calculateEmployees).toHaveBeenCalledTimes(2);
  });

  it("cancel requested after chunk one: the next step removes the period (items, lines, row) before calculating anything", async () => {
    await payrollRunJob.runNext();
    expect(store.lines.size).toBe(100);
    store.period.cancelRequested = true; // what payrollPeriodService.cancel does for a RUNNING job
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
    expect(store.period).toBeNull();
    expect(store.lines.size).toBe(0);
    expect(store.items).toHaveLength(0);
    expect(payrollCalcService.calculateEmployees).toHaveBeenCalledTimes(1);
    expect(periodRepo.deleteOpenable).toHaveBeenCalledWith(7, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "DELETE", entityId: 7, actorUserId: null }), TX);
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: false });
  });

  it("cancel requested while a chunk is being calculated: the write step removes the period and stores none of that chunk", async () => {
    await payrollRunJob.runNext();
    payrollCalcService.calculateEmployees.mockImplementationOnce(async ({ employees }) => {
      store.period.cancelRequested = true; // HR pressed Cancel mid-chunk
      return employees.map((e) => ({ line: { employeeId: e.employeeId, employmentId: e.employmentId, gross: "1.00", deductions: "0.00", net: "1.00", status: "OK" }, items: [] }));
    });
    await payrollRunJob.runNext();
    expect(store.period).toBeNull();
    expect(store.lines.size).toBe(0);
    expect(runRepo.insertLine).toHaveBeenCalledTimes(100); // only chunk one's
  });

  it("does nothing on a RUNNING row another transaction holds (SKIP LOCKED)", async () => {
    store.period.jobState = "RUNNING";
    store.heldElsewhere = true;
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: false });
    expect(payrollCalcService.calculateEmployees).not.toHaveBeenCalled();
    expect(runRepo.insertLine).not.toHaveBeenCalled();
    expect(periodRepo.setJobRunning).not.toHaveBeenCalled();
  });

  it("restart with 100 lines present: requeued, continues at employee 101 and ends with 250 lines, not 350", async () => {
    store.period.jobState = "RUNNING";
    for (const e of store.employees.slice(0, 100)) store.lines.set(e.employeeId, { employeeId: e.employeeId });
    await expect(payrollRunJob.requeueInterrupted()).resolves.toBe(1);
    expect(store.period.jobState).toBe("QUEUED");
    await payrollRunJob.runNext();
    expect(payrollCalcService.calculateEmployees.mock.calls[0][0].employees[0].employeeId).toBe(101);
    expect(store.period).toMatchObject({ jobState: "RUNNING", employeesDone: 200, employeesTotal: 250 });
    await payrollRunJob.runNext();
    expect(store.period).toMatchObject({ jobState: "DONE", employeesDone: 250 });
    expect(store.lines.size).toBe(250);
    expect(runRepo.insertLine).toHaveBeenCalledTimes(150);
  });

  it("a repeated chunk (lines already stored) stores nothing twice and counts the stored lines", async () => {
    await payrollRunJob.runNext();
    runRepo.lastEmployeeIdOfPeriod.mockResolvedValueOnce(0); // as if the resume point were lost: chunk one again
    await payrollRunJob.runNext();
    expect(store.lines.size).toBe(100);
    expect(store.items).toHaveLength(100); // items only for a newly inserted line
    expect(store.period.employeesDone).toBe(100);
  });

  it("a failing chunk marks the job FAILED with a plain message; the period stays LOCKED and is not picked again", async () => {
    await payrollRunJob.runNext();
    payrollCalcService.calculateEmployees.mockRejectedValueOnce(Object.assign(new Error("ER_LOCK_WAIT_TIMEOUT: select gross from secret_table"), { code: "ER_LOCK_WAIT_TIMEOUT" }));
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
    expect(store.period).toMatchObject({ status: "LOCKED", jobState: "FAILED", employeesDone: 100 });
    expect(store.period.jobError).toMatch(/unexpected error/i);
    expect(store.period.jobError).not.toMatch(/secret|gross|ER_/);
    expect(store.period.jobError.length).toBeLessThanOrEqual(500);
    expect(store.lines.size).toBe(100); // the failed chunk wrote nothing
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: false });
  });

  it("a business refusal (AppError) is shown as its own message", async () => {
    payrollCalcService.calculateEmployees.mockRejectedValueOnce(errors.validation("Choose a month (YYYY-MM)."));
    await payrollRunJob.runNext();
    expect(store.period).toMatchObject({ jobState: "FAILED", jobError: "Choose a month (YYYY-MM)." });
  });

  it("a failing write also marks FAILED", async () => {
    runRepo.insertItems.mockRejectedValueOnce(new Error("boom"));
    await payrollRunJob.runNext();
    expect(store.period).toMatchObject({ status: "LOCKED", jobState: "FAILED" });
  });

  it("cancel requested while a chunk fails: the period is not left FAILED, the next step removes it", async () => {
    await payrollRunJob.runNext();
    payrollCalcService.calculateEmployees.mockImplementationOnce(async () => {
      store.period.cancelRequested = true; // HR pressed Cancel mid-chunk ...
      throw new Error("connection reset"); // ... and the chunk failed
    });
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
    expect(store.period).toMatchObject({ jobState: "RUNNING", cancelRequested: true }); // FAILED never overwrites a requested cancel
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
    expect(store.period).toBeNull();
    expect(store.lines.size).toBe(0);
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: false });
  });

  it("a cancel request on a FAILED or DONE period is still carried out by the next step", async () => {
    for (const jobState of ["FAILED", "DONE"]) {
      store = freshStore({ jobState, cancelRequested: true });
      await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
      expect(store.period).toBeNull();
      expect(payrollCalcService.calculateEmployees).not.toHaveBeenCalled();
    }
  });

  it("a counting error on the claim marks that period FAILED (plain message) and the next period in the queue is still worked", async () => {
    store.extra = periodRow({ id: 8, organizationId: 4, departmentId: 40 });
    runRepo.countEmployeesForDepartment.mockRejectedValueOnce(Object.assign(new Error("ER_NO_SUCH_TABLE: employees_x"), { code: "ER_NO_SUCH_TABLE" }));
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
    expect(store.period).toMatchObject({ status: "LOCKED", jobState: "FAILED" });
    expect(store.period.jobError).toMatch(/unexpected error/i);
    expect(store.period.jobError).not.toMatch(/ER_|employees_x/);
    expect(payrollCalcService.calculateEmployees).not.toHaveBeenCalled();
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true }); // period 7 is FAILED: never picked again
    expect(payrollCalcService.calculateEmployees.mock.calls[0][0]).toMatchObject({ departmentId: 40, organizationId: 4 });
    expect(store.extra).toMatchObject({ jobState: "RUNNING", employeesDone: 100 });
    expect(store.period.jobState).toBe("FAILED");
  });

  it("a listing error on the claim also marks the period FAILED", async () => {
    runRepo.listEmployeesForDepartment.mockRejectedValueOnce(new Error("timeout"));
    await payrollRunJob.runNext();
    expect(store.period).toMatchObject({ status: "LOCKED", jobState: "FAILED" });
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: false });
  });

  it("calculates every chunk at the lock time (started_at), not the worker clock, and leaves out punches received after it", async () => {
    const lockMs = Date.parse("2026-04-02T05:30:00Z");
    await payrollRunJob.runNext(new Date("2026-05-20T10:00:00Z"));
    await payrollRunJob.runNext(new Date("2026-06-01T00:00:00Z")); // a resumed chunk days later
    for (const [args] of payrollCalcService.calculateEmployees.mock.calls) {
      expect(args.nowMs).toBe(lockMs);
      expect(args.punchesReceivedBy).toBe("2026-04-02 05:30:00.999");
    }
  });

  it("writes nothing when the period was removed between the claim and the write", async () => {
    payrollCalcService.calculateEmployees.mockImplementationOnce(async () => {
      store.period = null; // HR cancelled a QUEUED-looking period, or it was removed
      return [];
    });
    await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
    expect(runRepo.insertLine).not.toHaveBeenCalled();
  });
});

describe("payrollRunJob.requeueInterrupted", () => {
  it("leaves a QUEUED, DONE or FAILED period alone", async () => {
    for (const jobState of ["QUEUED", "DONE", "FAILED"]) {
      store = freshStore({ jobState });
      await expect(payrollRunJob.requeueInterrupted()).resolves.toBe(0);
      expect(store.period.jobState).toBe(jobState);
    }
  });
});
