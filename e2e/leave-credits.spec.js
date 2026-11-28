import { hash } from "@node-rs/argon2";
import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Leave credits and balances (migration 0073 must be applied: leave_balance_entries, leave_types.year_basis, the hr.leave_* settings and the
// HR.LEAVE.* rights). One leave type and one employee of this spec only are written straight to the tables, so the spec does not depend on what
// the seed or other specs left behind: the admin allows the leave type for the Permanent category with a monthly rule, runs Process credits for
// that one employee (Emp No), then reads the days on Balances and on the employee's leave page; a signed-in employee linked to that person sees the
// "My leave balance" card on the dashboard.
const STAMP = Date.now().toString(36).toUpperCase();
const CODE = `LC${STAMP}`.slice(0, 10); // a leave type code is at most 10 letters and digits
const TYPE_NAME = `E2E Credit Leave ${STAMP}`;
const PERSON_NAME = `E2E Leave Person ${STAMP}`;
const EMPLOYEE = { username: "e2e_leave_emp", password: "E2e-LeaveEmp-Pass-1", displayName: "E2E Leave Employee" };
const EMPLOYEE_ROLE = ["E2E_LEAVE_EMP", "E2E leave employee", ["CAMPUS.ACCESS"]];
const ACCRUAL_KEY = "hr.leave_accrual_start_date";

// Campus-local calendar day, the same rule the pages use (the as-of box is limited to today or earlier).
const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dayOffset = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
// Joined about two and a half months ago, so at least two monthly credits are due today whatever the run date; crediting starts that day.
const JOINED = dayOffset(-75);

let employeeNo;
let employmentId;
let permanentCategoryId;
let originalAccrualStart = null;

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
    permanentCategoryId = await idBy("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' ORDER BY id LIMIT 1", [campus]);

    // Crediting starts on 2027-01-01 by default (before today in the real calendar), so it is moved back for this spec and restored afterwards.
    const [[setting]] = await conn.execute("SELECT setting_value FROM app_settings WHERE setting_key = ?", [ACCRUAL_KEY]);
    originalAccrualStart = setting?.setting_value ?? null;
    await conn.execute("INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)", [ACCRUAL_KEY, JOINED]);

    // A leave type with no rule for the Permanent category yet: the admin allows it in the UI.
    await conn.execute(
      "INSERT IGNORE INTO leave_types (campus_id, code, name, is_paid, half_day_allowed, counts_for_weekly_off, gender_restriction, doctors_only, year_basis) VALUES (?, ?, ?, 1, 1, 1, 'ANY', 0, 'COMMON_DATE')",
      [campus, CODE, TYPE_NAME],
    );

    // The employee (a Permanent term, effective-dated assignment) and the user account linked to that person.
    let personId = await idBy("SELECT id FROM persons WHERE campus_id = ? AND full_name = ?", [campus, PERSON_NAME]);
    let employeeId;
    if (!personId) {
      const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, PERSON_NAME]);
      personId = person.insertId;
      employeeId = await createTestEmployee({ campusId: campus, personId, organizationId: hospital, joinedOn: JOINED }, conn);
      const dept = await idBy("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
      const desg = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
      await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, ?)", [employeeId, hospital, dept, desg, JOINED]);
    } else {
      employeeId = await idBy("SELECT id FROM employees WHERE person_id = ? ORDER BY id LIMIT 1", [personId]);
    }
    const [[term]] = await conn.execute("SELECT employee_no, employment_id FROM employees WHERE id = ?", [employeeId]);
    employeeNo = String(term.employee_no);
    employmentId = Number(term.employment_id);

    const [role] = await conn.execute("SELECT id FROM roles WHERE code = ?", [EMPLOYEE_ROLE[0]]);
    let roleId = role[0]?.id;
    if (!roleId) {
      roleId = (await conn.execute("INSERT INTO roles (code, name, is_system) VALUES (?, ?, 0)", [EMPLOYEE_ROLE[0], EMPLOYEE_ROLE[1]]))[0].insertId;
      for (const permission of EMPLOYEE_ROLE[2]) {
        await conn.execute("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, p.id FROM permissions p WHERE p.code = ?", [roleId, permission]);
      }
    }
    if (!(await idBy("SELECT id FROM users WHERE username = ?", [EMPLOYEE.username]))) {
      // Same Argon2id settings as e2e/global-setup.js.
      const passwordHash = await hash(EMPLOYEE.password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 });
      const [user] = await conn.execute("INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled, person_id) VALUES (?, ?, ?, 0, NULL, 0, ?)", [EMPLOYEE.username, EMPLOYEE.displayName, passwordHash, personId]);
      await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'CAMPUS', NULL)", [user.insertId, roleId, campus]);
    }
  } finally {
    await conn.end();
  }
}

async function restoreAccrualStart() {
  const conn = await connect(testDatabaseName());
  try {
    if (originalAccrualStart === null) await conn.execute("DELETE FROM app_settings WHERE setting_key = ?", [ACCRUAL_KEY]);
    else await conn.execute("UPDATE app_settings SET setting_value = ? WHERE setting_key = ?", [originalAccrualStart, ACCRUAL_KEY]);
  } finally {
    await conn.end();
  }
}

