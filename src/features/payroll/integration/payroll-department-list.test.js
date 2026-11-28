import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.12" })) }));

const { payrollReviewService } = await import("@/features/payroll/services/payrollReviewService");
const { payrollPeriodService } = await import("@/features/payroll/services/payrollPeriodService");

// The Payroll generation department list on MySQL (design-hr-payroll-by-department 4.8, Task 12). Everything lives in a fresh organization in October 2035
// (far from real data) and is deleted at the end; the real database is never touched (this file needs migration 0085).
//   EMPTY         pays nobody                                                   OPEN, employees 0
//   HOUSEKEEPING  pays Hari; its October is Locked and calculated (one line)    READY, net 1234.50
//   NURSING       Rani's department until 11 Oct; pays nobody in October        OPEN, employees 0
//     ICU         (child of Nursing) Rani's department from 12 Oct: it pays her whole October, and her leave of 5 Oct (a Nursing day) is still pending
//                                                                              BLOCKED, blockerCount 1
//   PHARMACY      Locked, the job still queued                                 RUNNING
//   RECORDS       Finalised                                                    FINALISED
// Both Nursing's and ICU's October rosters are published, so the pending leave is ICU's only blocker. The actors are scoped to the test organizations
// (an ORGANIZATION scope), so the scoped department read only ever sees this file's departments.
const MONTH = "2035-10";
const FROM = "2035-01-02";
let CAMPUS;
let USER;
let DESIGNATION;
let ORG;
const D = {};
const made = { persons: [], terms: [], employments: [], rosters: [], departments: [], organizations: [] };
let LEAVE;
let HOUSEKEEPING_PERIOD;
let RECORDS_PERIOD;

async function newOrganization(label) {
  const [org] = await db.execute("INSERT INTO organizations (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, unique("PDL"), label]);
  made.organizations.push(Number(org.insertId));
  return Number(org.insertId);
}

async function newDepartment(organizationId, name, parentId = null) {
  const [result] = await db.execute("INSERT INTO departments (organization_id, parent_department_id, code, name) VALUES (?, ?, ?, ?)", [organizationId, parentId, unique("PDL").slice(0, 28), unique(name)]);
  made.departments.push(Number(result.insertId));
  return Number(result.insertId);
}

async function newPerson(label, organizationId = ORG, termStart = FROM) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(label)]);
  const personId = Number(person.insertId);
  const termId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId, termStart });
  const [[term]] = await db.query("SELECT employment_id FROM employees WHERE id = ?", [termId]);
  made.persons.push(personId);
  made.terms.push(termId);
  made.employments.push(Number(term.employment_id));
  return { termId, employmentId: Number(term.employment_id) };
}

async function newPeriod(departmentId, status, jobState, total = 0, done = 0) {
  const [result] = await db.execute(
    "INSERT INTO payroll_periods (campus_id, organization_id, department_id, period_month, status, started_by, job_state, employees_total, employees_done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [CAMPUS, ORG, departmentId, MONTH, status, USER, jobState, total, done],
  );
  return Number(result.insertId);
}

const actorWith = (codes, { sensitiveAccess = false, departmentIds = [], organizationIds = [ORG] } = {}) => ({
  id: USER,
  activeCampusId: Number(CAMPUS),
  permissions: new Map(),
  scopedPermissions: new Map(codes.map((code) => [code, { organizationIds: new Set(departmentIds.length > 0 ? [] : organizationIds), departmentIds: new Set(departmentIds), self: false }])),
  campusWideRoleCodes: [],
  sensitiveAccess,
});

