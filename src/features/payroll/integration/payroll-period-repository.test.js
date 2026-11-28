import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as repo from "@/features/payroll/repositories/payrollPeriodRepository";
import { assertMonthOpen } from "@/features/payroll/services/payrollLockGuard";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

// Payroll periods are per DEPARTMENT and month. Everything here lives in two fresh organizations of the test campus (A with Nursing and ICU, B with Lab),
// so the rows of a real organization are never read, locked or changed, and it is all deleted at the end.

let CAMPUS;
let USER;
let DESIGNATION;
let ORG_A;
let ORG_B;
let NURSING;
let ICU;
let LAB;
const PERSONS = [];
const EMPLOYMENTS = [];
const TERMS = [];

const department = async (organizationId, label) =>
  Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [organizationId, unique("PD"), unique(label)]))[0].insertId);

// A term of the employment (employees.id) with its employment id, both recorded for the clean-up.
async function newEmployee(organizationId, termStart) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Payroll period")]);
  PERSONS.push(Number(person.insertId));
  const id = await createTestEmployee({ campusId: CAMPUS, personId: person.insertId, organizationId, termStart });
  TERMS.push(id);
  const [[row]] = await db.query("SELECT employment_id FROM employees WHERE id = ?", [id]);
  EMPLOYMENTS.push(Number(row.employment_id));
  return { id, employmentId: Number(row.employment_id) };
}

async function assign(employeeId, organizationId, departmentId, from, to = null) {
  const [result] = await db.execute(
    "INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, ?)",
    [employeeId, organizationId, departmentId, DESIGNATION, from, to],
  );
  return Number(result.insertId);
}

