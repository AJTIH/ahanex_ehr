import { hash } from "@node-rs/argon2";
import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { expect, open, signIn, test } from "./support/test.js";

// Leave follow-up (release LR4; migrations 0074-0077 for the roster and attendance, 0080 leave applications, 0081 sheet codes must be applied). Written straight to the
// tables for this spec only: two departments (one headed by the HEAD login, one apart), one employee in each, last month's published roster for both (no punches, so
// the days are absent and, a month later, UA), an approved leave and a waiting one for the first employee, and one application that has waited 30 days at the head's
// step of an approval request (a retired workflow carries it, so no other spec is touched). Three logins: the HEAD of the first department (the role only opens HRM),
// HR (the leave rights, campus-wide) and a PLAIN login with the same role as the head that heads nothing.
// Checks: the Applications list shows the waiting application as Overdue with who it waits for, and Remind sends one reminder a day (the head's bell shows it);
// HR can search for the employee to apply on their behalf; the head's Not applied list shows their own person's UA day and nobody from the other department; the
// calendar says only "On leave" and "Leave waiting for approval"; the PLAIN login is refused both new pages.
const STAMP = Date.now().toString(36).toUpperCase();
const HEAD = { username: "e2e_fu_head", password: "E2e-FuHead-Pass-1", displayName: `E2E Follow Head ${STAMP}` };
const HR = { username: "e2e_fu_hr", password: "E2e-FuHr-Pass-1", displayName: `E2E Follow HR ${STAMP}` };
const PLAIN = { username: "e2e_fu_plain", password: "E2e-FuPlain-Pass-1", displayName: "E2E Follow Plain" };
const HEAD_ROLE = ["E2E_FU_HEAD", "E2E follow-up head role", ["CAMPUS.ACCESS", "HR.MYATTEND.ACCESS"]]; // opens the HRM module; gives no leave right
const HR_ROLE = ["E2E_FU_HR", "E2E follow-up HR role", ["CAMPUS.ACCESS", "HR.LEAVE.ACCESS", "HR.LEAVE.VIEW", "HR.LEAVE.APPLY"]];
const TYPE_NAME = `E2E Follow Sick ${STAMP}`;
const NAMES = { mine: `E2E Follow Mine ${STAMP}`, apart: `E2E Follow Apart ${STAMP}` };

const campusToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const [y, m] = campusToday.split("-").map(Number);
const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
const day = (n) => `${lastMonth}-${String(n).padStart(2, "0")}`;
const joined = new Date(Date.parse(`${campusToday}T00:00:00Z`) - 120 * 86_400_000).toISOString().slice(0, 10);
const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 19).replace("T", " ");
const applicationNo = 8_000_000 + Math.floor(Math.random() * 900_000);
const LABEL = `LV-${y}-${String(applicationNo).padStart(6, "0")}`;