const ids = (result) => result.rows.map((row) => row.departmentId);
const rowOf = (result, departmentId) => result.rows.find((row) => row.departmentId === departmentId);

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  const [[desg]] = await db.query("SELECT id FROM designations ORDER BY id LIMIT 1");
  USER = Number(user.id);
  DESIGNATION = Number(desg.id);
  ORG = await newOrganization("Payroll department list test");
  D.EMPTY = await newDepartment(ORG, "Empty");
  D.HOUSEKEEPING = await newDepartment(ORG, "Housekeeping");
  D.NURSING = await newDepartment(ORG, "Nursing");
  D.ICU = await newDepartment(ORG, "ICU", D.NURSING);
  D.PHARMACY = await newDepartment(ORG, "Pharmacy");
  D.RECORDS = await newDepartment(ORG, "Records");

  // Rani: Nursing until 11 October, ICU from 12 October; a pending leave on 5 October (a Nursing day, with Nursing's snapshot).
  const rani = await newPerson("Rani");
  await db.execute(
    "INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, '2035-10-11'), (?, ?, ?, ?, '2035-10-12', NULL)",
    [rani.termId, ORG, D.NURSING, DESIGNATION, FROM, rani.termId, ORG, D.ICU, DESIGNATION],
  );
  for (const departmentId of [D.NURSING, D.ICU]) {
    const [roster] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2035-10-01', 'PUBLISHED')", [CAMPUS, departmentId]);
    made.rosters.push(Number(roster.insertId));
  }
  const [[type]] = await db.query("SELECT id FROM leave_types WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
  const [leave] = await db.execute(
    `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, department_id, leave_type_id, from_date, to_date, leave_days, reason, status, applied_by)
     VALUES (?, ?, 2035, ?, ?, ?, ?, ?, '2035-10-05', '2035-10-05', 1.0, 'test', 'PENDING', ?)`,
    [CAMPUS, 800000000 + Math.floor(Math.random() * 100000000), rani.employmentId, rani.termId, ORG, D.NURSING, type.id, USER],
  );
  LEAVE = Number(leave.insertId);

  // Hari: Housekeeping all year; Housekeeping's October is Locked and calculated, with one OK line.
  const hari = await newPerson("Hari");
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, NULL)", [hari.termId, ORG, D.HOUSEKEEPING, DESIGNATION, FROM]);
  HOUSEKEEPING_PERIOD = await newPeriod(D.HOUSEKEEPING, "LOCKED", "DONE", 1, 1);
  await db.execute(
    "INSERT INTO payroll_run_lines (period_id, employee_id, employment_id, days_in_period, gross, deductions, net, status) VALUES (?, ?, ?, 31, '1500.00', '265.50', '1234.50', 'OK')",
    [HOUSEKEEPING_PERIOD, hari.termId, hari.employmentId],
  );
  await newPeriod(D.PHARMACY, "LOCKED", "QUEUED");
  RECORDS_PERIOD = await newPeriod(D.RECORDS, "FINALISED", "DONE");
}, 60_000);

afterAll(async () => {
  try {
    if (made.organizations.length > 0) {
      const [periods] = await db.query("SELECT id FROM payroll_periods WHERE organization_id IN (?)", [made.organizations]);
      const periodIds = periods.map((row) => Number(row.id));
      if (periodIds.length > 0) {
        await db.query("DELETE FROM payroll_run_lines WHERE period_id IN (?)", [periodIds]);
        await db.query("DELETE FROM payroll_periods WHERE id IN (?)", [periodIds]);
      }
      await db.query("DELETE FROM payroll_period_events WHERE organization_id IN (?)", [made.organizations]); // the STARTED event of the inactive-department case; test data only
    }
    if (LEAVE) await db.execute("DELETE FROM leave_applications WHERE id = ?", [LEAVE]);
    if (made.rosters.length > 0) await db.query("DELETE FROM roster_periods WHERE id IN (?)", [made.rosters]);
    if (made.terms.length > 0) {
      await db.query("DELETE FROM employment_assignments WHERE employee_id IN (?)", [made.terms]);
      await db.query("DELETE FROM employees WHERE id IN (?)", [made.terms]);
    }
    if (made.employments.length > 0) await db.query("DELETE FROM employments WHERE id IN (?)", [made.employments]);
    if (made.persons.length > 0) await db.query("DELETE FROM persons WHERE id IN (?)", [made.persons]);
    for (const departmentId of [...made.departments].reverse()) await db.execute("DELETE FROM departments WHERE id = ?", [departmentId]); // children first
    if (made.organizations.length > 0) await db.query("DELETE FROM organizations WHERE id IN (?)", [made.organizations]);
  } finally {
    await closePool();
  }
}, 120_000);