// Opens a drop-down and picks an item, retrying the pair if the page was not ready for the click yet (same helper as e2e/employees.spec.js).
async function choose(page, trigger, item) {
  await expect(async () => {
    await trigger.click();
    await page.getByRole("option", { name: item }).first().click({ timeout: 4000 });
  }).toPass({ timeout: 20_000 });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
}

// File level: both describes below need the seeded leave type, employee and account, and the moved crediting start date.
test.beforeAll(seed);
test.afterAll(restoreAccrualStart);

test.describe.serial("Leave credits and balances (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("Leave by category: a leave type is allowed with a monthly rule for the Permanent category and saved", async ({ page }) => {
    await open(page, "/settings/hrm");
    await page.getByRole("link", { name: /^Leave by category/ }).first().click();
    await expect(page).toHaveURL(/\/settings\/hrm\/leave-by-category/);
    await expect(page.getByRole("heading", { name: "Leave by category" })).toBeVisible();
    await page.waitForLoadState("networkidle");

    // FRAGILE: the category list is the seeded one; the Permanent stage is shown as "<name> (Permanent)".
    await choose(page, page.getByLabel("Employment category", { exact: true }), /\(Permanent\)$/);
    await page.waitForLoadState("networkidle");

    const allowed = page.getByRole("switch", { name: `Allowed for ${CODE}` });
    await expect(allowed).toBeVisible();
    await expect(allowed).not.toBeChecked();
    await allowed.click();
    await expect(allowed).toBeChecked();
    await page.getByLabel(`Days per year for ${CODE}`).fill("12");
    await choose(page, page.getByLabel(`Credit for ${CODE}`), /^Monthly/);
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect(page.getByText("Leave rules updated")).toBeVisible();
    expect(
      await scalar(
        "SELECT COUNT(*) FROM leave_entitlements e JOIN leave_types lt ON lt.id = e.leave_type_id WHERE lt.code = ? AND e.employment_category_id = ? AND e.credit_mode = 'MONTHLY' AND e.days_per_year = 12",
        [CODE, permanentCategoryId],
      ),
    ).toBe(1);
  });

  test("Process credits: preview for one employee shows a row, posting writes it and shows the summary", async ({ page }) => {
    await open(page, "/hr/leave/process");
    await expect(page.getByRole("heading", { name: "Process leave credits" })).toBeVisible();

    await page.getByLabel("One employee (Emp No)").fill(employeeNo);
    await page.getByLabel("As of").fill(campusToday());
    await page.getByRole("button", { name: "Preview", exact: true }).click();

    const preview = page.getByRole("region", { name: "Preview" });
    await expect(preview).toBeVisible();
    // A planned row reads "<CODE> +1.0 on 5 Jan 2026"; the number of months depends on the day the spec runs, so only the shape is checked.
    await expect(preview.getByText(new RegExp(`${CODE} \\+\\d+\\.\\d on `)).first()).toBeVisible();
    await expect(preview.getByText(employeeNo, { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Post credits", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Post credits", exact: true }).click();
    await expect(page.getByText("Leave credits posted")).toBeVisible();
    await expect(page.getByText(/1 employee processed/)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM leave_balance_entries e JOIN leave_types lt ON lt.id = e.leave_type_id WHERE e.employment_id = ? AND lt.code = ? AND e.entry_kind = 'CREDIT'", [employmentId, CODE])).toBeGreaterThanOrEqual(2);
  });

  test("Balances lists the employee and the employee's leave page shows the days and the ledger", async ({ page }) => {
    await open(page, "/hr/leave/balances");
    await expect(page.getByRole("heading", { name: "Leave balances" })).toBeVisible();
    await page.getByRole("search").getByLabel("Search", { exact: true }).first().fill(employeeNo);
    await page.getByRole("search").getByLabel("Search", { exact: true }).first().press("Enter");
    await page.waitForLoadState("networkidle");
    const row = page.getByRole("row").filter({ has: page.getByText(employeeNo, { exact: true }) });
    await expect(row).toBeVisible();

    await row.getByRole("link", { name: `Leave page of Emp No ${employeeNo}` }).click();
    await expect(page).toHaveURL(new RegExp(`/hr/leave/balances/${employmentId}$`));
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(PERSON_NAME)).toBeVisible();
    const typeRow = page.getByRole("region", { name: "Allowed leaves" }).getByRole("row").filter({ has: page.getByText(TYPE_NAME) });
    await expect(typeRow).toBeVisible();
    await expect(typeRow.getByText("12 days a year, credited month by month")).toBeVisible();
    const ledger = page.getByRole("region", { name: "Leave ledger" });
    await expect(ledger.getByRole("row").filter({ has: page.getByText(CODE, { exact: true }) }).first()).toContainText("Credit");
  });
});

// The employee's own view. The user account is linked to the person in the database (users.person_id), the same link the app reads.
test.describe("Leave credits - the employee's own card", () => {
  test("a signed-in employee linked to a person sees the My leave balance card with the days", async ({ page }) => {
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/campus");
    await expect(page.getByText("My leave balance", { exact: true })).toBeVisible();
    const tile = page.getByTestId(`leave-card-${CODE}`);
    await expect(tile).toBeVisible();
    await expect(tile).toContainText(TYPE_NAME);
    await expect(tile).toContainText("days");
  });
});
