import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as repo from "@/features/payroll/repositories/payrollRunRepository";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

// The run's people per DEPARTMENT (design-hr-payroll-by-department 4.3: one payslip, paid by the department of the last employed day).
// Everything lives in a fresh organization with three fresh departments, in a month far from real data (October 2032, 31 days), and is deleted at the end:
//   Rani     Nursing until 11 Oct, ICU from 12 Oct                          -> ICU
//   Meena    Housekeeping the whole month                                   -> Housekeeping
//   Arun     leaves on 20 Oct; Nursing until 15 Oct, ICU from 16 Oct        -> ICU
//   Devi     leaves on 14 Oct; Nursing until 14 Oct, ICU from 15 Oct        -> Nursing (the ICU row starts after her last day)
//   Kiran    leaves on 10 Oct; Nursing ended 30 Sep, ICU from 20 Oct        -> no department (no assignment on any employed day): in no run
//   Old      left on 15 Sep (not employed in October)                       -> in no run
const MONTH = "2032-10";
const FROM = "2032-01-05";
let CAMPUS;
let ORG;
let NURSING;
let ICU;
let HOUSEKEEPING;
let DESIGNATION;
let USER;
let PERIOD;
let HEAD;
const TERMS = {}; // name -> employees.id
const EMPLOYMENTS = {}; // name -> employments.id
const PERSONS = [];

async function newDepartment(name) {
  const [result] = await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("PR").slice(0, 28), unique(name)]);
  return Number(result.insertId);
}

// assignments: [[departmentId, from, to]]
async function newTerm(name, { status = "ACTIVE", leftOn = null } = {}, assignments) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(`Payroll run ${name}`)]);
  PERSONS.push(Number(person.insertId));
  const id = await createTestEmployee({ campusId: CAMPUS, personId: person.insertId, organizationId: ORG, termStart: FROM, status, leftOn });
  TERMS[name] = id;
  const [[row]] = await db.query("SELECT employment_id FROM employees WHERE id = ?", [id]);
  EMPLOYMENTS[name] = Number(row.employment_id);
  for (const [departmentId, from, to] of assignments) {
    await db.execute(
      "INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, ?)",
      [id, ORG, departmentId, DESIGNATION, from, to],
    );
  }
}

// Every page of a department's run (keyset, `limit` per page) -> the employee ids in list order.
async function listAll(departmentId, limit = 2) {
  const ids = [];
  let after = 0;
  for (let guard = 0; guard < 50; guard += 1) {
    const page = await repo.listEmployeesForDepartment({ departmentId, month: MONTH, afterEmployeeId: after, limit });
    ids.push(...page.map((e) => e.employeeId));
    if (page.length < limit) break;
    after = page[page.length - 1].employeeId;
  }
  return ids;
}

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[desg]] = await db.query("SELECT id FROM designations ORDER BY id LIMIT 1");
  DESIGNATION = Number(desg.id);
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  USER = user.id;
  const [org] = await db.execute("INSERT INTO organizations (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, unique("PRR"), "Payroll run by department test"]);
  ORG = Number(org.insertId);
  NURSING = await newDepartment("Nursing");
  ICU = await newDepartment("ICU");
  HOUSEKEEPING = await newDepartment("Housekeeping");

  await newTerm("Rani", {}, [[NURSING, FROM, "2032-10-11"], [ICU, "2032-10-12", null]]);
  await newTerm("Meena", {}, [[HOUSEKEEPING, FROM, null]]);
  await newTerm("Arun", { status: "LEFT", leftOn: "2032-10-20" }, [[NURSING, FROM, "2032-10-15"], [ICU, "2032-10-16", null]]);
  await newTerm("Devi", { status: "LEFT", leftOn: "2032-10-14" }, [[NURSING, FROM, "2032-10-14"], [ICU, "2032-10-15", null]]);
  await newTerm("Kiran", { status: "LEFT", leftOn: "2032-10-10" }, [[NURSING, FROM, "2032-09-30"], [ICU, "2032-10-20", null]]);
  await newTerm("Old", { status: "LEFT", leftOn: "2032-09-15" }, [[NURSING, FROM, null]]);

  const [[head]] = await db.query("SELECT id, nature FROM pay_heads ORDER BY id LIMIT 1");
  HEAD = head;
  const [period] = await db.execute(
    "INSERT INTO payroll_periods (campus_id, organization_id, department_id, period_month, status, started_by, job_state) VALUES (?, ?, ?, ?, 'LOCKED', ?, 'RUNNING')",
    [CAMPUS, ORG, ICU, MONTH, USER],
  );
  PERIOD = period.insertId;
}, 60_000);