const people = {};

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
    const category = await idBy("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' ORDER BY id LIMIT 1", [campus]);
    const desg = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
    const dept = async (name) => Number((await conn.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [hospital, `F${STAMP}${Math.floor(Math.random() * 9000 + 1000)}`.slice(0, 28), name]))[0].insertId);
    const mineDepartment = await dept(`E2E Follow Mine Dept ${STAMP}`);
    const apartDepartment = await dept(`E2E Follow Apart Dept ${STAMP}`);

    const makePerson = async (name, department) => {
      const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, name]);
      const term = await createTestEmployee({ campusId: campus, personId: person.insertId, organizationId: hospital, joinedOn: joined }, conn);
      await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, ?)", [term, hospital, department, desg, joined]);
      const [[row]] = await conn.execute("SELECT employment_id, employee_no FROM employees WHERE id = ?", [term]);
      return { term, department, employmentId: Number(row.employment_id), empNo: String(row.employee_no), name };
    };
    people.mine = await makePerson(NAMES.mine, mineDepartment);
    people.apart = await makePerson(NAMES.apart, apartDepartment);

    // Last month's published roster for both: a day shift on the 3rd, 4th and 5th; nobody punched, so every day is absent (UA, a month on).
    const [work] = await conn.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [campus, `FU${STAMP}`.slice(0, 18), `E2E follow shift ${STAMP}`]);
    for (const person of [people.mine, people.apart]) {
      const [period] = await conn.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status, published_at) VALUES (?, ?, ?, 'PUBLISHED', NOW(3)) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)", [campus, person.department, `${lastMonth}-01`]);
      for (const n of [3, 4, 5]) {
        await conn.execute("INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)", [campus, period.insertId, person.employmentId, person.term, person.department, hospital, day(n), work.insertId]);
      }
    }

    // A leave type (named so a leak would show), an entitlement so the apply sheet offers it, and the logins.
    const typeCode = `FU${STAMP}`.slice(0, 10);
    const [type] = await conn.execute("INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis, attendance_code) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE', ?)", [campus, typeCode, TYPE_NAME, `X${STAMP}`.slice(0, 8)]);
    await conn.execute("INSERT IGNORE INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, NULL, 0, 0)", [type.insertId, category]);

    const roleOf = async ([code, name, permissions]) => {
      let roleId = await idBy("SELECT id FROM roles WHERE code = ?", [code]);
      if (!roleId) {
        roleId = (await conn.execute("INSERT INTO roles (code, name, is_system) VALUES (?, ?, 0)", [code, name]))[0].insertId;
        for (const permission of permissions) await conn.execute("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, p.id FROM permissions p WHERE p.code = ?", [roleId, permission]);
      }
      return roleId;
    };
    const headRole = await roleOf(HEAD_ROLE);
    const hrRole = await roleOf(HR_ROLE);
    const userIds = {};
    for (const [account, roleId] of [[HEAD, headRole], [HR, hrRole], [PLAIN, headRole]]) {
      let userId = await idBy("SELECT id FROM users WHERE username = ?", [account.username]);
      if (!userId) {
        const passwordHash = await hash(account.password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 }); // same settings as e2e/global-setup.js
        userId = (await conn.execute("INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled, person_id) VALUES (?, ?, ?, 0, NULL, 0, NULL)", [account.username, account.displayName, passwordHash]))[0].insertId;
        await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'CAMPUS', NULL)", [userId, roleId, campus]);
      }
      userIds[account.username] = Number(userId);
    }
    await conn.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, effective_from, is_active) VALUES (?, 'HEAD', ?, '2020-01-01', 1)", [mineDepartment, userIds[HEAD.username]]);

    // For the first employee: an approved leave on the 3rd and a waiting one on the 4th of last month (written straight to the leave tables).
    let sequence = applicationNo;
    const leave = async (status, date, requestId = null, days = 1) => {
      const [app] = await conn.execute(
        `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, department_id, leave_type_id, from_date, to_date, leave_days, reason, status, approval_request_id, applied_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'E2E follow-up chest pain', ?, ?, ?)`,
        [campus, ++sequence, y, people.mine.employmentId, people.mine.term, hospital, people.mine.department, type.insertId, date, date, days, status, requestId, userIds[HR.username]],
      );
      await conn.execute("INSERT INTO leave_application_days (application_id, employment_id, leave_date, day_kind, leave_type_id, days, is_active) VALUES (?, ?, ?, 'LEAVE', ?, ?, 1)", [app.insertId, people.mine.employmentId, date, type.insertId, days]);
      return Number(app.insertId);
    };
    await leave("APPROVED", day(3));
    await leave("PENDING", day(4));

    // The overdue one: it has waited 30 days at the head's step (a retired workflow carries the request, so no other spec is touched).
    const workflowId = Number((await conn.execute("INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, is_active) VALUES (?, ?, 'LEAVE', ?, ?, 'ORGANIZATION', 0)", [campus, hospital, `E2EFU${STAMP}`.slice(0, 38), `E2E follow-up retired ${STAMP}`]))[0].insertId);
    const versionId = Number((await conn.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no, status, published_at) VALUES (?, 1, 'PUBLISHED', NOW(3))", [workflowId]))[0].insertId);
    await conn.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule) VALUES (?, 1, 'Head of department', 'APPROVAL', 'ANY')", [versionId]);
    await conn.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule) VALUES (?, 2, 'HR', 'APPROVAL', 'ANY')", [versionId]);
    const overdueId = await leave("PENDING", "2030-06-10");
    await conn.execute("UPDATE leave_applications SET application_no = ? WHERE id = ?", [applicationNo, overdueId]);
    const [request] = await conn.execute(
      `INSERT INTO approval_requests (campus_id, request_no, document_type, subject_type, subject_id, subject_summary, subject_employee_id, subject_department_id, subject_organization_id, workflow_id, workflow_version_id, status, current_stage_no, requested_by, requested_at)
       VALUES (?, ?, 'LEAVE', 'leave_application', ?, ?, ?, ?, ?, ?, ?, 'PENDING', 1, ?, ?)`,
      [campus, 9_000_000 + Math.floor(Math.random() * 900_000), overdueId, `Emp No ${people.mine.empNo} - ${NAMES.mine}`, people.mine.term, people.mine.department, hospital, workflowId, versionId, userIds[HR.username], thirtyDaysAgo],
    );
    const [stage] = await conn.execute("INSERT INTO approval_request_stages (request_id, stage_no, name, stage_type, completion_rule, status, opened_at) VALUES (?, 1, 'Head of department', 'APPROVAL', 'ANY', 'ACTIVE', ?)", [request.insertId, thirtyDaysAgo]);
    await conn.execute("INSERT INTO approval_request_stages (request_id, stage_no, name, stage_type, completion_rule, status) VALUES (?, 2, 'HR', 'APPROVAL', 'ANY', 'WAITING')", [request.insertId]);
    await conn.execute("INSERT INTO approval_assignments (request_stage_id, user_id, status) VALUES (?, ?, 'PENDING')", [stage.insertId, userIds[HEAD.username]]);
    await conn.execute("UPDATE leave_applications SET approval_request_id = ? WHERE id = ?", [request.insertId, overdueId]);
  } finally {
    await conn.end();
  }
}

