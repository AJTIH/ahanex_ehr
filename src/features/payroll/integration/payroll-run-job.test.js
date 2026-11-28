import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

// The payroll run job on MySQL: claim (FOR UPDATE SKIP LOCKED), chunks, resume, cancel and failure, with the real repositories and transactions.
// The per-employee calculation is replaced by a fixed fake (it is covered by payroll-calc-service tests): this file checks the job, not the arithmetic.
// Everything lives in a fresh organization made here, with a fresh department DEPT (the period's) and a second one OTHER, in a month far from real data,
// and is deleted at the end. The run is the DEPARTMENT's (design-hr-payroll-by-department 4.3): the 250 employees are DEPT's paying people, the first of them
// moved in from OTHER on 16 March, and one more person (MOVER_OUT) moved from DEPT to OTHER on 16 March, so OTHER pays them and DEPT's run never lists them.
// When the database already holds another LOCKED period whose job is QUEUED or RUNNING, the job would pick that one first: every test then returns early.

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/features/payroll/services/payrollCalcService", () => ({ payrollCalcService: { calculateEmployees: vi.fn() } }));

const { payrollCalcService } = await import("@/features/payroll/services/payrollCalcService");
const { payrollRunJob } = await import("@/features/payroll/services/payrollRunJob");
const { payrollPeriodService } = await import("@/features/payroll/services/payrollPeriodService");
const periodRepo = await import("@/features/payroll/repositories/payrollPeriodRepository");
const runRepo = await import("@/features/payroll/repositories/payrollRunRepository");

const MONTH = "2033-03";
const COUNT = 250;
let CAMPUS;
let ORG;
let DEPT;
let OTHER;
let USER;
let HEAD_ID = null;
let EMPLOYEES = []; // [{ id, employmentId }] by id: DEPT's paying people
let MOVER_OUT = null; // { id, employmentId }: paid by OTHER
const PERSONS = [];
let foreignQueue = false;
let actor;

const fakeCalc = async ({ employees }) =>
  employees.map((e) => ({
    line: { employeeId: e.employeeId, employmentId: e.employmentId, assignmentId: null, daysInPeriod: 31, paidDays: 31, lopDays: 0, gross: "1000.00", deductions: "0.00", net: "1000.00", status: "OK", note: null },
    items: HEAD_ID ? [{ payHeadId: HEAD_ID, headName: "Basic", kind: "EARNING", amount: "1000.00" }] : [],
  }));

async function otherRunnablePeriods() {
  const [[row]] = await db.query("SELECT COUNT(*) AS n FROM payroll_periods WHERE status = 'LOCKED' AND (job_state IN ('QUEUED','RUNNING') OR cancel_requested = 1) AND organization_id <> ?", [ORG]);
  return Number(row.n);
}

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  USER = Number(user.id);
  const [[anyOrg]] = await db.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
  const [[desg]] = await db.query("SELECT id FROM designations WHERE organization_id = ? ORDER BY id LIMIT 1", [anyOrg.id]);
  const [[head]] = await db.query("SELECT id FROM pay_heads ORDER BY id LIMIT 1");
  HEAD_ID = head ? Number(head.id) : null;

  const [org] = await db.execute("INSERT INTO organizations (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, unique("PRJ"), "Payroll job test"]);
  ORG = Number(org.insertId);
  const newDepartment = async (name) => Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("PJ").slice(0, 28), unique(name)]))[0].insertId);
  DEPT = await newDepartment("Payroll job dept");
  OTHER = await newDepartment("Payroll job other");
  foreignQueue = (await otherRunnablePeriods()) > 0;
  if (foreignQueue) return;

  for (let i = 0; i < COUNT; i += 1) {
    const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Payroll job")]);
    PERSONS.push(Number(person.insertId));
    const id = await createTestEmployee({ campusId: CAMPUS, personId: person.insertId, organizationId: ORG, termStart: "2033-01-03" });
    EMPLOYEES.push({ id });
  }
  EMPLOYEES.sort((a, b) => a.id - b.id);
  const [rows] = await db.query("SELECT id, employment_id FROM employees WHERE id IN (?)", [EMPLOYEES.map((e) => e.id)]);
  const employmentOf = new Map(rows.map((r) => [Number(r.id), Number(r.employment_id)]));
  EMPLOYEES = EMPLOYEES.map((e) => ({ ...e, employmentId: employmentOf.get(e.id) }));
  // EMPLOYEES[0] moved in from OTHER on 16 March; the others are in DEPT the whole month.
  const [first, ...rest] = EMPLOYEES;
  await db.query("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES ?", [
    [[first.id, ORG, OTHER, desg.id, "2033-01-03", "2033-03-15"], [first.id, ORG, DEPT, desg.id, "2033-03-16", null], ...rest.map((e) => [e.id, ORG, DEPT, desg.id, "2033-01-03", null])],
  ]);
  // MOVER_OUT: DEPT until 15 March, then OTHER (paid by OTHER, never in DEPT's run).
  const [moverPerson] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Payroll job mover")]);
  PERSONS.push(Number(moverPerson.insertId));
  const moverId = await createTestEmployee({ campusId: CAMPUS, personId: moverPerson.insertId, organizationId: ORG, termStart: "2033-01-03" });
  const [[moverRow]] = await db.query("SELECT employment_id FROM employees WHERE id = ?", [moverId]);
  MOVER_OUT = { id: moverId, employmentId: Number(moverRow.employment_id) };
  await db.query("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES ?", [
    [[moverId, ORG, DEPT, desg.id, "2033-01-03", "2033-03-15"], [moverId, ORG, OTHER, desg.id, "2033-03-16", null]],
  ]);
  actor = {
    id: USER,
    activeCampusId: CAMPUS,
    permissions: new Map([[CAMPUS, new Set(["PAYROLL.RUN"])]]),
    scopedPermissions: new Map(),
    campusWideRoleCodes: [],
  };
}, 180_000);