const lock = (departmentId, organizationId, month) => repo.insertLocked({ campusId: CAMPUS, organizationId, departmentId, month, startedBy: USER }, db);

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  USER = user.id;
  const [[desg]] = await db.query("SELECT id FROM designations ORDER BY id LIMIT 1");
  DESIGNATION = Number(desg.id);
  const organization = async (label) => Number((await db.execute("INSERT INTO organizations (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, unique("PPR"), label]))[0].insertId);
  ORG_A = await organization("Payroll period test A");
  ORG_B = await organization("Payroll period test B");
  NURSING = await department(ORG_A, "Nursing");
  ICU = await department(ORG_A, "ICU");
  LAB = await department(ORG_B, "Lab");
}, 60_000);

afterAll(async () => {
  try {
    const departments = [NURSING, ICU, LAB].filter(Boolean);
    if (departments.length > 0) {
      // A period a failed test left behind (with its lines), then the append-only history of these departments.
      const [left] = await db.query("SELECT id FROM payroll_periods WHERE department_id IN (?)", [departments]);
      for (const row of left) await repo.deleteOpenable(Number(row.id), db);
      await db.query("DELETE FROM payroll_period_events WHERE department_id IN (?)", [departments]);
    }
    if (TERMS.length > 0) {
      await db.query("DELETE FROM employment_assignments WHERE employee_id IN (?)", [TERMS]);
      await db.query("DELETE FROM employees WHERE id IN (?)", [TERMS]);
    }
    if (EMPLOYMENTS.length > 0) await db.query("DELETE FROM employments WHERE id IN (?)", [EMPLOYMENTS]);
    if (PERSONS.length > 0) await db.query("DELETE FROM persons WHERE id IN (?)", [PERSONS]);
    if (departments.length > 0) await db.query("DELETE FROM departments WHERE id IN (?)", [departments]);
    const organizations = [ORG_A, ORG_B].filter(Boolean);
    if (organizations.length > 0) await db.query("DELETE FROM organizations WHERE id IN (?)", [organizations]);
  } finally {
    await closePool();
  }
}, 60_000);

describe("payrollPeriodRepository", () => {
  it("findDepartment returns the department with its organization and campus, and null when it does not exist", async () => {
    expect(await repo.findDepartment(NURSING, db)).toMatchObject({ id: NURSING, organizationId: ORG_A, campusId: CAMPUS, name: expect.stringContaining("NURSING") });
    expect(await repo.findDepartment(LAB)).toMatchObject({ id: LAB, organizationId: ORG_B, campusId: CAMPUS });
    expect(await repo.findDepartment(0, db)).toBeNull();
  });

  it("inserts a locked period (job QUEUED), finds it, and a second insert for the same department and month hits the UNIQUE key", async () => {
    const month = "2031-01";
    const id = await lock(NURSING, ORG_A, month);
    try {
      const found = await repo.findPeriod(NURSING, month, db);
      expect(found).toMatchObject({ id, status: "LOCKED", jobState: "QUEUED", month, cancelRequested: false, departmentId: NURSING, organizationId: ORG_A, campusId: CAMPUS });
      await expect(lock(NURSING, ORG_A, month)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
      expect(await repo.anyLockedFor(NURSING, db)).toMatchObject({ id, departmentId: NURSING });
      expect(await repo.anyLockedFor(ICU, db)).toBeNull();
    } finally {
      await repo.deleteOpenable(id, db);
    }
    expect(await repo.findPeriod(NURSING, month, db)).toBeNull();
  });

  it("two departments of one organization each hold a period for the same month", async () => {
    const month = "2031-06";
    const nursing = await lock(NURSING, ORG_A, month);
    const icu = await lock(ICU, ORG_A, month);
    try {
      expect(icu).not.toBe(nursing);
      // The organization lists both (the month's departments in department order), a department lists only its own.
      expect(await repo.listPeriodsOfOrganization(ORG_A, 24, db)).toEqual([
        { departmentId: NURSING, month, status: "LOCKED" },
        { departmentId: ICU, month, status: "LOCKED" },
      ]);
      expect(await repo.listPeriodsOfDepartment(NURSING, 24, db)).toEqual([{ month, status: "LOCKED" }]);
      expect(await repo.listPeriodsOfDepartment(ICU, 24, db)).toEqual([{ month, status: "LOCKED" }]);
      expect(await repo.listPeriodsOfOrganization(ORG_B, 24, db)).toEqual([]);
      // The same department and month is still refused.
      await expect(lock(ICU, ORG_A, month)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    } finally {
      await repo.deleteOpenable(nursing, db);
      await repo.deleteOpenable(icu, db);
    }
  });

  it("lists a department's periods newest month first, bounded by the limit", async () => {
    const ids = [];
    try {
      for (const month of ["2031-08", "2031-10", "2031-09"]) ids.push(await lock(ICU, ORG_A, month));
      expect(await repo.listPeriodsOfDepartment(ICU, 2, db)).toEqual([
        { month: "2031-10", status: "LOCKED" },
        { month: "2031-09", status: "LOCKED" },
      ]);
      expect(await repo.listPeriodsOfOrganization(ORG_A, 1, db)).toEqual([{ departmentId: ICU, month: "2031-10", status: "LOCKED" }]);
      expect(await repo.listPeriodsOfDepartment(ICU, undefined, db)).toHaveLength(3);
    } finally {
      for (const id of ids) await repo.deleteOpenable(id, db);
    }
  });

  it("findPeriod is per department", async () => {
    const month = "2031-07";
    const id = await lock(NURSING, ORG_A, month);
    try {
      expect(await repo.findPeriod(NURSING, month, db)).toMatchObject({ id, departmentId: NURSING });
      expect(await repo.findPeriod(ICU, month, db)).toBeNull(); // same organization, same month, another department
      expect(await repo.findPeriod(LAB, month, db)).toBeNull(); // another organization
      await withTransaction(async (conn) => {
        expect((await repo.findPeriodForShare(NURSING, month, conn))?.id).toBe(id);
        expect(await repo.findPeriodForShare(ICU, month, conn)).toBeNull();
        expect((await repo.findPeriodForUpdate(NURSING, month, conn))?.id).toBe(id);
        expect(await repo.findPeriodForUpdate(ICU, month, conn)).toBeNull();
      });
    } finally {
      await repo.deleteOpenable(id, db);
    }
  });

  it("findPeriodInRangeForShare(organizationId) sees any department's period", async () => {
    const id = await lock(ICU, ORG_A, "2031-07"); // only ICU is Locked
    try {
      await withTransaction(async (conn) => {
        const seen = await repo.findPeriodInRangeForShare(ORG_A, "2031-06", "2031-08", conn);
        expect(seen).toMatchObject({ id, departmentId: ICU, organizationId: ORG_A, month: "2031-07" });
        expect(await repo.findPeriodInRangeForShare(ORG_A, "2031-08", "2031-09", conn)).toBeNull(); // the range does not reach July
        expect(await repo.findPeriodInRangeForShare(ORG_B, "2031-06", "2031-08", conn)).toBeNull(); // another organization
      });
    } finally {
      await repo.deleteOpenable(id, db);
    }
  });

  it("listDepartmentPeriodsInRangeForShare returns only that department's months inside the range, oldest first", async () => {
    const ids = [];
    try {
      for (const [departmentId, organizationId, month] of [
        [NURSING, ORG_A, "2031-08"],
        [NURSING, ORG_A, "2031-06"],
        [NURSING, ORG_A, "2031-12"], // after the range
        [ICU, ORG_A, "2031-07"], // another department
      ]) ids.push(await lock(departmentId, organizationId, month));
      await withTransaction(async (conn) => {
        const rows = await repo.listDepartmentPeriodsInRangeForShare(NURSING, "2031-06", "2031-09", conn);
        expect(rows.map((p) => [p.month, p.departmentId])).toEqual([["2031-06", NURSING], ["2031-08", NURSING]]);
        expect(rows[0]).toMatchObject({ status: "LOCKED", jobState: "QUEUED", organizationId: ORG_A, campusId: CAMPUS });
        expect(await repo.listDepartmentPeriodsInRangeForShare(LAB, "2031-01", "2031-12", conn)).toEqual([]);
      });
    } finally {
      for (const id of ids) await repo.deleteOpenable(id, db);
    }
  });

  it("the guard's reads are locking reads: FOR SHARE for the share forms, FOR UPDATE for findPeriodForUpdate", async () => {
    const id = await lock(NURSING, ORG_A, "2031-11");
    try {
      await withTransaction(async (conn) => {
        const seen = [];
        const spy = {
          execute: (sql, params) => {
            seen.push(sql.trim());
            return conn.execute(sql, params);
          },
        };
        await repo.findPeriodForShare(NURSING, "2031-11", spy);
        await repo.listDepartmentPeriodsInRangeForShare(NURSING, "2031-01", "2031-12", spy);
        await repo.findPeriodInRangeForShare(ORG_A, "2031-01", "2031-12", spy);
        await repo.findCampusPeriodInRangeForShare(CAMPUS, "2031-11", "2031-11", spy);
        await repo.findPeriodForUpdate(NURSING, "2031-11", spy);
        expect(seen.map((sql) => /FOR (SHARE|UPDATE)$/.exec(sql)?.[0])).toEqual(["FOR SHARE", "FOR SHARE", "FOR SHARE", "FOR SHARE", "FOR UPDATE"]);
      });
    } finally {
      await repo.deleteOpenable(id, db);
    }
  });

  it("findPeriodForUpdate returns the row inside a transaction and deleteOpenable removes lines and items first", async () => {
    const month = "2031-02";
    const id = await lock(NURSING, ORG_A, month);
    const employee = await newEmployee(ORG_A, "2031-01-05");
    const [line] = await db.execute("INSERT INTO payroll_run_lines (period_id, employee_id, employment_id, days_in_period) VALUES (?, ?, ?, 28)", [id, employee.id, employee.employmentId]);
    const [[head]] = await db.query("SELECT id FROM pay_heads ORDER BY id LIMIT 1");
    if (head) {
      await db.execute("INSERT INTO payroll_run_line_items (run_line_id, pay_head_id, head_name, kind, amount) VALUES (?, ?, 'Test head', 'EARNING', 100.00)", [line.insertId, head.id]);
    }
    await withTransaction(async (conn) => {
      expect((await repo.findPeriodForUpdate(NURSING, month, conn))?.id).toBe(id);
      await repo.deleteOpenable(id, conn);
    });
    expect(await repo.findPeriod(NURSING, month, db)).toBeNull();
    const [[left]] = await db.query("SELECT COUNT(*) AS n FROM payroll_run_lines WHERE period_id = ?", [id]);
    expect(Number(left.n)).toBe(0);
    const [[items]] = await db.query("SELECT COUNT(*) AS n FROM payroll_run_line_items WHERE run_line_id = ?", [line.insertId]);
    expect(Number(items.n)).toBe(0);
  });

  it("records an append-only CANCELLED event with its department that survives the period's deletion", async () => {
    const month = "2031-03";
    const id = await lock(NURSING, ORG_A, month);
    await repo.insertEvent({ periodId: id, campusId: CAMPUS, organizationId: ORG_A, departmentId: NURSING, month, event: "CANCELLED", actorId: USER, reason: "Test cancel" }, db);
    await repo.deleteOpenable(id, db);
    const [rows] = await db.query("SELECT period_id, organization_id, department_id, reason FROM payroll_period_events WHERE department_id = ? AND period_month = ? AND event = 'CANCELLED'", [NURSING, month]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ organization_id: ORG_A, department_id: NURSING, reason: "Test cancel" });
    expect(Number(rows[0].period_id)).toBe(id);
    // The department's other months have no such event.
    const [[other]] = await db.query("SELECT COUNT(*) AS n FROM payroll_period_events WHERE department_id = ?", [ICU]);
    expect(Number(other.n)).toBe(0);
  });

  it("assignmentSpansOf returns the department and organization of each span, clipped to the range", async () => {
    const employee = await newEmployee(ORG_A, "2033-06-01");
    const before = await assign(employee.id, ORG_A, ICU, "2033-06-01", "2034-01-01"); // ended before the range
    const first = await assign(employee.id, ORG_A, NURSING, "2034-01-02", "2034-10-11"); // starts before the range, ends inside it
    const second = await assign(employee.id, ORG_B, LAB, "2034-10-12"); // open-ended: clipped to the range end
    const expected = [
      { assignmentId: first, employeeId: employee.id, departmentId: NURSING, organizationId: ORG_A, from: "2034-10-01", to: "2034-10-11" },
      { assignmentId: second, employeeId: employee.id, departmentId: LAB, organizationId: ORG_B, from: "2034-10-12", to: "2034-10-31" },
    ];
    await withTransaction(async (conn) => {
      expect(await repo.assignmentSpansOf({ employeeId: employee.id }, "2034-10-01", "2034-10-31", conn)).toEqual(expected);
      // By employment: the same spans (the term's employment holds this one term).
      expect(await repo.assignmentSpansOf({ employmentId: employee.employmentId }, "2034-10-01", "2034-10-31", conn)).toEqual(expected);
      // A wider range keeps the real from/to of each row, and the earlier row appears (ordered by its start, then by id).
      const wide = await repo.assignmentSpansOf({ employeeId: employee.id }, "2033-01-01", "2034-12-31", conn);
      expect(wide.map((s) => [s.assignmentId, s.from, s.to])).toEqual([
        [before, "2033-06-01", "2034-01-01"],
        [first, "2034-01-02", "2034-10-11"],
        [second, "2034-10-12", "2034-12-31"],
      ]);
      // A one-day range inside the first row: the earlier row ended before it and the open-ended one starts after it, so neither appears.
      expect(await repo.assignmentSpansOf({ employeeId: employee.id }, "2034-05-05", "2034-05-05", conn)).toEqual([
        { assignmentId: first, employeeId: employee.id, departmentId: NURSING, organizationId: ORG_A, from: "2034-05-05", to: "2034-05-05" },
      ]);
      // A range with no assignment.
      expect(await repo.assignmentSpansOf({ employeeId: employee.id }, "2020-01-01", "2020-12-31", conn)).toEqual([]);
    });
  });
});

describe("payrollLockGuard (database)", () => {
  // assertMonthOpen(organization, date) keeps its signature; with periods per department it refuses when ANY department of the organization is Locked
  // (the guard itself is reworked in the guard task, and the paying-department behaviour has its own integration file).
  it("refuses a month in which any department of the organization is locked, passes the next month and another organization's month", async () => {
    const month = "2031-04";
    const id = await lock(ICU, ORG_A, month);
    try {
      await expect(assertMonthOpen(db, ORG_A, "2031-04-10")).rejects.toThrow("Payroll for April 2031 is running or closed. This cannot change.");
      await expect(assertMonthOpen(db, ORG_A, "2031-05-01")).resolves.toBeUndefined();
      await expect(assertMonthOpen(db, ORG_B, "2031-04-10")).resolves.toBeUndefined();
    } finally {
      await repo.deleteOpenable(id, db);
    }
  });
});
