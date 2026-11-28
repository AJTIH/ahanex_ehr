import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { nextEmployeeNo } from "../../../../test-support/employees.js";

// Migration 0080 (leave applications) against a real MySQL.
let CAMPUS;
let ORG;
let CATEGORY;
let TYPE;
let employmentId;
let employeeId;
let userId;

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  CATEGORY = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  TYPE = Number((await db.execute("INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE')", [CAMPUS, unique("S").slice(-10), unique("Schema type")]))[0].insertId);
  const person = (await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Schema person")]))[0].insertId;
  employmentId = Number((await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2025-01-01')", [CAMPUS, person, nextEmployeeNo() + 10_000_000_000]))[0].insertId);
  employeeId = Number((await db.execute("INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, status) VALUES (?, ?, ?, ?, ?, ?, '2025-01-01', 'ACTIVE')", [CAMPUS, person, employmentId, CATEGORY, ORG, nextEmployeeNo()]))[0].insertId);
  userId = Number((await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, 'Schema', 'x', 'ACTIVE')", [unique("it_schema").toLowerCase()]))[0].insertId);
});
afterAll(closePool);

async function newApplication() {
  const [result] = await db.execute(
    `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, leave_type_id, from_date, to_date, leave_days, reason, applied_by)
     VALUES (?, ?, 2027, ?, ?, ?, ?, '2027-02-01', '2027-02-02', 2.0, 'Family event', ?)`,
    [CAMPUS, Math.floor(Math.random() * 1_000_000_000) + 1, employmentId, employeeId, ORG, TYPE, userId],
  );
  return Number(result.insertId);
}
const day = (applicationId, date, active = 1) =>
  db.execute("INSERT INTO leave_application_days (application_id, employment_id, leave_date, day_kind, leave_type_id, days, is_active) VALUES (?, ?, ?, 'LEAVE', ?, 1.0, ?)", [applicationId, employmentId, date, TYPE, active]);

describe("migration 0080 - leave applications", () => {
  it("creates the two tables and stores an application as PENDING with no flags", async () => {
    const id = await newApplication();
    const row = await one("SELECT status, rule_flags, needs_director, session FROM leave_applications WHERE id = ?", [id]);
    expect(row).toMatchObject({ status: "PENDING", rule_flags: "", needs_director: 0, session: "FULL" });
  });

  it("allows the same number in another year (the number restarts every year) but not twice in one year", async () => {
    const number = 3_000_000_000 + Math.floor(Math.random() * 1_000_000);
    const insert = (year) =>
      db.execute(
        `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, leave_type_id, from_date, to_date, leave_days, reason, applied_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, '2027-05-03', '2027-05-03', 1.0, 'Number test', ?)`,
        [CAMPUS, number, year, employmentId, employeeId, ORG, TYPE, userId],
      );
    await insert(2027);
    await insert(2028);
    await expect(insert(2027)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("refuses an application that ends before it starts", async () => {
    await expect(db.execute(
      `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, leave_type_id, from_date, to_date, leave_days, reason, applied_by)
       VALUES (?, ?, 2027, ?, ?, ?, ?, '2027-03-05', '2027-03-01', 1.0, 'x', ?)`,
      [CAMPUS, 2_000_000_001, employmentId, employeeId, ORG, TYPE, userId],
    )).rejects.toMatchObject({ code: expect.stringMatching(/ER_CHECK_CONSTRAINT_VIOLATED|ER_CONSTRAINT_FAILED/) });
  });

  it("refuses two live leaves on one day for one employment, and allows the day again once the first is inactive", async () => {
    const first = await newApplication();
    const second = await newApplication();
    await day(first, "2027-04-10");
    await expect(day(second, "2027-04-10")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await db.execute("UPDATE leave_application_days SET is_active = 0 WHERE application_id = ?", [first]);
    await day(second, "2027-04-10");
    await day(first, "2027-04-11", 0);
    await day(second, "2027-04-11", 0); // two inactive rows on one day do not collide
  });

  it("sets the day-limit flags of the policy's types", async () => {
    const rows = await db.query("SELECT code, exempt_from_day_limits AS exempt, requires_director AS director FROM leave_types WHERE campus_id = ? AND code IN ('ML','CNFL','ESI','SLP','SLW','CL')", [CAMPUS]);
    const byCode = new Map(rows[0].map((r) => [r.code, r]));
    for (const code of ["ML", "CNFL", "ESI", "SLP", "SLW"]) if (byCode.has(code)) expect(Number(byCode.get(code).exempt), code).toBe(1);
    for (const code of ["ESI", "SLP", "SLW"]) if (byCode.has(code)) expect(Number(byCode.get(code).director), code).toBe(1);
    if (byCode.has("CL")) expect([Number(byCode.get("CL").exempt), Number(byCode.get("CL").director)]).toEqual([0, 0]);
  });

  it("adds the three switches (default on), the three rights and the Employee role", async () => {
    const settings = await db.query("SELECT setting_key, setting_value FROM app_settings WHERE setting_key IN ('hr.leave_max_consecutive_rule_enabled','hr.leave_director_rule_enabled','hr.leave_window_rule_enabled')");
    expect(settings[0].map((r) => r.setting_value)).toEqual(["1", "1", "1"]);
    const rights = await db.query("SELECT code FROM permissions WHERE code IN ('HR.MYLEAVE.ACCESS','HR.LEAVE.APPLY','HR.LEAVE.CANCEL')");
    expect(rights[0]).toHaveLength(3);
    const admin = await one("SELECT COUNT(*) AS n FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.code = 'ADMIN' AND p.code = 'HR.LEAVE.CANCEL'");
    expect(Number(admin.n)).toBe(1);
    const employee = await db.query("SELECT p.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.code = 'EMPLOYEE' ORDER BY p.code");
    expect(employee[0].map((r) => r.code)).toEqual(["APPROVAL_INBOX.ACCESS", "HR.MYATTEND.ACCESS", "HR.MYLEAVE.ACCESS"]);
  });
});
