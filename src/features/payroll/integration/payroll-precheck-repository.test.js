import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as repo from "@/features/payroll/repositories/payrollPrecheckRepository";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

// The pre-check per DEPARTMENT, counted for the department's PAYING people (design-hr-payroll-by-department 4.3, 4.4).
// Everything lives in a fresh organization with three fresh departments (Nursing, ICU, and an empty one), in a month far from real data, so the
// counts are exact. Rani moves from Nursing to ICU on 12 October: ICU pays her whole October, Nursing pays nobody.
const MONTH = "2035-10";
const RANGE = { first: "2035-10-01", last: "2035-10-31" };
const FROM = "2035-01-02";
let CAMPUS;
let ORG;
let NURSING;
let ICU;
let EMPTY;
let DESIGNATION;
let USER;
let PERSON;
let RANI;
let RANI_EMPLOYMENT;
const cleanup = [];

const requestNo = () => 800000000 + Math.floor(Math.random() * 100000000);

async function newDepartment(name) {
  const [result] = await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("PC").slice(0, 28), unique(name)]);
  return Number(result.insertId);
}

async function insertRow(sql, params, table) {
  const [result] = await db.execute(sql, params);
  cleanup.push([`DELETE FROM ${table} WHERE id = ?`, [result.insertId]]);
  return Number(result.insertId);
}

const deleteRow = (table, id) => db.execute(`DELETE FROM ${table} WHERE id = ?`, [id]);

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[desg]] = await db.query("SELECT id FROM designations ORDER BY id LIMIT 1");
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  DESIGNATION = Number(desg.id);
  USER = Number(user.id);
  const [org] = await db.execute("INSERT INTO organizations (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, unique("PPC"), "Pre-check by department test"]);
  ORG = Number(org.insertId);
  NURSING = await newDepartment("Nursing");
  ICU = await newDepartment("ICU");
  EMPTY = await newDepartment("Empty");
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Rani")]);
  PERSON = Number(person.insertId);
  RANI = await createTestEmployee({ campusId: CAMPUS, personId: PERSON, organizationId: ORG, termStart: FROM });
  const [[term]] = await db.query("SELECT employment_id FROM employees WHERE id = ?", [RANI]);
  RANI_EMPLOYMENT = Number(term.employment_id);
  await db.execute(
    "INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, '2035-10-11'), (?, ?, ?, ?, '2035-10-12', NULL)",
    [RANI, ORG, NURSING, DESIGNATION, FROM, RANI, ORG, ICU, DESIGNATION],
  );
}, 60_000);

afterAll(async () => {
  try {
    for (const [sql, params] of cleanup.reverse()) await db.execute(sql, params);
    if (RANI) {
      await db.execute("DELETE FROM employee_pay_lines WHERE employee_id = ?", [RANI]);
      await db.execute("DELETE FROM employment_assignments WHERE employee_id = ?", [RANI]);
      await db.execute("DELETE FROM employees WHERE id = ?", [RANI]);
    }
    if (RANI_EMPLOYMENT) await db.execute("DELETE FROM employments WHERE id = ?", [RANI_EMPLOYMENT]);
    if (PERSON) await db.execute("DELETE FROM persons WHERE id = ?", [PERSON]);
    const departments = [NURSING, ICU, EMPTY].filter(Boolean);
    if (departments.length > 0) await db.query("DELETE FROM departments WHERE id IN (?)", [departments]);
    if (ORG) await db.execute("DELETE FROM organizations WHERE id = ?", [ORG]);
  } finally {
    await closePool();
  }
}, 60_000);