afterAll(async () => {
  try {
    if (DEPT) {
      const existing = await periodRepo.findPeriod(DEPT, MONTH, db);
      if (existing) await periodRepo.deleteOpenable(existing.id, db);
    }
    await db.execute("DELETE FROM payroll_period_events WHERE organization_id = ?", [ORG]); // test data only
    const terms = MOVER_OUT ? [...EMPLOYEES, MOVER_OUT] : EMPLOYEES;
    const ids = terms.map((e) => e.id);
    if (ids.length > 0) {
      await db.query("DELETE FROM employment_assignments WHERE employee_id IN (?)", [ids]);
      await db.query("DELETE FROM employees WHERE id IN (?)", [ids]);
      await db.query("DELETE FROM employments WHERE id IN (?)", [terms.map((e) => e.employmentId)]);
    }
    if (PERSONS.length > 0) await db.query("DELETE FROM persons WHERE id IN (?)", [PERSONS]);
    const departments = [DEPT, OTHER].filter(Boolean);
    if (departments.length > 0) await db.query("DELETE FROM departments WHERE id IN (?)", [departments]);
    if (ORG) await db.execute("DELETE FROM organizations WHERE id = ?", [ORG]);
  } finally {
    await closePool();
  }
}, 120_000);

beforeEach(() => {
  vi.mocked(payrollCalcService.calculateEmployees).mockReset();
  vi.mocked(payrollCalcService.calculateEmployees).mockImplementation(fakeCalc);
});

async function newPeriod(jobState = "QUEUED") {
  const [result] = await db.execute(
    "INSERT INTO payroll_periods (campus_id, organization_id, department_id, period_month, status, started_by, job_state) VALUES (?, ?, ?, ?, 'LOCKED', ?, ?)",
    [CAMPUS, ORG, DEPT, MONTH, USER, jobState],
  );
  return Number(result.insertId);
}
async function removePeriod(periodId) {
  const [[row]] = await db.query("SELECT id FROM payroll_periods WHERE id = ?", [periodId]);
  if (row) await periodRepo.deleteOpenable(periodId, db);
}
async function state(periodId) {
  const [[row]] = await db.query("SELECT status, job_state, employees_total, employees_done, job_error, cancel_requested FROM payroll_periods WHERE id = ?", [periodId]);
  return row ? { status: row.status, jobState: row.job_state, total: Number(row.employees_total), done: Number(row.employees_done), jobError: row.job_error } : null;
}
async function lineCount(periodId) {
  const [[row]] = await db.query("SELECT COUNT(*) AS n FROM payroll_run_lines WHERE period_id = ?", [periodId]);
  return Number(row.n);
}
async function itemCount(periodId) {
  const [[row]] = await db.query("SELECT COUNT(*) AS n FROM payroll_run_line_items i JOIN payroll_run_lines l ON l.id = i.run_line_id WHERE l.period_id = ?", [periodId]);
  return Number(row.n);
}
const skip = async () => foreignQueue || (await otherRunnablePeriods()) > 0;

