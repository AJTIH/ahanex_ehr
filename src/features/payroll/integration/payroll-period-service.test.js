import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const { payrollPeriodService } = await import("@/features/payroll/services/payrollPeriodService");
const repo = await import("@/features/payroll/repositories/payrollPeriodRepository");

// Start and Cancel per DEPARTMENT on MySQL (design-hr-payroll-by-department 4.1, 4.5). Everything lives in a fresh organization with two fresh departments,
// Nursing and Housekeeping, in months far from real data, and is deleted at the end (the real database is never touched; this file needs migration 0085).
//   JUNE    both departments are empty, so nothing blocks either of them.
//   AUGUST  Housekeeping pays one person (from July) who has a leave still waiting for a decision; Housekeeping's roster for August is published, so the
//           pending leave is the ONLY thing that blocks Housekeeping. Nursing pays nobody.
//   SEPTEMBER  the same person and a published roster, but no leave: clean, until a test writes one while a start is waiting for its lock.
const JUNE = "2024-06";
const JULY = "2024-07"; // only as a Finalised row that separates June and August in a department's keys (the concurrent-starts test)
const AUGUST = "2024-08";
const SEPTEMBER = "2024-09";
let CAMPUS;
let ORG;
let NURSING;
let HOUSEKEEPING;
let actor;
let PERSON;
let TERM;
let EMPLOYMENT;
let LEAVE;
const ROSTERS = [];

async function newDepartment(name) {
  const [result] = await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("PS").slice(0, 28), unique(name)]);
  return Number(result.insertId);
}

// Rows as plain objects with the id columns as numbers, so they compare with toEqual.
const plain = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([key, value]) => [key, key.endsWith("_id") ? Number(value) : value])));

// Removes every period of the test organization (and what hangs on it), so a test never sees another's lock.
async function removePeriods() {
  const [rows] = await db.query("SELECT id FROM payroll_periods WHERE organization_id = ?", [ORG]);
  for (const row of rows) await repo.deleteOpenable(Number(row.id), db);
}

beforeAll(async () => {
  CAMPUS = await campusId();
  const [org] = await db.execute("INSERT INTO organizations (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, unique("PPS"), "Payroll start test"]);
  ORG = Number(org.insertId);
  NURSING = await newDepartment("Nursing");
  HOUSEKEEPING = await newDepartment("Housekeeping");
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  const [[desg]] = await db.query("SELECT id FROM designations ORDER BY id LIMIT 1");
  const [[type]] = await db.query("SELECT id FROM leave_types WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
  actor = {
    id: Number(user.id),
    activeCampusId: Number(CAMPUS),
    permissions: new Map([[Number(CAMPUS), new Set(["PAYROLL.RUN"])]]),
    scopedPermissions: new Map(),
    campusWideRoleCodes: [],
  };

  // Housekeeping's person: in Housekeeping from 1 July 2024, so August is theirs and June is nobody's.
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Payroll start")]);
  PERSON = Number(person.insertId);
  TERM = await createTestEmployee({ campusId: CAMPUS, personId: PERSON, organizationId: ORG, termStart: "2024-07-01" });
  const [[term]] = await db.query("SELECT employment_id FROM employees WHERE id = ?", [TERM]);
  EMPLOYMENT = Number(term.employment_id);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, '2024-07-01', NULL)", [TERM, ORG, HOUSEKEEPING, desg.id]);
  for (const first of ["2024-08-01", "2024-09-01"]) {
    const [roster] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, ?, 'PUBLISHED')", [CAMPUS, HOUSEKEEPING, first]);
    ROSTERS.push(Number(roster.insertId));
  }
  const [leave] = await db.execute(
    `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, department_id, leave_type_id, from_date, to_date, leave_days, reason, status, applied_by)
     VALUES (?, ?, 2024, ?, ?, ?, ?, ?, '2024-08-12', '2024-08-12', 1.0, 'test', 'PENDING', ?)`,
    [CAMPUS, 800000000 + Math.floor(Math.random() * 100000000), EMPLOYMENT, TERM, ORG, HOUSEKEEPING, type.id, actor.id],
  );
  LEAVE = Number(leave.insertId);
}, 60_000);

