import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { lastEmployedDay, payingAssignment } from "@/features/payroll/rules/paying-department";
import { payingDepartmentParams, payingDepartmentSql } from "@/features/payroll/repositories/payrollPayingDepartment";
import { monthBoundsOf } from "@/features/payroll/rules/month";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

// The paying-department rule on MySQL: the SQL fragment and the pure function must name the same department for every case, on real rows.
// Everything lives in a fresh organization with two fresh departments (Nursing, ICU), in a month far from real data, and is deleted at the end.

const MONTH = "2034-10";
const BOUNDS = monthBoundsOf(MONTH);
const FROM = "2034-01-02";
let CAMPUS;
let ORG;
let NURSING;
let ICU;
let DESIGNATION;
const PERSONS = [];
const EMPLOYMENTS = [];
const TERMS = new Map(); // case name -> employees.id

// Each case: how the term is made, its assignments ([department key, from, to]) in insertion order, and the paying department expected.
const CASES = [
  { name: "Rani moves from Nursing to ICU on 12 Oct", term: {}, assignments: [["NURSING", FROM, "2034-10-11"], ["ICU", "2034-10-12", null]], expected: "ICU" },
  { name: "leaves on 20 Oct, moved to ICU on 20 Oct", term: { status: "LEFT", leftOn: "2034-10-20" }, assignments: [["NURSING", FROM, "2034-10-19"], ["ICU", "2034-10-20", null]], expected: "ICU" },
  { name: "leaves on 20 Oct, moves to ICU on 21 Oct", term: { status: "LEFT", leftOn: "2034-10-20" }, assignments: [["NURSING", FROM, "2034-10-20"], ["ICU", "2034-10-21", null]], expected: "NURSING" },
  { name: "employment ended on 18 Oct, moved on 19 Oct", term: { endedOn: "2034-10-18" }, assignments: [["NURSING", FROM, "2034-10-18"], ["ICU", "2034-10-19", null]], expected: "NURSING" },
  { name: "employment ended on 18 Oct, moved on 18 Oct", term: { endedOn: "2034-10-18" }, assignments: [["NURSING", FROM, "2034-10-17"], ["ICU", "2034-10-18", null]], expected: "ICU" },
  { name: "ACTIVE term with a term end on 15 Oct ignores it", term: { termEnd: "2034-10-15" }, assignments: [["NURSING", FROM, "2034-10-15"], ["ICU", "2034-10-16", null]], expected: "ICU" },
  { name: "CLOSED term ending 15 Oct stops on it", term: { closed: true, termEnd: "2034-10-15" }, assignments: [["NURSING", FROM, "2034-10-15"], ["ICU", "2034-10-16", null]], expected: "NURSING" },
  { name: "moves on 20 Oct and leaves on 15 Oct", term: { status: "LEFT", leftOn: "2034-10-15" }, assignments: [["NURSING", FROM, "2034-10-19"], ["ICU", "2034-10-20", null]], expected: "NURSING" },
  { name: "joins on 25 Oct with one assignment", term: { termStart: "2034-10-25" }, assignments: [["ICU", "2034-10-25", null]], expected: "ICU" },
  { name: "no assignment overlapping the month", term: {}, assignments: [["NURSING", FROM, "2034-09-30"]], expected: null },
  { name: "left before the month (not employed on any day of it)", term: { status: "LEFT", leftOn: "2034-09-15" }, assignments: [["NURSING", FROM, null]], expected: null },
  { name: "tie on from: the highest assignment id wins", term: {}, assignments: [["NURSING", "2034-10-05", null], ["ICU", "2034-10-05", null]], expected: "ICU" },
];

const departmentOf = (key) => (key === "NURSING" ? NURSING : key === "ICU" ? ICU : null);
const marks = (n) => Array.from({ length: n }, () => "?").join(", ");
const TERM_FROM = "FROM employees e JOIN employments m ON m.id = e.employment_id";

async function makeCase({ name, term, assignments }) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Paying dept")]);
  PERSONS.push(Number(person.insertId));
  const id = await createTestEmployee({
    campusId: CAMPUS,
    personId: person.insertId,
    organizationId: ORG,
    termStart: term.termStart ?? FROM,
    status: term.status ?? "ACTIVE",
    leftOn: term.leftOn ?? null,
  });
  TERMS.set(name, id);
  const [[row]] = await db.query("SELECT employment_id FROM employees WHERE id = ?", [id]);
  EMPLOYMENTS.push(Number(row.employment_id));
  if (term.endedOn) await db.execute("UPDATE employments SET ended_on = ?, end_reason = 'OTHER' WHERE id = ?", [term.endedOn, row.employment_id]);
  if (term.closed) await db.execute("UPDATE employees SET status = 'CLOSED', closed_reason = 'COMPLETED', term_end = ? WHERE id = ?", [term.termEnd, id]);
  else if (term.termEnd) await db.execute("UPDATE employees SET term_end = ? WHERE id = ?", [term.termEnd, id]);
  for (const [key, from, to] of assignments) {
    await db.execute(
      "INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, ?)",
      [id, ORG, departmentOf(key), DESIGNATION, from, to],
    );
  }
}