describe("payrollRunJob on MySQL", () => {
  it("works 250 employees in three chunks: employees_done 100, 200, 250, then DONE", async () => {
    if (await skip()) return;
    const periodId = await newPeriod();
    try {
      const seen = [];
      for (let i = 0; i < 3; i += 1) {
        await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
        const s = await state(periodId);
        seen.push([s.done, s.jobState]);
      }
      expect(seen).toEqual([[100, "RUNNING"], [200, "RUNNING"], [250, "DONE"]]);
      expect((await state(periodId)).total).toBe(250);
      expect(await lineCount(periodId)).toBe(250);
      if (HEAD_ID) expect(await itemCount(periodId)).toBe(250);
      await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: false });
    } finally {
      await removePeriod(periodId);
    }
  }, 120_000);

  it("the job writes one line per paying person and stores departmentId in its audit", async () => {
    if (await skip()) return;
    const periodId = await newPeriod();
    try {
      for (let i = 0; i < 10; i += 1) if (!(await payrollRunJob.runNext()).ran) break;
      expect(await state(periodId)).toMatchObject({ jobState: "DONE", done: 250, total: 250 });
      const [lines] = await db.query("SELECT employee_id, COUNT(*) AS n FROM payroll_run_lines WHERE period_id = ? GROUP BY employee_id", [periodId]);
      const employeeIds = lines.map((r) => Number(r.employee_id)).sort((a, b) => a - b);
      expect(employeeIds).toEqual(EMPLOYEES.map((e) => e.id)); // every paying person, the one who moved in included
      expect(lines.every((r) => Number(r.n) === 1)).toBe(true); // each once
      expect(employeeIds).not.toContain(MOVER_OUT.id); // paid by OTHER
      // Every chunk was calculated for the period's department and its organization.
      expect(payrollCalcService.calculateEmployees.mock.calls.every(([args]) => args.departmentId === DEPT && args.organizationId === ORG && args.month === MONTH)).toBe(true);
      const [[audit]] = await db.query(
        `SELECT CAST(JSON_UNQUOTE(JSON_EXTRACT(new_values, '$.departmentId')) AS UNSIGNED) AS department_id,
                CAST(JSON_UNQUOTE(JSON_EXTRACT(new_values, '$.organizationId')) AS UNSIGNED) AS organization_id,
                JSON_UNQUOTE(JSON_EXTRACT(new_values, '$.month')) AS month, new_values
           FROM audit_events
          WHERE entity_type = 'payroll_periods' AND entity_id = ? AND JSON_UNQUOTE(JSON_EXTRACT(new_values, '$.action')) = 'payroll.run.done'
          ORDER BY id DESC LIMIT 1`,
        [periodId],
      );
      expect({ departmentId: Number(audit.department_id), organizationId: Number(audit.organization_id), month: audit.month }).toEqual({ departmentId: DEPT, organizationId: ORG, month: MONTH });
      // Exactly the ids, the month and the action: no amount key or value (compared by key and value; an id may contain any digits, such as 1000).
      const values = typeof audit.new_values === "string" ? JSON.parse(audit.new_values) : audit.new_values;
      expect(Object.keys(values).sort()).toEqual(["action", "departmentId", "month", "organizationId"]);
      expect(values).toEqual({ departmentId: DEPT, organizationId: ORG, month: MONTH, action: "payroll.run.done" });
    } finally {
      await removePeriod(periodId);
    }
  }, 120_000);

  it("Cancel while RUNNING after chunk one: the period row and all its lines and items are gone at the next chunk start", async () => {
    if (await skip()) return;
    const periodId = await newPeriod();
    try {
      await payrollRunJob.runNext();
      expect(await state(periodId)).toMatchObject({ jobState: "RUNNING", done: 100 });
      await payrollPeriodService.cancel(actor, { departmentId: DEPT, month: MONTH, reason: "Wrong month picked" }); // RUNNING: only asks the job to stop
      expect(await state(periodId)).not.toBeNull();
      await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
      expect(await state(periodId)).toBeNull();
      expect(await lineCount(periodId)).toBe(0);
      expect(await itemCount(periodId)).toBe(0);
      expect(payrollCalcService.calculateEmployees).toHaveBeenCalledTimes(1);
      const [[event]] = await db.query("SELECT COUNT(*) AS n FROM payroll_period_events WHERE period_id = ? AND event = 'CANCELLED'", [periodId]);
      expect(Number(event.n)).toBe(1); // the history stays
    } finally {
      await removePeriod(periodId);
    }
  }, 120_000);

  it("does nothing on a RUNNING period another transaction holds (FOR UPDATE SKIP LOCKED)", async () => {
    if (await skip()) return;
    const periodId = await newPeriod("RUNNING");
    const other = await db.getConnection();
    try {
      await other.beginTransaction();
      await other.query("SELECT id FROM payroll_periods WHERE id = ? FOR UPDATE", [periodId]);
      await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: false });
      expect(payrollCalcService.calculateEmployees).not.toHaveBeenCalled();
      expect(await lineCount(periodId)).toBe(0);
    } finally {
      await other.rollback().catch(() => {});
      other.release();
      await removePeriod(periodId);
    }
  }, 60_000);

  it("restart with 100 lines present: requeued, continues at employee 101 and ends with 250 lines (not 350)", async () => {
    if (await skip()) return;
    const periodId = await newPeriod("RUNNING");
    try {
      for (const { line } of await fakeCalc({ employees: EMPLOYEES.slice(0, 100).map((e) => ({ employeeId: e.id, employmentId: e.employmentId })) })) {
        await runRepo.insertLine({ ...line, periodId }, db);
      }
      expect(await payrollRunJob.requeueInterrupted()).toBeGreaterThanOrEqual(1);
      expect(await state(periodId)).toMatchObject({ jobState: "QUEUED" });
      for (let i = 0; i < 10; i += 1) if (!(await payrollRunJob.runNext()).ran) break;
      const firstChunk = payrollCalcService.calculateEmployees.mock.calls[0][0].employees;
      expect(firstChunk[0].employeeId).toBe(EMPLOYEES[100].id);
      expect(await lineCount(periodId)).toBe(250);
      expect(await state(periodId)).toMatchObject({ jobState: "DONE", done: 250, total: 250 });
      const [[dupes]] = await db.query("SELECT COUNT(*) AS n FROM (SELECT employee_id FROM payroll_run_lines WHERE period_id = ? GROUP BY employee_id HAVING COUNT(*) > 1) d", [periodId]);
      expect(Number(dupes.n)).toBe(0);
    } finally {
      await removePeriod(periodId);
    }
  }, 120_000);

  it("a failing chunk marks the job FAILED with a plain message; the period stays LOCKED and HR can cancel it", async () => {
    if (await skip()) return;
    const periodId = await newPeriod();
    try {
      await payrollRunJob.runNext();
      vi.mocked(payrollCalcService.calculateEmployees).mockRejectedValueOnce(new Error("connection reset while reading wage lines"));
      await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: true });
      const s = await state(periodId);
      expect(s).toMatchObject({ status: "LOCKED", jobState: "FAILED", done: 100 });
      expect(s.jobError).toMatch(/unexpected error/i);
      expect(s.jobError).not.toMatch(/connection reset|wage/);
      expect(await lineCount(periodId)).toBe(100);
      await expect(payrollRunJob.runNext()).resolves.toEqual({ ran: false }); // FAILED is not retried by itself
      await payrollPeriodService.cancel(actor, { departmentId: DEPT, month: MONTH, reason: "Failed run, start again" }); // not RUNNING: removed at once
      expect(await state(periodId)).toBeNull();
      expect(await lineCount(periodId)).toBe(0);
    } finally {
      await removePeriod(periodId);
    }
  }, 120_000);
});
