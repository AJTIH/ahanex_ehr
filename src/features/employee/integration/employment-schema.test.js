import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let ORG;
let PERMANENT;
beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  PERMANENT = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' ORDER BY id LIMIT 1", [CAMPUS])).id);
});
afterAll(closePool);

// Numbers far above anything the sequences issue, so these rows never collide with other tests.
let counter = 0;
const next = () => 7_000_000_000 + Math.floor(Math.random() * 1_000_000) * 100 + ++counter;

async function person() {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return result.insertId;
}
async function employment(personId = null, patch = {}) {
  const pid = personId ?? (await person());
  const [result] = await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on, ended_on, end_reason) VALUES (?, ?, ?, '2026-01-01', ?, ?)", [
    CAMPUS, pid, patch.empId ?? next(), patch.endedOn ?? null, patch.endReason ?? null,
  ]);
  return { id: result.insertId, personId: pid };
}
async function term(emp, patch = {}) {
  const [result] = await db.execute(
    `INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, status, left_on, closed_reason)
     VALUES (?, ?, ?, ?, ?, ?, '2026-01-01', ?, ?, ?)`,
    [CAMPUS, emp.personId, emp.id, PERMANENT, ORG, patch.employeeNo ?? next(), patch.status ?? "ACTIVE", patch.leftOn ?? null, patch.closedReason ?? null],
  );
  return result.insertId;
}

// The schema of migration 0044 against a real MySQL.
describe("migration 0044 — employments, terms and probations", () => {
  it("allows only ONE active term per employment, but any number of closed ones", async () => {
    const emp = await employment();
    await term(emp, { status: "CLOSED", closedReason: "RENEWED" });
    await term(emp, { status: "CLOSED", closedReason: "CONVERTED" });
    await term(emp);
    await expect(term(emp)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("refuses a CLOSED term without a reason and a LEFT term without a date, and the reverse", async () => {
    const emp = await employment();
    await expect(term(emp, { status: "CLOSED" })).rejects.toBeTruthy();
    await expect(term(emp, { status: "LEFT" })).rejects.toBeTruthy();
    await expect(term(emp, { status: "ACTIVE", closedReason: "RENEWED" })).rejects.toBeTruthy();
    await expect(term(emp, { status: "LEFT", leftOn: "2026-06-30" })).resolves.toBeTruthy();
  });

  it("refuses an employment that has an end date without a reason, or a reason without a date", async () => {
    await expect(employment(null, { endedOn: "2026-06-30" })).rejects.toBeTruthy();
    await expect(employment(null, { endReason: "RESIGNED" })).rejects.toBeTruthy();
    await expect(employment(null, { endedOn: "2026-06-30", endReason: "RESIGNED" })).resolves.toBeTruthy();
  });

  it("refuses the same Emp ID twice in a campus and the same Emp No twice", async () => {
    const empId = next();
    await employment(null, { empId });
    await expect(employment(null, { empId })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    const first = await employment();
    const no = next();
    await term(first, { employeeNo: no });
    await expect(term(await employment(), { employeeNo: no })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("stores an Emp No above 2^31", async () => {
    const emp = await employment();
    const id = await term(emp, { employeeNo: 5_000_000_000 + next() });
    const stored = await one("SELECT employee_no FROM employees WHERE id = ?", [id]);
    expect(Number(stored.employee_no)).toBeGreaterThan(2 ** 31);
  });

  it("keeps a probation row per term and an extension of at most 120 days", async () => {
    const id = await term(await employment());
    await db.execute("INSERT INTO employee_probations (employee_id, started_on, base_days, extension_days) VALUES (?, '2026-01-01', 180, 60)", [id]);
    await expect(db.execute("INSERT INTO employee_probations (employee_id, started_on, base_days) VALUES (?, '2026-01-01', 180)", [id])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    const other = await term(await employment());
    await expect(db.execute("INSERT INTO employee_probations (employee_id, started_on, base_days, extension_days) VALUES (?, '2026-01-01', 180, 121)", [other])).rejects.toBeTruthy();
  });

  it("records the organization on every assignment", async () => {
    const id = await term(await employment());
    const dept = await one("SELECT d.id, d.organization_id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? LIMIT 1", [CAMPUS]);
    const desg = dept ? await one("SELECT id FROM designations WHERE organization_id = ? LIMIT 1", [dept.organization_id]) : null;
    if (!dept || !desg) return; // a bare test database without master rows has nothing to link
    await expect(db.execute("INSERT INTO employment_assignments (employee_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, '2026-01-01')", [id, dept.id, desg.id])).rejects.toBeTruthy(); // organization_id is required
    await expect(db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-01')", [id, ORG, dept.id, desg.id])).resolves.toBeTruthy();
  });

  it("has no employee left without an employment or a category (the backfill)", async () => {
    const orphans = await one("SELECT COUNT(*) AS n FROM employees WHERE employment_id IS NULL OR employment_category_id IS NULL");
    expect(Number(orphans.n)).toBe(0);
  });
});
