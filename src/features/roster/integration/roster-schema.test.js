import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

let CAMPUS;
let ORG;
let DEPARTMENT;
let SHIFT;
let EMPLOYMENT;
let EMPLOYEE;
let PERIOD;

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  const [d] = await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("RS").slice(0, 28), unique("Roster dept")]);
  DEPARTMENT = Number(d.insertId);
  const [s] = await db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '08:00', '14:00')", [CAMPUS, unique("S").slice(0, 18), unique("Shift")]);
  SHIFT = Number(s.insertId);
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  EMPLOYEE = await createTestEmployee({ campusId: CAMPUS, personId: p.insertId, organizationId: ORG });
  EMPLOYMENT = Number((await one("SELECT employment_id FROM employees WHERE id = ?", [EMPLOYEE])).employment_id);
  const [period] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month) VALUES (?, ?, '2027-03-01')", [CAMPUS, DEPARTMENT]);
  PERIOD = Number(period.insertId);
});
afterAll(closePool);

const insertEntry = (slot = 1, date = "2027-03-05") =>
  db.execute(
    "INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [CAMPUS, PERIOD, EMPLOYMENT, EMPLOYEE, DEPARTMENT, ORG, date, slot, SHIFT],
  );

// Migration 0074 against a real MySQL.
describe("migration 0074 - duty roster", () => {
  it("allows one period per department and month, and only on the 1st", async () => {
    await expect(db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month) VALUES (?, ?, '2027-03-01')", [CAMPUS, DEPARTMENT])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month) VALUES (?, ?, '2027-04-02')", [CAMPUS, DEPARTMENT])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  });

  it("refuses a second entry for the same employment, date and slot, and a slot outside 1-9", async () => {
    await insertEntry(1, "2027-03-05");
    await expect(insertEntry(1, "2027-03-05")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertEntry(2, "2027-03-05")).resolves.toBeTruthy(); // room for a double shift
    await expect(insertEntry(10, "2027-03-06")).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  });

  it("keeps the history append-only: no updated_at column", async () => {
    const [columns] = await db.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'roster_entry_history'");
    const names = columns.map((c) => c.COLUMN_NAME);
    expect(names).toContain("batch_id");
    expect(names).not.toContain("updated_at");
  });

  it("creates the four rights and gives them to the right roles", async () => {
    const grants = async (role) => {
      const [rows] = await db.execute(
        "SELECT p.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.code = ? AND p.code LIKE 'HR.ROSTER.%' ORDER BY p.code",
        [role],
      );
      return rows.map((r) => r.code);
    };
    const all = ["HR.ROSTER.ACCESS", "HR.ROSTER.EDIT", "HR.ROSTER.PUBLISH", "HR.ROSTER.VIEW"];
    const edit = ["HR.ROSTER.ACCESS", "HR.ROSTER.EDIT", "HR.ROSTER.VIEW"];
    expect(await grants("SUPER_ADMIN")).toEqual(all);
    expect(await grants("ADMIN")).toEqual(all);
    expect(await grants("ROSTER_HEAD")).toEqual(all);
    expect(await grants("ROSTER_INCHARGE")).toEqual(edit);
    expect(await grants("HR_MANAGER")).toEqual(edit);
  });
});