afterEach(async () => {
  await removePeriods();
  // The events are append-only and carry no foreign key to the period, so removing the periods leaves them: clear this test organization's events too, or a
  // later test that counts the events of a department and month sees the earlier tests' rows.
  await db.execute("DELETE FROM payroll_period_events WHERE organization_id = ?", [ORG]); // test data only
});

afterAll(async () => {
  try {
    if (ORG) {
      await removePeriods();
      await db.execute("DELETE FROM payroll_period_events WHERE organization_id = ?", [ORG]); // test data only
    }
    if (LEAVE) await db.execute("DELETE FROM leave_applications WHERE id = ?", [LEAVE]);
    if (ROSTERS.length > 0) await db.query("DELETE FROM roster_periods WHERE id IN (?)", [ROSTERS]);
    if (TERM) {
      await db.execute("DELETE FROM employment_assignments WHERE employee_id = ?", [TERM]);
      await db.execute("DELETE FROM employees WHERE id = ?", [TERM]);
    }
    if (EMPLOYMENT) await db.execute("DELETE FROM employments WHERE id = ?", [EMPLOYMENT]);
    if (PERSON) await db.execute("DELETE FROM persons WHERE id = ?", [PERSON]);
    const departments = [NURSING, HOUSEKEEPING].filter(Boolean);
    if (departments.length > 0) await db.query("DELETE FROM departments WHERE id IN (?)", [departments]);
    if (ORG) await db.execute("DELETE FROM organizations WHERE id = ?", [ORG]);
  } finally {
    await closePool();
  }
}, 60_000);