// The pure function on the rows as stored.
async function pureDepartment(employeeId) {
  const [[term]] = await db.query(
    `SELECT e.status, DATE_FORMAT(e.left_on, '%Y-%m-%d') AS left_on, DATE_FORMAT(e.term_end, '%Y-%m-%d') AS term_end, DATE_FORMAT(m.ended_on, '%Y-%m-%d') AS ended_on
       ${TERM_FROM} WHERE e.id = ?`,
    [employeeId],
  );
  const [rows] = await db.query(
    `SELECT id, organization_id, department_id, DATE_FORMAT(effective_from, '%Y-%m-%d') AS from_day, DATE_FORMAT(effective_to, '%Y-%m-%d') AS to_day
       FROM employment_assignments WHERE employee_id = ? ORDER BY id`,
    [employeeId],
  );
  const assignments = rows.map((r) => ({ assignmentId: Number(r.id), departmentId: Number(r.department_id), organizationId: Number(r.organization_id), from: r.from_day, to: r.to_day ?? null }));
  const lastDay = lastEmployedDay({ leftOn: term.left_on ?? null, termEnd: term.term_end ?? null, status: term.status, endedOn: term.ended_on ?? null }, BOUNDS);
  return payingAssignment(assignments, BOUNDS, lastDay)?.departmentId ?? null;
}

// The SQL fragment on the same rows.
async function sqlDepartment(employeeId) {
  const [[row]] = await db.execute(`SELECT ${payingDepartmentSql("e", "m")} AS department_id ${TERM_FROM} WHERE e.id = ?`, [...payingDepartmentParams(BOUNDS), employeeId]);
  return row.department_id == null ? null : Number(row.department_id);
}

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[desg]] = await db.query("SELECT id FROM designations ORDER BY id LIMIT 1");
  DESIGNATION = Number(desg.id);
  const [org] = await db.execute("INSERT INTO organizations (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, unique("PPD"), "Paying department test"]);
  ORG = Number(org.insertId);
  const dept = async (name) => Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("PD").slice(0, 28), unique(name)]))[0].insertId);
  NURSING = await dept("Nursing");
  ICU = await dept("ICU");
  for (const c of CASES) await makeCase(c);
}, 60_000);

afterAll(async () => {
  try {
    const ids = [...TERMS.values()];
    if (ids.length > 0) {
      await db.query("DELETE FROM employment_assignments WHERE employee_id IN (?)", [ids]);
      await db.query("DELETE FROM employees WHERE id IN (?)", [ids]);
    }
    if (EMPLOYMENTS.length > 0) await db.query("DELETE FROM employments WHERE id IN (?)", [EMPLOYMENTS]);
    if (PERSONS.length > 0) await db.query("DELETE FROM persons WHERE id IN (?)", [PERSONS]);
    if (NURSING || ICU) await db.query("DELETE FROM departments WHERE id IN (?)", [[NURSING, ICU].filter(Boolean)]);
    if (ORG) await db.execute("DELETE FROM organizations WHERE id = ?", [ORG]);
  } finally {
    await closePool();
  }
}, 60_000);

describe("the paying-department rule on MySQL", () => {
  it("the SQL fragment and the pure function agree for every case above, on real rows", async () => {
    for (const c of CASES) {
      const id = TERMS.get(c.name);
      const expected = departmentOf(c.expected);
      expect({ case: c.name, pure: await pureDepartment(id) }).toEqual({ case: c.name, pure: expected });
      expect({ case: c.name, sql: await sqlDepartment(id) }).toEqual({ case: c.name, sql: expected });
    }
  });

  it("the fragment embeds in a WHERE clause with only ? placeholders, matched one to one by its params", () => {
    const sql = payingDepartmentSql("e", "m");
    expect(sql.split("?").length - 1).toBe(payingDepartmentParams(BOUNDS).length);
    expect(sql).not.toMatch(/:[A-Za-z_]/);
    expect(() => payingDepartmentSql("e; DROP", "m")).toThrow();
  });

  it("a term is selected by exactly one department", async () => {
    const ids = [...TERMS.values()];
    const [departments] = await db.query("SELECT id FROM departments WHERE organization_id = ?", [ORG]);
    let paid = 0;
    for (const d of departments) {
      const [[row]] = await db.execute(
        `SELECT COUNT(*) AS n ${TERM_FROM} WHERE e.id IN (${marks(ids.length)}) AND ${payingDepartmentSql("e", "m")} = ?`,
        [...ids, ...payingDepartmentParams(BOUNDS), Number(d.id)],
      );
      paid += Number(row.n);
    }
    // The terms overlapping the month: the term and its employment overlap it and an assignment to the organization does (payrollRunRepository's
    // EMPLOYEES_FROM rule).
    const [[overlapping]] = await db.execute(
      `SELECT COUNT(*) AS n ${TERM_FROM}
        WHERE e.id IN (${marks(ids.length)})
          AND e.term_start <= ? AND (e.left_on IS NULL OR e.left_on >= ?) AND (e.status = 'ACTIVE' OR e.term_end IS NULL OR e.term_end >= ?)
          AND m.started_on <= ? AND COALESCE(m.ended_on, CAST('9999-12-31' AS DATE)) >= ?
          AND EXISTS (SELECT 1 FROM employment_assignments a
                       WHERE a.employee_id = e.id AND a.organization_id = ? AND a.effective_from <= ? AND COALESCE(a.effective_to, CAST('9999-12-31' AS DATE)) >= ?)`,
      [...ids, BOUNDS.last, BOUNDS.first, BOUNDS.first, BOUNDS.last, BOUNDS.first, ORG, BOUNDS.last, BOUNDS.first],
    );
    expect(paid).toBe(Number(overlapping.n));
    expect(paid).toBe(CASES.filter((c) => c.expected !== null).length);
  });
});