test.beforeAll(seed);

test.describe.serial("Leave follow-up", () => {
  test("HR sees the application that waited too long as Overdue, with who it waits for, and Remind sends one reminder a day", async ({ page }) => {
    await signIn(page, HR);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/leave/applications?overdue=1&q=${people.mine.empNo}`);
    await expect(page.getByRole("heading", { name: "Leave applications" })).toBeVisible();
    const row = page.getByRole("row", { name: new RegExp(LABEL) });
    await expect(row).toContainText("Overdue");
    await expect(row).toContainText(`Waiting for ${HEAD.displayName} at Head of department`);
    await expect(row).not.toContainText(TYPE_NAME);

    await row.getByRole("button", { name: `Remind the approvers of ${LABEL}` }).click();
    await expect(page.getByText(new RegExp(`Reminder sent for ${LABEL}`))).toBeVisible();
    await row.getByRole("button", { name: `Remind the approvers of ${LABEL}` }).click();
    await expect(page.getByText("Already reminded today.")).toBeVisible();
  });

  test("the head's bell has the reminder, with the application number and no reason", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/notifications");
    await expect(page.getByText(`Leave application ${LABEL} is waiting for you`)).toBeVisible();
    await expect(page.getByText(/chest pain/i)).toHaveCount(0);
  });

  test("HR finds the employee by Emp No and the apply sheet opens for them", async ({ page }) => {
    await signIn(page, HR);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/leave/applications");
    await page.getByRole("button", { name: "Apply for an employee" }).click();
    await page.getByLabel("Emp No or name").fill(people.mine.empNo);
    await page.getByRole("button", { name: new RegExp(`${people.mine.empNo}\\s*${NAMES.mine}`) }).click();
    await expect(page.getByText(`Apply for leave for Emp No ${people.mine.empNo}`)).toBeVisible();
    await expect(page.getByText(/You are applying on their behalf/)).toBeVisible();
  });

  test("the head's Not applied list shows their own person's absent days as UA and nobody from the other department", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/leave/unapplied?month=${lastMonth}`);
    await expect(page.getByRole("heading", { name: "Leave not applied" })).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(day(5).split("-").reverse().join("-")) })).toContainText("UA"); // the 5th: nothing recorded, no leave
    await expect(page.getByText(people.mine.empNo).first()).toBeVisible();
    await expect(page.getByText(people.apart.empNo)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Apply for them" })).toHaveCount(0); // a head does not apply for people
    // the 3rd (approved leave) and the 4th (leave waiting) are not absences without leave
    await expect(page.getByRole("row", { name: new RegExp(day(3).split("-").reverse().join("-")) })).toHaveCount(0);
    await expect(page.getByRole("row", { name: new RegExp(day(4).split("-").reverse().join("-")) })).toHaveCount(0);
  });

  test("the head's calendar says only 'On leave' and 'Leave waiting for approval', never the kind of leave", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/leave/calendar?month=${lastMonth}`);
    await expect(page.getByRole("heading", { name: "Leave calendar" })).toBeVisible();
    const mine = page.locator(`tr[data-emp="${people.mine.empNo}"]`);
    await expect(mine.getByRole("img", { name: "On leave" })).toHaveCount(1);
    await expect(mine.getByRole("img", { name: "Leave waiting for approval" })).toHaveCount(1);
    await expect(page.locator(`tr[data-emp="${people.apart.empNo}"]`)).toHaveCount(0);
    await expect(page.getByText(TYPE_NAME)).toHaveCount(0);
    await expect(page.getByText(/chest pain/i)).toHaveCount(0);
  });

  test("HR sees both departments on the calendar and the 'Apply for them' button on the Not applied list", async ({ page }) => {
    await signIn(page, HR);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/leave/calendar?month=${lastMonth}&q=E2E%20Follow`);
    await expect(page.locator(`tr[data-emp="${people.mine.empNo}"]`)).toHaveCount(1);
    await expect(page.locator(`tr[data-emp="${people.apart.empNo}"]`)).toHaveCount(1);
    await open(page, `/hr/leave/unapplied?month=${lastMonth}&q=E2E%20Follow`);
    await expect(page.getByRole("button", { name: "Apply for them" }).first()).toBeVisible();
  });

  test("the Not applied and Leave calendar items are in the head's HRM menu, and a login that heads nothing gets the 403 page for both", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr");
    const sidebar = page.locator("[data-slot='sidebar']");
    await sidebar.getByRole("button", { name: "Leave", exact: true }).click(); // the HRM sidebar groups its menus: these are under Leave
    await expect(sidebar.getByRole("link", { name: "Not applied" })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Leave calendar" })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Applications" })).toHaveCount(0); // the Applications list stays HR's

    await page.context().clearCookies();
    await signIn(page, PLAIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr");
    const plainLeave = page.locator("[data-slot='sidebar']").getByRole("button", { name: "Leave", exact: true });
    if (await plainLeave.count()) await plainLeave.click(); // open the Leave group, so "not there" means not there rather than hidden
    await expect(page.locator("[data-slot='sidebar']").getByRole("link", { name: "Not applied" })).toHaveCount(0);
    for (const url of ["/hr/leave/unapplied", "/hr/leave/calendar", "/hr/leave/applications"]) {
      await open(page, url);
      await expect(page.getByRole("heading", { name: /have access/ }), url).toBeVisible();
    }
  });
});