afterAll(async () => {
  try {
    if (PERIOD) {
      await repo.deleteLinesOfPeriod(PERIOD, db);
      await db.execute("DELETE FROM payroll_periods WHERE id = ?", [PERIOD]);
    }
    const ids = Object.values(TERMS);
    if (ids.length > 0) {
      await db.query("DELETE FROM employment_assignments WHERE employee_id IN (?)", [ids]);
      await db.query("DELETE FROM employees WHERE id IN (?)", [ids]);
    }
    const employments = Object.values(EMPLOYMENTS);
    if (employments.length > 0) await db.query("DELETE FROM employments WHERE id IN (?)", [employments]);
    if (PERSONS.length > 0) await db.query("DELETE FROM persons WHERE id IN (?)", [PERSONS]);
    const departments = [NURSING, ICU, HOUSEKEEPING].filter(Boolean);
    if (departments.length > 0) await db.query("DELETE FROM departments WHERE id IN (?)", [departments]);
    if (ORG) await db.execute("DELETE FROM organizations WHERE id = ?", [ORG]);
  } finally {
    await closePool();
  }
}, 60_000);

const line = (patch = {}) => ({
  periodId: PERIOD, employeeId: TERMS.Rani, employmentId: EMPLOYMENTS.Rani, assignmentId: null, daysInPeriod: 31, paidDays: 14.5, lopDays: 0.5,
  gross: "14500.00", deductions: "1500.00", net: "13000.00", status: "OK", note: null, ...patch,
});

