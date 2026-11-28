import { connect, testDatabaseName } from "../test-support/test-database.js";
import { createTestEmployee } from "../test-support/employees.js";
import { ADMIN, NOMENU } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// An employee with a term and one open assignment, and one earning pay head, are set up directly in the throwaway test database (the screens
// only add people from today). The Super Administrator holds PAYROLL.VIEW / PAYROLL.EDIT; the sensitive-data switch is flipped in the database
// between the tests. Needs migration 0072 and a seeded database.
const STAMP = Date.now().toString(36).toUpperCase();
const NAME = `E2E Wages ${STAMP}`;
const HEAD = `E2E Basic ${STAMP}`;
const SWITCH_USER = ADMIN.username;

// The app counts days at the campus (Asia/Kolkata), not in UTC, so every date the test seeds or types comes from the campus date.
const campusToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const campusDay = (plusDays) => new Date(Date.parse(`${campusToday}T00:00:00Z`) + plusDays * 86_400_000).toISOString().slice(0, 10);

let employeeId;
let employeeNo;

async function seed() {
  const conn = await connect(testDatabaseName()); // the throwaway test database, never the real one
  try {
    const [[campus]] = await conn.query("SELECT id FROM campuses WHERE code = 'TMC'");
    const [[org]] = await conn.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [campus.id]);
    const [[dept]] = await conn.query("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 LIMIT 1", [org.id]);
    const [[desg]] = await conn.query("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 LIMIT 1", [org.id]);
    const [[type]] = await conn.query("SELECT id FROM earn_types WHERE campus_id = ? AND name = 'Fixed wages'", [campus.id]);
    await conn.execute("INSERT INTO pay_heads (campus_id, earn_type_id, name, is_code_wage, in_pf_wages) VALUES (?, ?, ?, 1, 1)", [campus.id, type.id, HEAD]);
    const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus.id, NAME]);
    employeeId = await createTestEmployee({ campusId: campus.id, personId: person.insertId, organizationId: org.id, termStart: campusDay(-60) }, conn);
    await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, ?)", [employeeId, org.id, dept.id, desg.id, campusDay(-60)]);
    const [[row]] = await conn.query("SELECT employee_no FROM employees WHERE id = ?", [employeeId]);
    employeeNo = String(row.employee_no);
  } finally {
    await conn.end();
  }
}

const setSwitch = (on) => scalar("UPDATE users SET sensitive_access = ? WHERE username = ?", [on ? 1 : 0, SWITCH_USER]);

test.describe.serial("Wages (Super Administrator)", () => {
  test.beforeAll(async () => {
    await seed();
  });
  test.afterAll(async () => {
    await setSwitch(false); // leave the shared admin as the other specs expect it
  });
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("with the sensitive-data switch off the list has no Pay lines column and the detail is restricted", async ({ page }) => {
    await setSwitch(false);
    await open(page, `/hr/wages?q=${employeeNo}`);
    await expect(page.getByRole("heading", { name: "Wages", exact: true })).toBeVisible();
    await expect(page.getByRole("row").filter({ has: page.getByText(NAME, { exact: true }) })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Pay lines" })).toHaveCount(0);

    await open(page, `/hr/wages/${employeeId}`);
    await expect(page.getByText("Wage details are restricted")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add pay line" })).toHaveCount(0);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'SENSITIVE_READ' AND entity_type = 'employee_pay_lines' AND entity_id = ?", [employeeId])).toBe(0);
  });

  test("with both keys: adds a line, sees Gross, and the read is audited", async ({ page }) => {
    await setSwitch(true);
    await open(page, `/hr/wages?q=${employeeNo}`);
    await expect(page.getByRole("columnheader", { name: "Pay lines" })).toBeVisible();

    await open(page, `/hr/wages/${employeeId}`);
    await expect(page.getByText("Gross (per month)")).toBeVisible();
    await expect(page.getByText("Net salary (per month)")).toBeVisible();
    await expect(page.getByText("Statutory registrations")).toBeVisible(); // the seeded employee has no number: every scheme reads "Not registered"
    await page.getByRole("button", { name: "Add pay line" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Pay head").click();
    await page.getByRole("option", { name: HEAD, exact: true }).click();
    await dialog.getByLabel("Amount (₹ per month)").fill("6000");
    await dialog.getByLabel("Starts on").fill(campusDay(-30));
    await dialog.getByRole("button", { name: "Add pay line" }).click();
    await expect(page.getByRole("dialog")).toBeHidden(); // the save finished
    await expect(page.getByText(/6,000\.00/).first()).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM employee_pay_lines WHERE employee_id = ?", [employeeId])).toBe(1);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'SENSITIVE_READ' AND entity_type = 'employee_pay_lines' AND entity_id = ?", [employeeId])).toBeGreaterThanOrEqual(1);
  });

  test("changes the amount: the old line is closed the day before and kept in the history", async ({ page }) => {
    await setSwitch(true);
    await open(page, `/hr/wages/${employeeId}`);
    await page.getByRole("button", { name: `Change ${HEAD}` }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("New amount (₹ per month)").fill("7000");
    await dialog.getByLabel("Takes effect on").fill(campusDay(0));
    await dialog.getByRole("button", { name: "Change amount" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByText(/7,000\.00/).first()).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM employee_pay_lines WHERE employee_id = ?", [employeeId])).toBe(2);
    expect(await scalar("SELECT COUNT(*) FROM employee_pay_lines WHERE employee_id = ? AND effective_to = ?", [employeeId, campusDay(-1)])).toBe(1);
  });

  test("voids the latest line: it stops counting and the earlier line is open again", async ({ page }) => {
    await setSwitch(true);
    await open(page, `/hr/wages/${employeeId}`);
    await page.getByRole("button", { name: `Void ${HEAD}` }).click();
    await page.getByRole("button", { name: "Void pay line" }).click();
    await expect(page.getByRole("alertdialog")).toBeHidden();
    expect(await scalar("SELECT COUNT(*) FROM employee_pay_lines WHERE employee_id = ? AND voided_at IS NOT NULL", [employeeId])).toBe(1);
    expect(await scalar("SELECT COUNT(*) FROM employee_pay_lines WHERE employee_id = ? AND voided_at IS NULL AND effective_to IS NULL", [employeeId])).toBe(1);
    await expect(page.getByText("Voided", { exact: true })).toBeVisible();
  });

  test("no audit row of this employee's pay lines carries an amount", async () => {
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'employee_pay_lines' AND entity_id = ?", [employeeId])).toBeGreaterThanOrEqual(3);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'employee_pay_lines' AND entity_id = ? AND (CAST(new_values AS CHAR) LIKE '%6000%' OR CAST(new_values AS CHAR) LIKE '%7000%' OR summary LIKE '%6000%' OR summary LIKE '%7000%')", [employeeId])).toBe(0);
  });
});

test.describe("Wages — closed to a user with no menu rights", () => {
  test("is refused", async ({ page }) => {
    await signIn(page, NOMENU);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/wages");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});