describe("payrollPrecheckRepository, by the department's paying people", () => {
  it("Rani's pending leave of 5 Oct (she was in Nursing) blocks ICU's pre-check, not Nursing's", async () => {
    const [[type]] = await db.query("SELECT id FROM leave_types WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
    const id = await insertRow(
      `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, department_id, leave_type_id, from_date, to_date, leave_days, reason, status, applied_by)
       VALUES (?, ?, 2035, ?, ?, ?, ?, ?, '2035-10-05', '2035-10-05', 1.0, 'test', 'PENDING', ?)`,
      [CAMPUS, requestNo(), RANI_EMPLOYMENT, RANI, ORG, NURSING, type.id, USER],
      "leave_applications",
    );
    try {
      expect(await repo.countPendingLeave(ICU, RANGE)).toBe(1);
      expect(await repo.countPendingLeave(NURSING, RANGE)).toBe(0);
      // Another month is not this month's blocker.
      expect(await repo.countPendingLeave(ICU, { first: "2035-11-01", last: "2035-11-30" })).toBe(0);
      // A decided leave does not block.
      await db.execute("UPDATE leave_applications SET status = 'APPROVED' WHERE id = ?", [id]);
      expect(await repo.countPendingLeave(ICU, RANGE)).toBe(0);
    } finally {
      await deleteRow("leave_applications", id);
    }
  });

  it("a pending missed-punch request of a Nursing day blocks ICU, the department that pays Rani", async () => {
    const id = await insertRow(
      `INSERT INTO attendance_regularizations (campus_id, request_no, request_year, employment_id, employee_id, organization_id, department_id, shift_date, missing, claimed_in, reason, status, approval_kind, nth_in_year, nth_in_month, applied_by)
       VALUES (?, ?, 2035, ?, ?, ?, ?, '2035-10-07', 'IN', '09:00:00', 'test', 'PENDING', 'MISSED_PUNCH', 1, 1, ?)`,
      [CAMPUS, requestNo(), RANI_EMPLOYMENT, RANI, ORG, NURSING, USER],
      "attendance_regularizations",
    );
    try {
      expect(await repo.countPendingRegularizations(ICU, RANGE)).toBe(1);
      expect(await repo.countPendingRegularizations(NURSING, RANGE)).toBe(0);
      expect(await repo.countPendingRegularizations(ICU, { first: "2035-09-01", last: "2035-09-30" })).toBe(0);
    } finally {
      await deleteRow("attendance_regularizations", id);
    }
  });

  it("a pending one-hour permission of a Nursing day blocks ICU, not Nursing", async () => {
    const id = await insertRow(
      `INSERT INTO one_hour_permissions (campus_id, permission_no, permission_year, employment_id, employee_id, organization_id, department_id, permission_date, shift_end, permitted_from, permitted_to, reason, status, nth_in_year, nth_in_month, applied_by)
       VALUES (?, ?, 2035, ?, ?, ?, ?, '2035-10-08', '17:00:00', '16:00:00', '17:00:00', 'test', 'PENDING', 1, 1, ?)`,
      [CAMPUS, requestNo(), RANI_EMPLOYMENT, RANI, ORG, NURSING, USER],
      "one_hour_permissions",
    );
    try {
      expect(await repo.countPendingOneHour(ICU, RANGE)).toBe(1);
      expect(await repo.countPendingOneHour(NURSING, RANGE)).toBe(0);
    } finally {
      await deleteRow("one_hour_permissions", id);
    }
  });

  it("an unpublished roster of Nursing for October blocks ICU because Rani is on it", async () => {
    const icuRoster = await insertRow(
      "INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2035-10-01', 'PUBLISHED')",
      [CAMPUS, ICU],
      "roster_periods",
    );
    try {
      // ICU's own roster is published; Nursing's (where Rani spent 1-11 Oct) is not.
      expect(await repo.countUnpublishedRoster(ICU, RANGE)).toBe(1);
      expect(await repo.countUnpublishedRoster(NURSING, RANGE)).toBe(0);
      const nursingRoster = await insertRow(
        "INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2035-10-01', 'DRAFT')",
        [CAMPUS, NURSING],
        "roster_periods",
      );
      try {
        // A draft is still not published.
        expect(await repo.countUnpublishedRoster(ICU, RANGE)).toBe(1);
        await db.execute("UPDATE roster_periods SET status = 'PUBLISHED' WHERE id = ?", [nursingRoster]);
        expect(await repo.countUnpublishedRoster(ICU, RANGE)).toBe(0);
      } finally {
        await deleteRow("roster_periods", nursingRoster);
      }
    } finally {
      await deleteRow("roster_periods", icuRoster);
    }
  });

  it("Rani without a pay line is a warning of ICU only, and stops counting once a line is in force", async () => {
    expect(await repo.countWithoutWageLines(ICU, RANGE)).toBe(1);
    expect(await repo.countWithoutWageLines(NURSING, RANGE)).toBe(0);
    const [[head]] = await db.query("SELECT id FROM pay_heads ORDER BY id LIMIT 1");
    const id = await insertRow(
      "INSERT INTO employee_pay_lines (employee_id, pay_head_id, amount, effective_from) VALUES (?, ?, 1000.00, ?)",
      [RANI, head.id, FROM],
      "employee_pay_lines",
    );
    try {
      expect(await repo.countWithoutWageLines(ICU, RANGE)).toBe(0);
    } finally {
      await deleteRow("employee_pay_lines", id);
    }
  });

  it("another Locked month of the same department blocks, another department's does not", async () => {
    const id = await insertRow(
      "INSERT INTO payroll_periods (campus_id, organization_id, department_id, period_month, status, started_by, job_state) VALUES (?, ?, ?, '2035-09', 'LOCKED', ?, 'DONE')",
      [CAMPUS, ORG, ICU, USER],
      "payroll_periods",
    );
    try {
      expect(await repo.countOtherLockedMonths(ICU, MONTH)).toBe(1);
      // The locking form (the start's) is valid SQL and gives the same answer.
      expect(await repo.countOtherLockedMonths(ICU, MONTH, db, { lock: true })).toBe(1);
      // The locked month itself is not "another" month.
      expect(await repo.countOtherLockedMonths(ICU, "2035-09")).toBe(0);
      // Nursing is in the same organization but has no locked month of its own.
      expect(await repo.countOtherLockedMonths(NURSING, MONTH)).toBe(0);
      // A Finalised month does not block.
      await db.execute("UPDATE payroll_periods SET status = 'FINALISED' WHERE id = ?", [id]);
      expect(await repo.countOtherLockedMonths(ICU, MONTH)).toBe(0);
    } finally {
      await deleteRow("payroll_periods", id);
    }
  });

  it("a department with no paying person has no blockers", async () => {
    const [[type]] = await db.query("SELECT id FROM leave_types WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
    // Rani's pending items exist (with Nursing's snapshot), yet neither Nursing (which pays nobody) nor the empty department counts them.
    const leave = await insertRow(
      `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, department_id, leave_type_id, from_date, to_date, leave_days, reason, status, applied_by)
       VALUES (?, ?, 2035, ?, ?, ?, ?, ?, '2035-10-03', '2035-10-03', 1.0, 'test', 'PENDING', ?)`,
      [CAMPUS, requestNo(), RANI_EMPLOYMENT, RANI, ORG, NURSING, type.id, USER],
      "leave_applications",
    );
    try {
      for (const department of [EMPTY, NURSING]) {
        expect(await repo.countPendingRegularizations(department, RANGE)).toBe(0);
        expect(await repo.countPendingOneHour(department, RANGE)).toBe(0);
        expect(await repo.countPendingLeave(department, RANGE)).toBe(0);
        expect(await repo.countUnpublishedRoster(department, RANGE)).toBe(0);
        expect(await repo.countWithoutWageLines(department, RANGE)).toBe(0);
        expect(await repo.countOtherLockedMonths(department, MONTH)).toBe(0);
      }
    } finally {
      await deleteRow("leave_applications", leave);
    }
  });
});