describe("payrollReviewService.listDepartments on MySQL", () => {
  it("rows carry status per department for the month", async () => {
    const result = await payrollReviewService.listDepartments(actorWith(["HR.PAYROLL.ACCESS"]), { organizationId: ORG, month: MONTH });
    // Depth-first by name: Empty, Housekeeping, Nursing with ICU under it, Pharmacy, Records.
    expect(result).toMatchObject({ total: 6, page: 1, pageSize: 25 });
    expect(result.rows).toEqual([
      { departmentId: D.EMPTY, name: expect.any(String), depth: 0, isActive: true, employees: 0, status: "OPEN", blockerCount: 0, jobState: null, progress: { done: 0, total: 0 } },
      { departmentId: D.HOUSEKEEPING, name: expect.any(String), depth: 0, isActive: true, employees: 1, status: "READY", blockerCount: 0, jobState: "DONE", progress: { done: 1, total: 1 } },
      { departmentId: D.NURSING, name: expect.any(String), depth: 0, isActive: true, employees: 0, status: "OPEN", blockerCount: 0, jobState: null, progress: { done: 0, total: 0 } },
      { departmentId: D.ICU, name: expect.any(String), depth: 1, isActive: true, employees: 1, status: "BLOCKED", blockerCount: 1, jobState: null, progress: { done: 0, total: 0 } },
      { departmentId: D.PHARMACY, name: expect.any(String), depth: 0, isActive: true, employees: 0, status: "RUNNING", blockerCount: 0, jobState: "QUEUED", progress: { done: 0, total: 0 } },
      { departmentId: D.RECORDS, name: expect.any(String), depth: 0, isActive: true, employees: 0, status: "FINALISED", blockerCount: 0, jobState: "DONE", progress: { done: 0, total: 0 } },
    ]);
  });

  it("a department with a pending leave of one of its paying people is BLOCKED with the count", async () => {
    const actor = actorWith(["HR.PAYROLL.ACCESS"]);
    const result = await payrollReviewService.listDepartments(actor, { organizationId: ORG, month: MONTH });
    // ICU pays Rani's whole October, so her leave of 5 October (a Nursing day) blocks ICU; Nursing pays nobody and is not blocked.
    expect(rowOf(result, D.ICU)).toMatchObject({ status: "BLOCKED", blockerCount: 1, employees: 1 });
    expect(rowOf(result, D.NURSING)).toMatchObject({ status: "OPEN", blockerCount: 0, employees: 0 });
    // Once the leave is decided, ICU is Open in October too.
    await db.execute("UPDATE leave_applications SET status = 'APPROVED' WHERE id = ?", [LEAVE]);
    try {
      const decided = await payrollReviewService.listDepartments(actor, { organizationId: ORG, month: MONTH });
      expect(rowOf(decided, D.ICU)).toMatchObject({ status: "OPEN", blockerCount: 0 });
    } finally {
      await db.execute("UPDATE leave_applications SET status = 'PENDING' WHERE id = ?", [LEAVE]);
    }
  });

  it("q and status narrow the list and the pager counts the filtered total", async () => {
    const actor = actorWith(["HR.PAYROLL.ACCESS"]);
    const [[icu]] = await db.query("SELECT name FROM departments WHERE id = ?", [D.ICU]);
    const byName = await payrollReviewService.listDepartments(actor, { organizationId: ORG, month: MONTH, q: String(icu.name).toLowerCase() });
    expect(ids(byName)).toEqual([D.ICU]);
    expect(byName.total).toBe(1);

    const open = await payrollReviewService.listDepartments(actor, { organizationId: ORG, month: MONTH, status: "OPEN", pageSize: 1 });
    expect(open).toMatchObject({ total: 2, page: 1, pageSize: 1 });
    expect(ids(open)).toEqual([D.EMPTY]);
    const openSecond = await payrollReviewService.listDepartments(actor, { organizationId: ORG, month: MONTH, status: "OPEN", pageSize: 1, page: 2 });
    expect(ids(openSecond)).toEqual([D.NURSING]);
    for (const [status, expected] of [["BLOCKED", [D.ICU]], ["RUNNING", [D.PHARMACY]], ["READY", [D.HOUSEKEEPING]], ["FINALISED", [D.RECORDS]]]) {
      const result = await payrollReviewService.listDepartments(actor, { organizationId: ORG, month: MONTH, status });
      expect(ids(result)).toEqual(expected);
      expect(result.total).toBe(1);
    }
    // A LIKE wildcard is a plain character: it matches no name.
    await expect(payrollReviewService.listDepartments(actor, { organizationId: ORG, month: MONTH, q: "%" })).resolves.toMatchObject({ rows: [], total: 0 });
  });

  it("out-of-scope departments are absent", async () => {
    // A Nursing scope: Nursing and its child ICU, nothing else.
    const nursingOnly = actorWith(["HR.PAYROLL.ACCESS"], { departmentIds: [D.NURSING] });
    const result = await payrollReviewService.listDepartments(nursingOnly, { organizationId: ORG, month: MONTH });
    expect(result.rows.map((row) => [row.departmentId, row.depth])).toEqual([[D.NURSING, 0], [D.ICU, 1]]);
    expect(result.total).toBe(2);
    await expect(payrollReviewService.listDepartments(nursingOnly, { organizationId: ORG, month: MONTH, status: "READY" })).resolves.toMatchObject({ rows: [], total: 0 });
    // A scope on another organization: an empty page, not an error.
    const elsewhere = actorWith(["HR.PAYROLL.ACCESS"], { organizationIds: [ORG + 100000] });
    await expect(payrollReviewService.listDepartments(elsewhere, { organizationId: ORG, month: MONTH })).resolves.toEqual({ rows: [], total: 0, page: 1, pageSize: 25 });
    // An unknown organization is not found; no right at all is forbidden.
    await expect(payrollReviewService.listDepartments(actorWith(["HR.PAYROLL.ACCESS"]), { organizationId: 2_000_000_000, month: MONTH })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(payrollReviewService.listDepartments(actorWith([]), { organizationId: ORG, month: MONTH })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("net is absent without PAYROLL.VIEW", async () => {
    for (const actor of [actorWith(["HR.PAYROLL.ACCESS"], { sensitiveAccess: true }), actorWith(["HR.PAYROLL.ACCESS", "PAYROLL.VIEW"], { sensitiveAccess: false })]) {
      const result = await payrollReviewService.listDepartments(actor, { organizationId: ORG, month: MONTH });
      for (const row of result.rows) expect(row).not.toHaveProperty("net");
    }
    // With PAYROLL.VIEW and the switch: the run total of the calculated runs, as a DECIMAL string (Records is Finalised without a line: 0.00), and one
    // SENSITIVE_READ audit row naming the periods and the month, never an amount.
    const [[before]] = await db.query("SELECT COALESCE(MAX(id), 0) AS id FROM audit_events");
    const viewer = actorWith(["HR.PAYROLL.ACCESS", "PAYROLL.VIEW"], { sensitiveAccess: true });
    const result = await payrollReviewService.listDepartments(viewer, { organizationId: ORG, month: MONTH });
    expect(rowOf(result, D.HOUSEKEEPING).net).toBe("1234.50");
    expect(rowOf(result, D.RECORDS).net).toBe("0.00");
    for (const departmentId of [D.EMPTY, D.NURSING, D.ICU, D.PHARMACY]) expect(rowOf(result, departmentId)).not.toHaveProperty("net");
    const [audits] = await db.query("SELECT entity_type, new_values FROM audit_events WHERE id > ? AND actor_user_id = ? AND event_type = 'SENSITIVE_READ'", [before.id, USER]);
    const ours = audits.filter((row) => JSON.stringify(row.new_values).includes(MONTH));
    expect(ours).toHaveLength(1);
    expect(ours[0].entity_type).toBe("payroll_periods");
    // Exactly the ids, the month and the field name: no amount key and no amount value (compared by key and value, not by text, as ids can hold any digits).
    const values = typeof ours[0].new_values === "string" ? JSON.parse(ours[0].new_values) : ours[0].new_values;
    expect(Object.keys(values).sort()).toEqual(["fields", "month", "organizationId", "periodIds"]);
    expect(values).toEqual({ organizationId: ORG, month: MONTH, periodIds: expect.any(Array), fields: ["salary"] });
    expect([...values.periodIds].map(Number).sort((a, b) => a - b)).toEqual([HOUSEKEEPING_PERIOD, RECORDS_PERIOD].sort((a, b) => a - b));
  });

  // Final fix wave Ruling 14: a department closed at the end of October still pays October. Everything here lives in its own organization (so the other
  // cases' totals do not move) in October 2024, a month that has ended (a start needs one): Devi works in the Closed ward all October and moves to the Open
  // ward on 1 November; the Closed ward and the Idle ward (nobody in it) are then switched off.
  it("an inactive department that pays people is listed and can be started", async () => {
    const OCTOBER = "2024-10";
    const CLOSING = await newOrganization("Payroll department list, closed ward");
    const closed = await newDepartment(CLOSING, "Closed ward");
    const idle = await newDepartment(CLOSING, "Idle ward");
    const open = await newDepartment(CLOSING, "Open ward");
    const devi = await newPerson("Devi", CLOSING, "2024-01-02");
    await db.execute(
      "INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, '2024-01-02', '2024-10-31'), (?, ?, ?, ?, '2024-11-01', NULL)",
      [devi.termId, CLOSING, closed, DESIGNATION, devi.termId, CLOSING, open, DESIGNATION],
    );
    const [roster] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2024-10-01', 'PUBLISHED')", [CAMPUS, closed]);
    made.rosters.push(Number(roster.insertId));
    await db.execute("UPDATE departments SET is_active = 0 WHERE id IN (?, ?)", [closed, idle]);

    const actor = actorWith(["HR.PAYROLL.ACCESS", "PAYROLL.RUN"], { organizationIds: [CLOSING] });
    // The picker offers both inactive departments (flagged), the list shows only the one that pays someone in October.
    const options = await payrollReviewService.screenOptions(actor);
    const offered = options.departments.filter((d) => d.organizationId === CLOSING).map((d) => [d.id, d.isActive]);
    expect(offered).toEqual(expect.arrayContaining([[closed, false], [idle, false], [open, true]]));
    expect(offered).toHaveLength(3);
    const list = await payrollReviewService.listDepartments(actor, { organizationId: CLOSING, month: OCTOBER });
    expect(list.total).toBe(2);
    expect([...ids(list)].sort((a, b) => a - b)).toEqual([closed, open].sort((a, b) => a - b));
    expect(rowOf(list, closed)).toMatchObject({ isActive: false, employees: 1, status: "OPEN", blockerCount: 0 });
    expect(rowOf(list, open)).toMatchObject({ isActive: true, employees: 0, status: "OPEN" });
    expect(rowOf(list, idle)).toBeUndefined();

    // Start all starts the Closed ward; the Open ward pays nobody (skipped, as any active department); the Idle ward is not a target at all.
    const result = await payrollPeriodService.startMany(actor, { organizationId: CLOSING, month: OCTOBER });
    expect(result.started.map((entry) => entry.departmentId)).toEqual([closed]);
    expect(result.blocked).toEqual([]);
    expect(result.skipped.map((entry) => entry.departmentId)).toEqual([open]);
    const [[period]] = await db.query("SELECT status FROM payroll_periods WHERE department_id = ? AND period_month = ?", [closed, OCTOBER]);
    expect(period.status).toBe("LOCKED");
    const [[none]] = await db.query("SELECT COUNT(*) AS n FROM payroll_periods WHERE department_id IN (?, ?)", [idle, open]);
    expect(Number(none.n)).toBe(0);
  }, 60_000);

  it("the query count does not grow with the number of departments", async () => {
    // Two more organizations: one with 5 departments, one with 50 (each pays nobody; the grouped reads run all the same).
    const SMALL = await newOrganization("Payroll department list, 5 departments");
    const BIG = await newOrganization("Payroll department list, 50 departments");
    for (let i = 0; i < 5; i += 1) await newDepartment(SMALL, `Small ${i}`);
    for (let i = 0; i < 50; i += 1) await newDepartment(BIG, `Big ${i}`);
    const actor = actorWith(["HR.PAYROLL.ACCESS"], { organizationIds: [SMALL, BIG] });
    const spy = vi.spyOn(db, "execute");
    try {
      const statementsFor = async (organizationId) => {
        spy.mockClear();
        const result = await payrollReviewService.listDepartments(actor, { organizationId, month: MONTH, pageSize: 50 });
        return { count: spy.mock.calls.length, result };
      };
      const five = await statementsFor(SMALL);
      const fifty = await statementsFor(BIG);
      expect(five.result.rows).toHaveLength(5);
      expect(fifty.result.rows).toHaveLength(50);
      expect(fifty.count).toBe(five.count);
      // The organization, the scoped department read, then the four grouped reads.
      expect(five.count).toBeLessThanOrEqual(6);
      const filtered = await (async () => {
        spy.mockClear();
        await payrollReviewService.listDepartments(actor, { organizationId: BIG, month: MONTH, status: "OPEN" });
        return spy.mock.calls.length;
      })();
      expect(filtered).toBe(five.count);
    } finally {
      spy.mockRestore();
    }
  }, 60_000);
});