describe("payrollRunRepository: the paying people of a department in a month", () => {
  it("listEmployeesForDepartment: Rani is listed by ICU and not by Nursing", async () => {
    const icu = await repo.listEmployeesForDepartment({ departmentId: ICU, month: MONTH, afterEmployeeId: 0, limit: 500 });
    expect(icu).toContainEqual(expect.objectContaining({ employeeId: TERMS.Rani, employmentId: EMPLOYMENTS.Rani, campusId: CAMPUS, status: "ACTIVE", termStart: FROM, leftOn: null, startedOn: FROM }));
    const nursing = await repo.listEmployeesForDepartment({ departmentId: NURSING, month: MONTH, afterEmployeeId: 0, limit: 500 });
    expect(nursing.map((e) => e.employeeId)).not.toContain(TERMS.Rani);
  });

  it("across all departments of an organization every employee term in the month is listed exactly once", async () => {
    const [departments] = await db.query("SELECT id FROM departments WHERE organization_id = ? ORDER BY id", [ORG]);
    const byDepartment = new Map();
    for (const d of departments) byDepartment.set(Number(d.id), await listAll(Number(d.id)));
    const listed = [...byDepartment.values()].flat();

    // Each paying person once, in the department of the last employed day.
    expect(byDepartment.get(ICU).sort((a, b) => a - b)).toEqual([TERMS.Rani, TERMS.Arun].sort((a, b) => a - b));
    expect(byDepartment.get(NURSING)).toEqual([TERMS.Devi]);
    expect(byDepartment.get(HOUSEKEEPING)).toEqual([TERMS.Meena]);
    expect(new Set(listed).size).toBe(listed.length); // nobody twice
    expect(listed.sort((a, b) => a - b)).toEqual([TERMS.Rani, TERMS.Meena, TERMS.Arun, TERMS.Devi].sort((a, b) => a - b)); // nobody missed

    // Independently: every term of the organization's people that is employed on some day of the month and has an assignment on such a day.
    const ids = Object.values(TERMS);
    const [[inMonth]] = await db.query(
      `SELECT COUNT(*) AS n FROM employees e JOIN employments m ON m.id = e.employment_id
        WHERE e.id IN (?) AND e.term_start <= '2032-10-31' AND (e.left_on IS NULL OR e.left_on >= '2032-10-01')
          AND EXISTS (SELECT 1 FROM employment_assignments a WHERE a.employee_id = e.id AND a.effective_from <= LEAST('2032-10-31', COALESCE(e.left_on, '9999-12-31'))
                       AND COALESCE(a.effective_to, '9999-12-31') >= '2032-10-01')`,
      [ids],
    );
    expect(listed.length).toBe(Number(inMonth.n));

    // The counts agree with the lists.
    let counted = 0;
    for (const d of departments) counted += await repo.countEmployeesForDepartment({ departmentId: Number(d.id), month: MONTH });
    expect(counted).toBe(listed.length);
  });

  it("a term in the month with no assignment on any employed day (Kiran) and a term that ended before the month are in no run, and nothing fails", async () => {
    for (const departmentId of [NURSING, ICU, HOUSEKEEPING]) {
      const listed = await listAll(departmentId, 500);
      expect(listed).not.toContain(TERMS.Kiran);
      expect(listed).not.toContain(TERMS.Old);
    }
  });

  it("pages by keyset (id after the given one) and is bounded by the limit", async () => {
    const first = await repo.listEmployeesForDepartment({ departmentId: ICU, month: MONTH, afterEmployeeId: 0, limit: 1 });
    expect(first).toHaveLength(1);
    const rest = await repo.listEmployeesForDepartment({ departmentId: ICU, month: MONTH, afterEmployeeId: first[0].employeeId, limit: 500 });
    expect(rest.map((e) => e.employeeId)).not.toContain(first[0].employeeId);
    expect(rest.every((e) => e.employeeId > first[0].employeeId)).toBe(true);
  });

  it("does not list a term for a month before it started", async () => {
    const page = await repo.listEmployeesForDepartment({ departmentId: NURSING, month: "2031-12", afterEmployeeId: 0, limit: 500 });
    expect(page).toEqual([]);
    expect(await repo.countEmployeesForDepartment({ departmentId: NURSING, month: "2031-12" })).toBe(0);
  });

  it("gives the assignment spans of the term clipped to the range, with the department and organization of each", async () => {
    const spans = await repo.assignmentSpans(TERMS.Rani, "2032-10-01", "2032-10-31");
    expect(spans.map(({ departmentId, organizationId, from, to }) => ({ departmentId, organizationId, from, to }))).toEqual([
      { departmentId: NURSING, organizationId: ORG, from: "2032-10-01", to: "2032-10-11" },
      { departmentId: ICU, organizationId: ORG, from: "2032-10-12", to: "2032-10-31" },
    ]);
    expect(spans.every((s) => Number.isInteger(s.assignmentId))).toBe(true);
  });
});

describe("payrollRunRepository: masters read by the calculation", () => {
  it("reads the nature of pay heads", async () => {
    expect((await repo.listHeadNatures([HEAD.id])).get(Number(HEAD.id))).toBe(HEAD.nature);
    expect(await repo.listHeadNatures([])).toEqual(new Map());
  });

  it("lists the codes of unpaid leave types (LWP is seeded unpaid)", async () => {
    const codes = await repo.listUnpaidLeaveCodes(CAMPUS);
    const [[lwp]] = await db.query("SELECT COUNT(*) AS n FROM leave_types WHERE campus_id = ? AND code = 'LWP' AND is_paid = 0", [CAMPUS]);
    if (Number(lwp.n) > 0) expect(codes).toContain("LWP");
  });
});