describe("payrollPeriodService.start and cancel by department on MySQL", () => {
  it("two concurrent starts for the same department and month leave exactly one period; the loser gets the friendly conflict", async () => {
    const results = await Promise.allSettled([
      payrollPeriodService.start(actor, { departmentId: NURSING, month: JUNE }),
      payrollPeriodService.start(actor, { departmentId: NURSING, month: JUNE }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const winner = results.find((r) => r.status === "fulfilled");
    expect(winner.value.periodId).toBeGreaterThan(0);
    const loser = results.find((r) => r.status === "rejected");
    expect(loser.reason).toMatchObject({ code: "CONFLICT" }); // duplicate key ("already exists") or deadlock / lock wait ("Another change is in progress"): both friendly
    expect(loser.reason.message).toMatch(/already exists for this department and month|Another change is in progress/);
    const [[count]] = await db.query("SELECT COUNT(*) AS n FROM payroll_periods WHERE department_id = ? AND period_month = ?", [NURSING, JUNE]);
    expect(Number(count.n)).toBe(1);
    // One STARTED event and one lock: the loser wrote nothing.
    const [events] = await db.query("SELECT department_id, event FROM payroll_period_events WHERE period_id = ?", [winner.value.periodId]);
    expect(plain(events)).toEqual([{ department_id: NURSING, event: "STARTED" }]);
  });

  it("two concurrent starts of different months for one department leave exactly one Locked month", async () => {
    // A Finalised July sits between June and August in the unique key (department_id, period_month), so the two lock inserts do not wait for each other and each
    // pre-check could miss the other's uncommitted row: without the locking read of the other Locked months both could stay Locked. Nursing pays nobody, so
    // "another month is still locked" is the only thing that can refuse either start.
    const july = await repo.insertLocked({ campusId: CAMPUS, organizationId: ORG, departmentId: NURSING, month: JULY, startedBy: actor.id }, db);
    await db.execute("UPDATE payroll_periods SET status = 'FINALISED' WHERE id = ?", [july]);
    const results = await Promise.allSettled([
      payrollPeriodService.start(actor, { departmentId: NURSING, month: JUNE }),
      payrollPeriodService.start(actor, { departmentId: NURSING, month: AUGUST }),
    ]);
    const [[locked]] = await db.query("SELECT COUNT(*) AS n FROM payroll_periods WHERE department_id = ? AND status = 'LOCKED'", [NURSING]);
    expect(Number(locked.n)).toBe(1);
    // The start that did not get the lock was refused in a friendly way: blocked by "another month is still locked", or told that another change is in progress.
    for (const result of results) {
      if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "CONFLICT", message: expect.stringMatching(/Another change is in progress/) });
      else if (result.value.periodId === null) expect(result.value.blockers.map((b) => b.code)).toEqual(["OTHER_MONTH_LOCKED"]);
    }
  });

  it("starting a month that the department already holds is refused with the department-and-month message", async () => {
    await payrollPeriodService.start(actor, { departmentId: NURSING, month: JUNE });
    await expect(payrollPeriodService.start(actor, { departmentId: NURSING, month: JUNE })).rejects.toMatchObject({ code: "CONFLICT", message: "A payroll run already exists for this department and month." });
  });

  it("Nursing and Housekeeping of one organization both lock the same month", async () => {
    const nursing = await payrollPeriodService.start(actor, { departmentId: NURSING, month: JUNE });
    const housekeeping = await payrollPeriodService.start(actor, { departmentId: HOUSEKEEPING, month: JUNE });
    expect(nursing.periodId).toBeGreaterThan(0);
    expect(housekeeping.periodId).toBeGreaterThan(0);
    expect(housekeeping.periodId).not.toBe(nursing.periodId);
    const [periods] = await db.query("SELECT department_id, organization_id, period_month, status FROM payroll_periods WHERE organization_id = ? ORDER BY department_id", [ORG]);
    expect(plain(periods)).toEqual([
      { department_id: NURSING, organization_id: ORG, period_month: JUNE, status: "LOCKED" },
      { department_id: HOUSEKEEPING, organization_id: ORG, period_month: JUNE, status: "LOCKED" },
    ]);
    // Each start wrote its own STARTED event naming its department.
    const [events] = await db.query("SELECT department_id, event FROM payroll_period_events WHERE organization_id = ? AND period_month = ? ORDER BY id", [ORG, JUNE]);
    expect(plain(events)).toEqual([
      { department_id: NURSING, event: "STARTED" },
      { department_id: HOUSEKEEPING, event: "STARTED" },
    ]);
  });

  it("a pending leave in Housekeeping blocks Housekeeping's start and not Nursing's", async () => {
    const blocked = await payrollPeriodService.start(actor, { departmentId: HOUSEKEEPING, month: AUGUST });
    expect(blocked.periodId).toBeNull();
    expect(blocked.blockers.map((b) => b.code)).toEqual(["PENDING_LEAVE"]);
    expect(await repo.findPeriod(HOUSEKEEPING, AUGUST, db)).toBeNull(); // the lock was rolled back with the transaction

    const clean = await payrollPeriodService.start(actor, { departmentId: NURSING, month: AUGUST });
    expect(clean.periodId).toBeGreaterThan(0);
    expect(clean.blockers).toEqual([]);
    expect(await repo.findPeriod(NURSING, AUGUST, db)).toMatchObject({ id: clean.periodId, status: "LOCKED", departmentId: NURSING, organizationId: ORG });

    // Once the leave is decided Housekeeping is clean too.
    await db.execute("UPDATE leave_applications SET status = 'APPROVED' WHERE id = ?", [LEAVE]);
    try {
      const after = await payrollPeriodService.start(actor, { departmentId: HOUSEKEEPING, month: AUGUST });
      expect(after.periodId).toBeGreaterThan(0);
    } finally {
      await db.execute("UPDATE leave_applications SET status = 'PENDING' WHERE id = ?", [LEAVE]);
    }
  });

  // The lock insert waits for a writer that holds the guard's FOR SHARE gap lock on the period key. Once the writer commits, the pre-check must read what it
  // wrote. That holds only if the start has read nothing with a plain SELECT through its transaction before the insert (REPEATABLE READ fixes the read view at the
  // first plain read). If the start woke up before the writer committed, the writer's row is simply there already, so the test cannot fail for the wrong reason.
  it("a start that waited for a writer's commit sees that writer's pending leave (no stale read view)", async () => {
    const [[type]] = await db.query("SELECT id FROM leave_types WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
    const writer = await db.getConnection();
    let writerLeave = null;
    try {
      await writer.beginTransaction();
      // What the guard does for a leave written in Housekeeping's September: a locking read of the period key (a gap lock while no period exists).
      expect(await repo.findPeriodForShare(HOUSEKEEPING, SEPTEMBER, writer)).toBeNull();
      const outcome = payrollPeriodService.start(actor, { departmentId: HOUSEKEEPING, month: SEPTEMBER }).then(
        (value) => ({ value }),
        (error) => ({ error }),
      ); // waits at its lock insert
      await new Promise((resolve) => setTimeout(resolve, 600));
      const [leave] = await writer.execute(
        `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, department_id, leave_type_id, from_date, to_date, leave_days, reason, status, applied_by)
         VALUES (?, ?, 2024, ?, ?, ?, ?, ?, '2024-09-10', '2024-09-10', 1.0, 'test', 'PENDING', ?)`,
        [CAMPUS, 800000000 + Math.floor(Math.random() * 100000000), EMPLOYMENT, TERM, ORG, HOUSEKEEPING, type.id, actor.id],
      );
      writerLeave = Number(leave.insertId);
      await writer.commit();
      const { value, error } = await outcome;
      expect(error).toBeUndefined();
      expect(value.periodId).toBeNull(); // blocked: the lock was rolled back
      expect(value.blockers.map((b) => b.code)).toEqual(["PENDING_LEAVE"]);
      expect(await repo.findPeriod(HOUSEKEEPING, SEPTEMBER, db)).toBeNull();
    } finally {
      try {
        await writer.rollback(); // a no-op after the commit
      } finally {
        writer.release();
      }
      if (writerLeave) await db.execute("DELETE FROM leave_applications WHERE id = ?", [writerLeave]);
    }
  }, 30_000);

  it("cancel of one department leaves the other's lock", async () => {
    const nursing = await payrollPeriodService.start(actor, { departmentId: NURSING, month: JUNE });
    const housekeeping = await payrollPeriodService.start(actor, { departmentId: HOUSEKEEPING, month: JUNE });
    // The job has not run (QUEUED), so the cancel removes Nursing's period at once.
    await expect(payrollPeriodService.cancel(actor, { departmentId: NURSING, month: JUNE, reason: "Wrong month picked" })).resolves.toEqual({ periodId: nursing.periodId });
    expect(await repo.findPeriod(NURSING, JUNE, db)).toBeNull();
    expect(await repo.findPeriod(HOUSEKEEPING, JUNE, db)).toMatchObject({ id: housekeeping.periodId, status: "LOCKED", cancelRequested: false });
    // Nursing's month can be started again; Housekeeping's still cannot.
    await expect(payrollPeriodService.start(actor, { departmentId: HOUSEKEEPING, month: JUNE })).rejects.toMatchObject({ code: "CONFLICT" });
    const again = await payrollPeriodService.start(actor, { departmentId: NURSING, month: JUNE });
    expect(again.periodId).toBeGreaterThan(0);
    // The history keeps the cancel, naming the department that was cancelled and carrying the reason.
    const [cancelled] = await db.query("SELECT department_id, reason FROM payroll_period_events WHERE organization_id = ? AND event = 'CANCELLED'", [ORG]);
    expect(plain(cancelled)).toEqual([{ department_id: NURSING, reason: "Wrong month picked" }]);
  });

  it("refuses a department of another organization's scope and an unknown department, without writing a period", async () => {
    const elsewhere = { ...actor, permissions: new Map(), scopedPermissions: new Map([["PAYROLL.RUN", { organizationIds: new Set([ORG + 100000]), departmentIds: new Set(), self: false }]]) };
    await expect(payrollPeriodService.start(elsewhere, { departmentId: NURSING, month: JUNE })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(payrollPeriodService.start(actor, { departmentId: 2_000_000_000, month: JUNE })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await repo.findPeriod(NURSING, JUNE, db)).toBeNull();
    // A scope on Housekeeping alone does not open Nursing, though both are in one organization.
    const housekeepingOnly = { ...actor, permissions: new Map(), scopedPermissions: new Map([["PAYROLL.RUN", { organizationIds: new Set(), departmentIds: new Set([HOUSEKEEPING]), self: false }]]) };
    await expect(payrollPeriodService.start(housekeepingOnly, { departmentId: NURSING, month: JUNE })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(payrollPeriodService.start(housekeepingOnly, { departmentId: HOUSEKEEPING, month: JUNE })).resolves.toMatchObject({ blockers: [] });
  });

  // Task 10, on the real department tree (payroll's own listScopedDepartments SQL, payrollDepartmentRepository): a department scope covers the department and its child departments.
  it("a scope on Nursing starts and cancels the run of its child department, and still cannot touch Housekeeping or reach up from the child", async () => {
    const [child] = await db.execute("INSERT INTO departments (organization_id, parent_department_id, code, name) VALUES (?, ?, ?, ?)", [ORG, NURSING, unique("PS").slice(0, 28), unique("ICU")]);
    const ICU = Number(child.insertId);
    const scopeOn = (...departmentIds) => ({ ...actor, permissions: new Map(), scopedPermissions: new Map([["PAYROLL.RUN", { organizationIds: new Set(), departmentIds: new Set(departmentIds), self: false }]]) });
    try {
      const nursingOnly = scopeOn(NURSING);
      const started = await payrollPeriodService.start(nursingOnly, { departmentId: ICU, month: JUNE });
      expect(started.periodId).toBeGreaterThan(0);
      expect(await repo.findPeriod(ICU, JUNE, db)).toMatchObject({ id: started.periodId, status: "LOCKED", departmentId: ICU, organizationId: ORG });
      await expect(payrollPeriodService.start(nursingOnly, { departmentId: HOUSEKEEPING, month: JUNE })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await repo.findPeriod(HOUSEKEEPING, JUNE, db)).toBeNull();
      // A scope on the child does not reach its parent.
      await expect(payrollPeriodService.start(scopeOn(ICU), { departmentId: NURSING, month: JUNE })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await repo.findPeriod(NURSING, JUNE, db)).toBeNull();
      // The parent's scope cancels the child's run.
      await expect(payrollPeriodService.cancel(nursingOnly, { departmentId: ICU, month: JUNE, reason: "Wrong month picked" })).resolves.toEqual({ periodId: started.periodId });
      expect(await repo.findPeriod(ICU, JUNE, db)).toBeNull();
    } finally {
      await removePeriods();
      await db.execute("DELETE FROM payroll_period_events WHERE department_id = ?", [ICU]); // test data only
      await db.execute("DELETE FROM departments WHERE id = ?", [ICU]);
    }
  });
});

// Task 11, "Start all clean departments" on MySQL (design-hr-payroll-by-department 4.5). It has its own fresh organization, so the tests above are not disturbed
// (this file needs migration 0085). Everything is in OCTOBER 2024 and is deleted at the end; the real database is never touched.
//   Housekeeping  pays one person from July and has NO published roster for October, so the pre-check blocks it (ROSTER_UNPUBLISHED)
//   Nursing       pays one person and has a published October roster: clean
//   Pharmacy      the same: clean
//   Records       pays nobody
// The batch tries them depth-first by name (the scoped read sorts by name): Housekeeping, Nursing, Pharmacy, Records.
const OCTOBER = "2024-10";

describe("payrollPeriodService.startMany on MySQL", () => {
  let ORG2;
  let HOUSEKEEPING2;
  let NURSING2;
  let PHARMACY2;
  let RECORDS2;
  let DESIGNATION;
  const emptyFixtures = () => ({ rosters: [], terms: [], employments: [], persons: [], departments: [] });
  const made = emptyFixtures();
  const ids = (list) => list.map((entry) => entry.departmentId);
  const scopeOn = ({ organizationIds = [], departmentIds = [] }) => ({
    ...actor,
    permissions: new Map(),
    scopedPermissions: new Map([["PAYROLL.RUN", { organizationIds: new Set(organizationIds), departmentIds: new Set(departmentIds), self: false }]]),
  });

  async function addDepartment(name, parentId = null, into = made) {
    const [result] = await db.execute("INSERT INTO departments (organization_id, parent_department_id, code, name) VALUES (?, ?, ?, ?)", [ORG2, parentId, unique("PSM").slice(0, 28), unique(name)]);
    into.departments.push(Number(result.insertId));
    return Number(result.insertId);
  }

  // A person the department pays from 1 July 2024 on (so October is theirs).
  async function addPerson(departmentId, label, into = made) {
    const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(label)]);
    const personId = Number(person.insertId);
    const termId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG2, termStart: "2024-07-01" });
    const [[term]] = await db.query("SELECT employment_id FROM employees WHERE id = ?", [termId]);
    await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, '2024-07-01', NULL)", [termId, ORG2, departmentId, DESIGNATION]);
    into.persons.push(personId);
    into.terms.push(termId);
    into.employments.push(Number(term.employment_id));
  }

  async function publishRoster(departmentId, into = made) {
    const [roster] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, ?, 'PUBLISHED')", [CAMPUS, departmentId, "2024-10-01"]);
    into.rosters.push(Number(roster.insertId));
  }

  async function removePeriodsOf(organizationId) {
    const [rows] = await db.query("SELECT id FROM payroll_periods WHERE organization_id = ?", [organizationId]);
    for (const row of rows) await repo.deleteOpenable(Number(row.id), db);
  }

  async function dropFixtures(list) {
    if (list.rosters.length > 0) await db.query("DELETE FROM roster_periods WHERE id IN (?)", [list.rosters]);
    if (list.terms.length > 0) {
      await db.query("DELETE FROM employment_assignments WHERE employee_id IN (?)", [list.terms]);
      await db.query("DELETE FROM employees WHERE id IN (?)", [list.terms]);
    }
    if (list.employments.length > 0) await db.query("DELETE FROM employments WHERE id IN (?)", [list.employments]);
    if (list.persons.length > 0) await db.query("DELETE FROM persons WHERE id IN (?)", [list.persons]);
    for (const departmentId of [...list.departments].reverse()) {
      await db.execute("DELETE FROM payroll_period_events WHERE department_id = ?", [departmentId]); // test data only
      await db.execute("DELETE FROM departments WHERE id = ?", [departmentId]); // children first (reverse order of creation)
    }
  }

  // A child department of Nursing that pays one person and has its roster published (clean), made for one test and removed after it.
  async function withIcu(body) {
    const extra = emptyFixtures();
    try {
      const ICU2 = await addDepartment("ICU", NURSING2, extra);
      await addPerson(ICU2, "ICU", extra);
      await publishRoster(ICU2, extra);
      await body(ICU2);
    } finally {
      await removePeriodsOf(ORG2);
      await dropFixtures(extra);
    }
  }

  beforeAll(async () => {
    const [org] = await db.execute("INSERT INTO organizations (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, unique("PSA"), "Payroll start all test"]);
    ORG2 = Number(org.insertId);
    const [[desg]] = await db.query("SELECT id FROM designations ORDER BY id LIMIT 1");
    DESIGNATION = Number(desg.id);
    HOUSEKEEPING2 = await addDepartment("Housekeeping");
    NURSING2 = await addDepartment("Nursing");
    PHARMACY2 = await addDepartment("Pharmacy");
    RECORDS2 = await addDepartment("Records");
    for (const departmentId of [HOUSEKEEPING2, NURSING2, PHARMACY2]) await addPerson(departmentId, "Start all");
    for (const departmentId of [NURSING2, PHARMACY2]) await publishRoster(departmentId);
  }, 60_000);

  afterEach(async () => {
    await removePeriodsOf(ORG2);
  });

  afterAll(async () => {
    if (!ORG2) return;
    await removePeriodsOf(ORG2);
    await db.execute("DELETE FROM payroll_period_events WHERE organization_id = ?", [ORG2]); // test data only
    await dropFixtures(made);
    await db.execute("DELETE FROM organizations WHERE id = ?", [ORG2]);
  }, 60_000);

  it("with Housekeeping blocked, Nursing and Pharmacy are started and Housekeeping is listed with its blockers", async () => {
    const result = await payrollPeriodService.startMany(actor, { organizationId: ORG2, month: OCTOBER });
    expect(ids(result.started)).toEqual([NURSING2, PHARMACY2]);
    expect(result.blocked).toHaveLength(1);
    expect(result.blocked[0].departmentId).toBe(HOUSEKEEPING2);
    expect(result.blocked[0].blockers.map((b) => b.code)).toEqual(["ROSTER_UNPUBLISHED"]);
    expect(ids(result.skipped)).toEqual([RECORDS2]); // nobody to pay
    expect(result.failed).toBeUndefined();
    // Two committed locks, one per started department, each with its own STARTED event; Housekeeping's lock was rolled back.
    const [periods] = await db.query("SELECT department_id, status FROM payroll_periods WHERE organization_id = ? AND period_month = ? ORDER BY department_id", [ORG2, OCTOBER]);
    expect(plain(periods)).toEqual([
      { department_id: NURSING2, status: "LOCKED" },
      { department_id: PHARMACY2, status: "LOCKED" },
    ]);
    expect(await repo.findPeriod(NURSING2, OCTOBER, db)).toMatchObject({ id: result.started[0].periodId });
    expect(await repo.findPeriod(PHARMACY2, OCTOBER, db)).toMatchObject({ id: result.started[1].periodId });
    const [events] = await db.query("SELECT department_id, event FROM payroll_period_events WHERE organization_id = ? AND period_month = ? ORDER BY id", [ORG2, OCTOBER]);
    expect(plain(events)).toEqual([
      { department_id: NURSING2, event: "STARTED" },
      { department_id: PHARMACY2, event: "STARTED" },
    ]);
    expect(await repo.findPeriod(HOUSEKEEPING2, OCTOBER, db)).toBeNull();
  });

  it("a department with no employees is skipped and gets no row", async () => {
    const result = await payrollPeriodService.startMany(actor, { organizationId: ORG2, departmentId: RECORDS2, month: OCTOBER });
    expect(result.started).toEqual([]);
    expect(result.blocked).toEqual([]);
    expect(result.skipped).toEqual([{ departmentId: RECORDS2, reason: "Nobody is paid from this department in this month, so there is nothing to run." }]);
    // The same department inside the whole-organization run: skipped as well.
    const whole = await payrollPeriodService.startMany(actor, { organizationId: ORG2, month: OCTOBER });
    expect(ids(whole.skipped)).toContain(RECORDS2);
    // No lock row and no history row was ever written for it.
    const [[count]] = await db.query(
      "SELECT (SELECT COUNT(*) FROM payroll_periods WHERE department_id = ?) AS periods, (SELECT COUNT(*) FROM payroll_period_events WHERE department_id = ?) AS events",
      [RECORDS2, RECORDS2],
    );
    expect(Number(count.periods)).toBe(0);
    expect(Number(count.events)).toBe(0);
    expect(await repo.findPeriod(RECORDS2, OCTOBER, db)).toBeNull();
  });

  it("a failure in one department does not undo the others", async () => {
    // The injected failure is a duplicate start: one of the two clean departments already holds the month. The other must still start, and the one
    // started before the failure (Nursing, when Pharmacy is the duplicate) must stay committed.
    for (const held of [NURSING2, PHARMACY2]) {
      await removePeriodsOf(ORG2);
      const first = await payrollPeriodService.start(actor, { departmentId: held, month: OCTOBER });
      const other = held === NURSING2 ? PHARMACY2 : NURSING2;
      const result = await payrollPeriodService.startMany(actor, { organizationId: ORG2, month: OCTOBER });
      expect(result.skipped).toContainEqual({ departmentId: held, reason: "A payroll run already exists for this department and month." });
      expect(ids(result.started)).toEqual([other]);
      expect(ids(result.blocked)).toEqual([HOUSEKEEPING2]);
      expect(result.failed).toBeUndefined();
      // The earlier lock is untouched (same row, still one STARTED event); the other department's start is committed.
      expect(await repo.findPeriod(held, OCTOBER, db)).toMatchObject({ id: first.periodId, status: "LOCKED" });
      expect(await repo.findPeriod(other, OCTOBER, db)).toMatchObject({ id: result.started[0].periodId, status: "LOCKED" });
      const [[firstEvents]] = await db.query("SELECT COUNT(*) AS n FROM payroll_period_events WHERE period_id = ? AND event = 'STARTED'", [first.periodId]);
      expect(Number(firstEvents.n)).toBe(1);
    }
  });

  it("only departments in the actor's scope are touched", async () => {
    const nursingOnly = scopeOn({ departmentIds: [NURSING2] });
    const result = await payrollPeriodService.startMany(nursingOnly, { organizationId: ORG2, month: OCTOBER });
    expect(ids(result.started)).toEqual([NURSING2]);
    expect(result.blocked).toEqual([]);
    expect(result.skipped).toEqual([]);
    for (const untouched of [HOUSEKEEPING2, PHARMACY2, RECORDS2]) expect(await repo.findPeriod(untouched, OCTOBER, db)).toBeNull();
    // They are not targets, so nothing was audited as a denial for them either.
    const [[denied]] = await db.query("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = 'PERMISSION_DENIED' AND entity_type = 'payroll_periods' AND entity_id IN (?, ?, ?)", [HOUSEKEEPING2, PHARMACY2, RECORDS2]);
    expect(Number(denied.n)).toBe(0);
    // Naming a department outside the scope starts nothing; a scope on another organization gets empty lists.
    await expect(payrollPeriodService.startMany(nursingOnly, { organizationId: ORG2, departmentId: PHARMACY2, month: OCTOBER })).resolves.toEqual({ started: [], blocked: [], skipped: [] });
    await expect(payrollPeriodService.startMany(scopeOn({ organizationIds: [ORG2 + 100000] }), { organizationId: ORG2, month: OCTOBER })).resolves.toEqual({ started: [], blocked: [], skipped: [] });
    expect(await repo.findPeriod(PHARMACY2, OCTOBER, db)).toBeNull();
  });

  it("includeChildren starts the department and its children, not its siblings", async () => {
    await withIcu(async (ICU2) => {
      const result = await payrollPeriodService.startMany(actor, { organizationId: ORG2, departmentId: NURSING2, includeChildren: true, month: OCTOBER });
      expect(ids(result.started)).toEqual([NURSING2, ICU2]);
      expect(result.blocked).toEqual([]);
      expect(result.skipped).toEqual([]);
      // Pharmacy and Housekeeping are siblings of Nursing: clean and blocked ones alike are left alone.
      expect(await repo.findPeriod(PHARMACY2, OCTOBER, db)).toBeNull();
      expect(await repo.findPeriod(HOUSEKEEPING2, OCTOBER, db)).toBeNull();
      expect(await repo.findPeriod(ICU2, OCTOBER, db)).toMatchObject({ status: "LOCKED", departmentId: ICU2, organizationId: ORG2 });

      // Without the switch the child is left out.
      await removePeriodsOf(ORG2);
      const alone = await payrollPeriodService.startMany(actor, { organizationId: ORG2, departmentId: NURSING2, month: OCTOBER });
      expect(ids(alone.started)).toEqual([NURSING2]);
      expect(await repo.findPeriod(ICU2, OCTOBER, db)).toBeNull();
    });
  });

  it("a Nursing-scoped officer starts Nursing and its children only", async () => {
    await withIcu(async (ICU2) => {
      const result = await payrollPeriodService.startMany(scopeOn({ departmentIds: [NURSING2] }), { organizationId: ORG2, month: OCTOBER });
      expect(ids(result.started)).toEqual([NURSING2, ICU2]);
      expect(result.blocked).toEqual([]);
      expect(result.skipped).toEqual([]);
      for (const untouched of [HOUSEKEEPING2, PHARMACY2, RECORDS2]) expect(await repo.findPeriod(untouched, OCTOBER, db)).toBeNull();
    });
  });
});
