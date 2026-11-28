import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN, NOMENU } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// An active employee and a second designation of the same organization are set up directly in the database (the screens only add people from
// today), then the designation is changed on the Change designation page. Needs a seeded database with migrations up to 0044.
const STAMP = Date.now().toString(36).toUpperCase();
const NAME = `E2E Designation ${STAMP}`;
const NEW_DESIGNATION = `E2E Senior ${STAMP}`;

// The app counts days at the campus (Asia/Kolkata), not in UTC, so every date the test seeds or types comes from the campus date.
const campusToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const campusDay = (plusDays) => new Date(Date.parse(`${campusToday}T00:00:00Z`) + plusDays * 86_400_000).toISOString().slice(0, 10);

async function seedEmployee() {
  const conn = await connect(testDatabaseName()); // the throwaway test database, never the real one
  try {
    const [[campus]] = await conn.query("SELECT id FROM campuses WHERE code = 'TMC'");
    const [[org]] = await conn.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [campus.id]);
    const [[dept]] = await conn.query("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 LIMIT 1", [org.id]);
    const [[desg]] = await conn.query("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org.id]);
    const [[cat]] = await conn.query("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' AND is_active = 1 ORDER BY id LIMIT 1", [campus.id]);
    await conn.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [org.id, `E2E${STAMP}`.slice(0, 30), NEW_DESIGNATION]);
    const base = 8_100_000_000 + Math.floor(Math.random() * 1_000_000);
    const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus.id, NAME]);
    const [employment] = await conn.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, ?)", [campus.id, person.insertId, base, campusDay(-60)]);
    const [term] = await conn.execute(
      "INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [campus.id, person.insertId, employment.insertId, cat.id, org.id, base + 1, campusDay(-60)],
    );
    await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, ?)", [term.insertId, org.id, dept.id, desg.id, campusDay(-60)]);
    return { id: term.insertId, no: base + 1, departmentId: dept.id, designationId: desg.id };
  } finally {
    await conn.end();
  }
}

test.describe.serial("Change designation (Super Administrator)", () => {
  let seeded;
  test.beforeAll(async () => {
    seeded = await seedEmployee();
  });
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the page lists the employee with the current designation", async ({ page }) => {
    await open(page, "/hr/designation-change");
    await expect(page.getByRole("heading", { name: "Change designation" })).toBeVisible();
    await page.getByRole("searchbox", { name: "Search" }).fill(String(seeded.no));
    await page.keyboard.press("Enter");
    const row = page.getByRole("row").filter({ has: page.getByText(NAME, { exact: true }) });
    await expect(row).toBeVisible();
    await expect(row.getByText(String(seeded.no), { exact: true })).toBeVisible();
  });

  test("changing the designation starts a new assignment and keeps the department and Emp No", async ({ page }) => {
    await open(page, `/hr/designation-change?q=${seeded.no}`);
    const row = page.getByRole("row").filter({ has: page.getByText(NAME, { exact: true }) });
    await row.getByRole("button", { name: "Change designation" }).click();
    await page.getByLabel("New designation").click();
    await page.getByRole("option", { name: NEW_DESIGNATION, exact: true }).click();
    await page.getByLabel("Takes effect on").fill(campusDay(0));
    await page.getByRole("dialog").getByRole("button", { name: "Change designation", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeHidden(); // the save finished
    await expect(page.getByRole("row").filter({ has: page.getByText(NEW_DESIGNATION, { exact: true }) })).toBeVisible();

    expect(await scalar("SELECT COUNT(*) FROM employment_assignments WHERE employee_id = ?", [seeded.id])).toBe(2);
    expect(await scalar("SELECT effective_to IS NOT NULL FROM employment_assignments WHERE employee_id = ? AND designation_id = ?", [seeded.id, seeded.designationId])).toBe(1);
    expect(await scalar("SELECT department_id FROM employment_assignments WHERE employee_id = ? AND effective_to IS NULL", [seeded.id])).toBe(seeded.departmentId);
    expect(await scalar("SELECT employee_no FROM employees WHERE id = ?", [seeded.id])).toBe(seeded.no);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'employees' AND entity_id = ? AND summary LIKE '%designation changed'", [seeded.id])).toBe(1);
  });
});

test.describe("Change designation (a user with no menu rights)", () => {
  test("is refused", async ({ page }) => {
    await signIn(page, NOMENU);
    await open(page, "/hr/designation-change");
    await expect(page.getByRole("heading", { name: "Change designation" })).toHaveCount(0);
  });
});