describe("payrollRunRepository: lines and items", () => {
  it("inserts a line once (a repeated insert is a no-op answering null), its items, and reads it back by page with amounts as strings", async () => {
    const id = await repo.insertLine(line());
    expect(id).toBeGreaterThan(0);
    expect(await repo.insertLine(line({ gross: "99999.00" }))).toBeNull();
    await repo.insertItems(id, [
      { payHeadId: HEAD.id, headName: "Basic", kind: "EARNING", amount: "14500.00" },
      { payHeadId: HEAD.id, headName: "Loan", kind: "DEDUCTION", amount: "1500.00" },
    ], db);
    const [items] = await db.query("SELECT kind, amount FROM payroll_run_line_items WHERE run_line_id = ? ORDER BY id", [id]);
    expect(items).toEqual([{ kind: "EARNING", amount: "14500.00" }, { kind: "DEDUCTION", amount: "1500.00" }]);

    const page = await repo.listLinesPage(PERIOD, { page: 1, pageSize: 500 });
    expect(page.pageSize).toBe(100);
    expect(page.total).toBe(1);
    expect(page.rows[0]).toMatchObject({ id, employeeId: TERMS.Rani, paidDays: "14.5", lopDays: "0.5", gross: "14500.00", net: "13000.00", status: "OK" });
    expect(typeof page.rows[0].empNo).toBe("string");
    expect(page.rows[0]).not.toHaveProperty("empId");
    expect(await repo.lastEmployeeIdOfPeriod(PERIOD)).toBe(TERMS.Rani);
  });

  it("excludes a line and includes it again; the summary leaves excluded lines out of the money", async () => {
    const page = await repo.listLinesPage(PERIOD, { page: 1, pageSize: 10 });
    const id = page.rows[0].id;
    expect(await repo.summary(PERIOD)).toEqual({ lines: 1, ok: 1, exceptions: 0, excluded: 0, gross: "14500.00", deductions: "1500.00", net: "13000.00" });
    await repo.setExcluded(id, "Paid outside the run", db);
    expect(await repo.findLine(id)).toMatchObject({ status: "EXCLUDED", excludeReason: "Paid outside the run" });
    expect(await repo.summary(PERIOD)).toEqual({ lines: 1, ok: 0, exceptions: 0, excluded: 1, gross: "0.00", deductions: "0.00", net: "0.00" });
    await repo.setExcluded(id, null, db);
    expect(await repo.findLine(id)).toMatchObject({ status: "OK", excludeReason: null });
  });

  it("a locking findLine sees what another request committed after the transaction's first plain read; a plain one keeps the old view", async () => {
    const id = (await repo.listLinesPage(PERIOD, { page: 1, pageSize: 10 })).rows[0].id;
    const other = await db.getConnection();
    try {
      await other.beginTransaction();
      expect((await repo.findLine(id, other)).status).toBe("OK"); // the read view of this transaction is fixed here
      await repo.setExcluded(id, "Paid outside the run", db); // another request commits the exclusion
      expect((await repo.findLine(id, other)).status).toBe("OK"); // a plain read: still the old view (this is what let two exclusions both pass)
      expect(await repo.findLine(id, other, { forUpdate: true })).toMatchObject({ status: "EXCLUDED", excludeReason: "Paid outside the run" }); // the latest committed row
    } finally {
      await other.rollback();
      other.release();
      await repo.setExcluded(id, null, db);
    }
  });

  it("including again restores OK for a line whose only note is the loss-of-pay note, and EXCEPTION for an exception note", async () => {
    const id = (await repo.listLinesPage(PERIOD, { page: 1, pageSize: 10 })).rows[0].id;
    for (const [note, expected] of [["2 loss-of-pay day(s)", "OK"], ["0.5 loss-of-pay day(s)", "OK"], ["Net pay is below zero; 2 loss-of-pay day(s)", "EXCEPTION"], ["No pay lines in force", "EXCEPTION"]]) {
      await db.execute("UPDATE payroll_run_lines SET note = ? WHERE id = ?", [note, id]);
      await repo.setExcluded(id, "Check", db);
      await repo.setExcluded(id, null, db);
      expect((await repo.findLine(id)).status).toBe(expected);
    }
    await db.execute("UPDATE payroll_run_lines SET note = NULL, status = 'OK' WHERE id = ?", [id]);
  });

  it("deletes the lines and items of the period", async () => {
    await repo.deleteLinesOfPeriod(PERIOD, db);
    expect((await repo.listLinesPage(PERIOD)).total).toBe(0);
    expect(await repo.summary(PERIOD)).toMatchObject({ lines: 0, gross: "0.00" });
  });
});
