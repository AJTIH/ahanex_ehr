import { hash } from "@node-rs/argon2";
import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { expect, open, signIn, test } from "./support/test.js";

// Leave on the attendance sheets (migrations 0075-0077 for My attendance, 0080 leave applications and 0081 the sheet codes of a leave type must be applied). One
// employee of this spec only, a duty shift, a PUBLISHED roster for three days of LAST month, an APPROVED leave application on the first day, a WAITING one on the
// second and nothing on the third are written straight to the tables, so the spec does not depend on the seed or other specs. A login linked to that person
// opens My attendance: the approved day shows the leave type's code with its name in the legend, the waiting day stays A with "Leave waiting for approval", the
// old absent day shows UA, and the Leave and Unauthorised tiles read 1.0 and 1.
const STAMP = Date.now().toString(36).toUpperCase();
const PERSON_NAME = `E2E Leave Sheet Person ${STAMP}`;
const TYPE_NAME = `E2E Sheet Leave ${STAMP}`;
const SHEET_CODE = `LS${STAMP}`.slice(0, 8);
const EMPLOYEE = { username: "e2e_leavesheet_emp", password: "E2e-LeaveSheet-Pass-1", displayName: "E2E Leave Sheet Employee" };
const ROLE = ["E2E_LEAVESHEET", "E2E leave sheet", ["CAMPUS.ACCESS", "HR.MYATTEND.ACCESS"]];

// Last month in India time: the screen refuses a future month and the days must be old enough for the time to regularise to have passed.
const campusToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const [y, m] = campusToday.split("-").map(Number);
const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
const day = (n) => `${lastMonth}-${String(n).padStart(2, "0")}`;
const joined = new Date(Date.parse(`${campusToday}T00:00:00Z`) - 120 * 86_400_000).toISOString().slice(0, 10);
const applicationBase = 7_000_000_000 + Math.floor(Math.random() * 1_000_000);

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
    const dept = await idBy("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
    const desg = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);

    const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, PERSON_NAME]);
    const term = await createTestEmployee({ campusId: campus, personId: person.insertId, organizationId: hospital, joinedOn: joined }, conn);
    await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, ?)", [term, hospital, dept, desg, joined]);
    const [[row]] = await conn.execute("SELECT employment_id, employee_no FROM employees WHERE id = ?", [term]);
    const employmentId = Number(row.employment_id);

    const [work] = await conn.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [campus, `LA${STAMP}`.slice(0, 18), `E2E leave day shift ${STAMP}`]);
    const [period] = await conn.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status, published_at) VALUES (?, ?, ?, 'PUBLISHED', NOW(3)) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)", [campus, dept, `${lastMonth}-01`]);
    for (const n of [3, 4, 5]) {
      await conn.execute("INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)", [campus, period.insertId, employmentId, term, dept, hospital, day(n), work.insertId]);
    }

    // A leave type whose sheet code HR's list does not know: the legend then explains it by the type's name.
    const [type] = await conn.execute("INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis, attendance_code) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE', ?)", [campus, `LS${STAMP}`.slice(0, 10), TYPE_NAME, SHEET_CODE]);
    const adminId = await idBy("SELECT id FROM users ORDER BY id LIMIT 1");
    let n = 0;
    for (const [date, status] of [[day(3), "APPROVED"], [day(4), "PENDING"]]) {
      const [app] = await conn.execute(
        `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, leave_type_id, from_date, to_date, leave_days, reason, status, applied_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1.0, 'E2E leave on the sheet', ?, ?)`,
        [campus, applicationBase + ++n, y, employmentId, term, hospital, type.insertId, date, date, status, adminId],
      );
      await conn.execute("INSERT INTO leave_application_days (application_id, employment_id, leave_date, day_kind, leave_type_id, days, is_active) VALUES (?, ?, ?, 'LEAVE', ?, 1.0, 1)", [app.insertId, employmentId, date, type.insertId]);
    }

    const [role] = await conn.execute("SELECT id FROM roles WHERE code = ?", [ROLE[0]]);
    let roleId = role[0]?.id;
    if (!roleId) {
      roleId = (await conn.execute("INSERT INTO roles (code, name, is_system) VALUES (?, ?, 0)", [ROLE[0], ROLE[1]]))[0].insertId;
      for (const permission of ROLE[2]) await conn.execute("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, p.id FROM permissions p WHERE p.code = ?", [roleId, permission]);
    }
    if (!(await idBy("SELECT id FROM users WHERE username = ?", [EMPLOYEE.username]))) {
      const passwordHash = await hash(EMPLOYEE.password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 }); // same settings as e2e/global-setup.js
      const [user] = await conn.execute("INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled, person_id) VALUES (?, ?, ?, 0, NULL, 0, ?)", [EMPLOYEE.username, EMPLOYEE.displayName, passwordHash, person.insertId]);
      await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'CAMPUS', NULL)", [user.insertId, roleId, campus]);
    }
  } finally {
    await conn.end();
  }
}

const dayRow = (page, date) => page.locator(`[data-testid="days-table"] tr[data-date="${date}"]`);

test.describe.serial("Leave on My attendance", () => {
  test.beforeAll(seed);

  test("an approved leave day shows the leave type's code, a waiting one stays A, and an old absent day shows UA", async ({ page }) => {
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance?month=${lastMonth}`);
    await expect(page.getByRole("heading", { name: "My attendance" })).toBeVisible();

    const approved = dayRow(page, day(3));
    await expect(approved.getByLabel(TYPE_NAME)).toHaveText(SHEET_CODE);
    await expect(approved).toContainText(`On ${TYPE_NAME}.`);

    const waiting = dayRow(page, day(4));
    await expect(waiting.getByLabel("Absent")).toHaveText("A");
    await expect(waiting).toContainText("Leave waiting for approval");

    const absent = dayRow(page, day(5));
    await expect(absent.getByLabel("Unauthorised absence")).toHaveText("UA");
    await expect(absent).toContainText("Unauthorised absence: no punch, no leave");

    await expect(page.getByTestId("tile-leave")).toContainText("1.0");
    await expect(page.getByTestId("tile-unauthorised")).toContainText("1");
  });

  test("the legend explains the leave code by the leave type's name and UA with HR's words", async ({ page }) => {
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance?month=${lastMonth}`);
    const legend = page.getByRole("list", { name: "Attendance codes used this month" });
    await expect(legend.locator("li", { hasText: SHEET_CODE })).toContainText(TYPE_NAME);
    await expect(legend.locator("li", { hasText: "UA" })).toContainText("Unauthorised absence");
  });

  test("the day's details name the leave", async ({ page }) => {
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance?month=${lastMonth}`);
    await dayRow(page, day(3)).getByRole("button", { name: /^Details of/ }).click();
    await expect(page.getByRole("dialog")).toContainText(TYPE_NAME);
  });
});
