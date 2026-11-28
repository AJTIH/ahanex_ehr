// Reconciles the employee import: the plans (what should be in CHAMS) against the CHAMS database. READ-ONLY on CHAMS; it does not
// connect to the legacy database. Prints counts and em_id only (never a name, a date of birth or a number).
// Usage: node scripts/hr-import/verify-employees.mjs [--campus <code>] [--sample N] [--dir <folder>]
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { parseCsv } from "../../src/features/hr-master/import/csv.js";
import { compareCounts, comparePlanToRows, sampleIds } from "../../src/features/employee/import/employee-verify.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const opsDir = valueOf("--dir") ? path.resolve(valueOf("--dir")) : path.join(root, "database", "ops", "hr-import");
const campusCode = valueOf("--campus") || "TMC";
const sampleSize = Number(valueOf("--sample") || 50);

const orgByBranch = new Map(parseCsv(await fs.readFile(path.join(opsDir, "org-map.csv"), "utf8")).map((r) => [r.branch.trim(), r.organization_code.trim()]));
const entries = (await fs.readFile(path.join(opsDir, "private", "employee-plans.jsonl"), "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const expectedPeople = entries.filter((e) => e.plan && !e.blocking.length);

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4", dateStrings: true });
try {
  await conn.query("SET SESSION TRANSACTION READ ONLY");
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  const campusId = Number(campus.id);
  const emIds = new Set(expectedPeople.map((e) => e.plan.employment.empId));

  const expected = { employments: expectedPeople.length, activeTerms: 0, endedEmployments: 0, byOrg: {} };
  for (const e of expectedPeople) {
    const last = e.plan.terms.at(-1);
    if (last.status === "ACTIVE") expected.activeTerms += 1;
    else expected.endedEmployments += 1;
    const org = orgByBranch.get(last.placement.branch) ?? "UNMAPPED";
    expected.byOrg[org] = (expected.byOrg[org] ?? 0) + 1;
  }

  // Only the people of this import are counted on the CHAMS side (by their legacy Emp ID), so other data does not disturb the check.
  const [mine] = await conn.query("SELECT m.id, m.emp_id, m.ended_on FROM employments m WHERE m.campus_id = ?", [campusId]);
  const loaded = mine.filter((m) => emIds.has(Number(m.emp_id)));
  const [[activeRow]] = await conn.query("SELECT COUNT(DISTINCT m.id) AS n FROM employments m JOIN employees e ON e.employment_id = m.id AND e.status = 'ACTIVE' WHERE m.campus_id = ? AND m.emp_id IN (?)", [campusId, [...emIds]]);
  const [orgRows] = await conn.query(
    `SELECT o.code, COUNT(*) AS n FROM employments m
       JOIN employees e ON e.id = (SELECT x.id FROM employees x WHERE x.employment_id = m.id ORDER BY x.term_start DESC, x.id DESC LIMIT 1)
       JOIN organizations o ON o.id = e.organization_id
      WHERE m.campus_id = ? AND m.emp_id IN (?) GROUP BY o.code`,
    [campusId, [...emIds]],
  );
  const actual = { employments: loaded.length, activeTerms: Number(activeRow.n), endedEmployments: loaded.filter((m) => m.ended_on).length, byOrg: Object.fromEntries(orgRows.map((r) => [r.code, Number(r.n)])) };

  const one = async (sql, params = [campusId]) => Number((await conn.query(sql, params))[0][0].n);
  const problems = {
    "employments with two ACTIVE terms": await one("SELECT COUNT(*) AS n FROM (SELECT employment_id FROM employees WHERE campus_id = ? AND status = 'ACTIVE' GROUP BY employment_id HAVING COUNT(*) > 1) x"),
    "ACTIVE terms of an ended employment": await one("SELECT COUNT(*) AS n FROM employees e JOIN employments m ON m.id = e.employment_id WHERE e.campus_id = ? AND e.status = 'ACTIVE' AND m.ended_on IS NOT NULL"),
    "terms without a placement": await one("SELECT COUNT(*) AS n FROM employees e WHERE e.campus_id = ? AND NOT EXISTS (SELECT 1 FROM employment_assignments a WHERE a.employee_id = e.id)"),
    "terms without a category": await one("SELECT COUNT(*) AS n FROM employees e WHERE e.campus_id = ? AND e.employment_category_id IS NULL"),
    "legacy numbers missing from the number map": await one("SELECT COUNT(*) AS n FROM employees e WHERE e.campus_id = ? AND NOT EXISTS (SELECT 1 FROM legacy_employee_numbers l WHERE l.employee_id = e.id)"),
  };
  const seq = async (type) => one("SELECT COALESCE(MAX(last_number), 0) AS n FROM document_sequences WHERE campus_id = ? AND document_type = ? AND sequence_year = 0", [campusId, type]);
  const sequences = { empId: await seq("EMP_ID"), employeeNo: await seq("EMPLOYEE") };
  const maxima = { empId: await one("SELECT COALESCE(MAX(emp_id), 0) AS n FROM employments WHERE campus_id = ?"), employeeNo: await one("SELECT COALESCE(MAX(employee_no), 0) AS n FROM employees WHERE campus_id = ?") };

  const result = compareCounts(expected, actual, problems, sequences, maxima);
  for (const l of result.lines) console.log(`${l.ok ? "ok  " : "FAIL"} ${l.check}: ${l.detail}`);

  // field-by-field comparison of a repeatable random sample
  const sample = sampleIds(expectedPeople.map((e) => e.emId), sampleSize);
  const mismatches = {};
  let missing = 0;
  for (const emId of sample) {
    const e = expectedPeople.find((x) => x.emId === emId);
    const [[m]] = await conn.query("SELECT m.id, m.emp_id, m.started_on, m.ended_on, m.end_reason, p.full_name, p.mobile_no, p.email FROM employments m JOIN persons p ON p.id = m.person_id WHERE m.campus_id = ? AND m.emp_id = ?", [campusId, e.plan.employment.empId]);
    if (!m) { missing += 1; continue; }
    const [terms] = await conn.query("SELECT e.employee_no, e.status, e.term_start, e.term_end, c.stage FROM employees e JOIN employment_categories c ON c.id = e.employment_category_id WHERE e.employment_id = ?", [m.id]);
    const found = comparePlanToRows(e.plan, {
      person: { fullName: m.full_name, mobileNo: m.mobile_no, email: m.email },
      employment: { empId: m.emp_id, startedOn: m.started_on, endedOn: m.ended_on, endReason: m.end_reason },
      terms: terms.map((t) => ({ employeeNo: t.employee_no, status: t.status, termStart: t.term_start, termEnd: t.term_end, stage: t.stage })),
    });
    for (const f of found) mismatches[f] = (mismatches[f] ?? 0) + 1;
  }
  console.log(`sample of ${sample.length} people: ${missing} missing; field mismatches: ${JSON.stringify(mismatches)}`);
  const sampleOk = missing === 0 && Object.keys(mismatches).length === 0;
  console.log(result.ok && sampleOk ? "VERIFIED" : "NOT VERIFIED");
  process.exitCode = result.ok && sampleOk ? 0 : 1;
} finally {
  await conn.end();
}
