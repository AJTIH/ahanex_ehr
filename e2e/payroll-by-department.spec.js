import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Payroll generation by department (migration 0085 and the department-keyed services applied). Two empty departments, Nursing and Housekeeping, are
// written straight to the tables in the Hospital, so this spec does not depend on what the seed or other specs left behind (an empty department has
// nothing that blocks its pre-check). The Super Administrator opens the screen, is asked to choose a department, starts the run of Nursing for last
// month and sees ONLY Nursing locked: Housekeeping of the same organization and month stays Open and can still be started. Nursing's run is then cancelled
// on the screen and its month opens again. The payroll worker is not running here, so the run stays queued (the calculation is covered by the
// integration tests, payroll-run-job).
// "Start all clean departments" has its own test: a parent department with two clean children and one blocked by a pending leave of its paying person. It is
// run for that parent WITH its child departments (never for the whole organization, which would lock last month for every other spec's departments too).
const STAMP = Date.now().toString(36).toUpperCase();
const NURSING = `E2E Nursing ${STAMP}`;
const HOUSEKEEPING = `E2E Housekeeping ${STAMP}`;

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const campusToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const [year, thisMonth] = campusToday.split("-").map(Number);
const lastMonth = thisMonth === 1 ? `${year - 1}-12` : `${year}-${String(thisMonth - 1).padStart(2, "0")}`; // the newest month the screen offers
const monthText = `${MONTH_NAMES[Number(lastMonth.slice(5)) - 1]} ${lastMonth.slice(0, 4)}`;

let ids = null; // { organizationId, nursing, housekeeping }
let startAll = null; // { organizationId, parent, a, b, c, made } of the "Start all" test

const SA = {
  parent: `E2E SA Parent ${STAMP}`,
  a: `E2E SA Clean A ${STAMP}`,
  b: `E2E SA Clean B ${STAMP}`,
  c: `E2E SA Blocked C ${STAMP}`,
};

async function seed() {
  const conn = await connect(testDatabaseName());
  try {
    const [[organization]] = await conn.execute("SELECT id FROM organizations WHERE code = 'TMH'");
    const dept = async (tag, name) =>
      Number((await conn.execute("INSERT INTO departments (organization_id, parent_department_id, code, name) VALUES (?, NULL, ?, ?)", [organization.id, `${tag}${STAMP}`.slice(0, 28), name]))[0].insertId);
    ids = { organizationId: Number(organization.id), nursing: await dept("PN", NURSING), housekeeping: await dept("PH", HOUSEKEEPING) };
  } finally {
    await conn.end();
  }
}

// "Start all" test: a parent department (it pays nobody) with three children, each paying one person in last month with the month's roster published, and a
// pending leave of the person of C (so C is blocked, and A and B are clean). Written straight to the tables, like the departments above.
async function seedStartAll() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  const made = { persons: [], terms: [], employments: [], rosters: [], leaves: [] };
  try {
    const campus = Number(await idBy("SELECT id FROM campuses WHERE code = 'TMC'"));
    const organizationId = Number(await idBy("SELECT id FROM organizations WHERE code = 'TMH'"));
    const designation = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [organizationId]);
    const user = await idBy("SELECT id FROM users ORDER BY id LIMIT 1");
    const dept = async (tag, name, parent = null) =>
      Number((await conn.execute("INSERT INTO departments (organization_id, parent_department_id, code, name) VALUES (?, ?, ?, ?)", [organizationId, parent, `${tag}${STAMP}`.slice(0, 28), name]))[0].insertId);
    const parent = await dept("SP", SA.parent);
    const departments = { parent, a: await dept("SA", SA.a, parent), b: await dept("SB", SA.b, parent), c: await dept("SC", SA.c, parent) };

    // One paying person in each child, from before last month, with last month's roster published (an unpublished roster would block).
    const payee = async (departmentId, label) => {
      const personId = Number((await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, `E2E SA Payee ${label} ${STAMP}`]))[0].insertId);
      const termId = await createTestEmployee({ campusId: campus, personId, organizationId, joinedOn: "2025-01-01", termStart: "2025-01-01" }, conn);
      await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2025-01-01')", [termId, organizationId, departmentId, designation]);
      const roster = await conn.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, ?, 'PUBLISHED')", [campus, departmentId, `${lastMonth}-01`]);
      const [[term]] = await conn.execute("SELECT employment_id FROM employees WHERE id = ?", [termId]);
      made.persons.push(personId);
      made.terms.push(termId);
      made.employments.push(Number(term.employment_id));
      made.rosters.push(Number(roster[0].insertId));
      return { termId, employmentId: Number(term.employment_id) };
    };
    await payee(departments.a, "A");
    await payee(departments.b, "B");
    const blocked = await payee(departments.c, "C");

    // The pending leave of C's person on a day of last month: the pre-check's leave blocker (1) for C only.
    const typeCode = `SA${STAMP}`.slice(0, 10);
    await conn.execute("INSERT IGNORE INTO leave_types (campus_id, code, name, is_paid, half_day_allowed, counts_for_weekly_off, gender_restriction, doctors_only, year_basis) VALUES (?, ?, ?, 1, 1, 1, 'ANY', 0, 'COMMON_DATE')", [campus, typeCode, `E2E Start-all Leave ${STAMP}`]);
    const leaveType = await idBy("SELECT id FROM leave_types WHERE campus_id = ? AND code = ?", [campus, typeCode]);
    const leave = await conn.execute(
      `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, department_id, leave_type_id, from_date, to_date, leave_days, reason, status, applied_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1.0, 'E2E', 'PENDING', ?)`,
      [campus, 800000000 + Math.floor(Math.random() * 100000000), Number(lastMonth.slice(0, 4)), blocked.employmentId, blocked.termId, organizationId, departments.c, leaveType, `${lastMonth}-10`, `${lastMonth}-10`, user],
    );
    made.leaves.push(Number(leave[0].insertId));
    startAll = { organizationId, ...departments, made };
  } finally {
    await conn.end();
  }
}

// If the test stopped half way, a lock it left must not stay behind (the database is dropped every run, but later specs run after this one). The people, leave and
// rosters of the "Start all" test go too; its departments stay (the history of a start keeps a foreign key to them) and are empty.
async function clean() {
  if (!ids && !startAll) return;
  const conn = await connect(testDatabaseName());
  try {
    if (ids) await conn.execute("DELETE FROM payroll_periods WHERE department_id IN (?, ?)", [ids.nursing, ids.housekeeping]);
    if (startAll) {
      const { made } = startAll;
      await conn.query("DELETE FROM payroll_periods WHERE department_id IN (?)", [[startAll.parent, startAll.a, startAll.b, startAll.c]]);
      if (made.leaves.length > 0) await conn.query("DELETE FROM leave_applications WHERE id IN (?)", [made.leaves]);
      if (made.rosters.length > 0) await conn.query("DELETE FROM roster_periods WHERE id IN (?)", [made.rosters]);
      if (made.terms.length > 0) {
        await conn.query("DELETE FROM employment_assignments WHERE employee_id IN (?)", [made.terms]);
        await conn.query("DELETE FROM employees WHERE id IN (?)", [made.terms]);
      }
      if (made.employments.length > 0) await conn.query("DELETE FROM employments WHERE id IN (?)", [made.employments]);
      if (made.persons.length > 0) await conn.query("DELETE FROM persons WHERE id IN (?)", [made.persons]);
    }
  } finally {
    await conn.end();
  }
}

// Opens a drop-down and picks an item by typing the start of its name and pressing Enter. The department list is a searchable field (a role lookup for
// its items is not reliable), and the same helper works for a plain drop-down.
async function pick(page, label, itemName) {
  const box = page.getByRole("combobox", { name: label });
  await expect(box).toBeEnabled();
  await box.click();
  await page.keyboard.type(itemName);
  await page.keyboard.press("Enter");
}

const lockedPeriods = async (departmentId) => Number(await scalar("SELECT COUNT(*) FROM payroll_periods WHERE department_id = ? AND period_month = ? AND status = 'LOCKED'", [departmentId, lastMonth]));
// The line under the pickers: "<department>, <month>:" and its status badge ("Open" / "Locked"). The past-runs table has its own badges, so look here only.
const statusLine = (page, departmentName) => page.locator("p").filter({ hasText: `${departmentName}, ${monthText}:` });

test.beforeAll(seed);
test.afterAll(clean);

test.describe("Payroll generation by department", () => {
  test("a run for Nursing locks only Nursing: Housekeeping stays Open", async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);

    // No department chosen: the page asks for one and shows no run.
    await open(page, `/hr/payroll?organizationId=${ids.organizationId}&month=${lastMonth}`);
    await expect(page.getByRole("heading", { name: "Payroll generation" })).toBeVisible();
    await expect(page.getByText("Choose a department", { exact: true })).toBeVisible();
    await expect(page.getByText(/^Pre-check for /)).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Past runs" })).toHaveCount(0); // (the department list below has a Start run button on each clean row)

    // Nursing: nothing blocks it, so the run can start.
    await pick(page, "Department", NURSING);
    await expect(page).toHaveURL(new RegExp(`organizationId=${ids.organizationId}&departmentId=${ids.nursing}&month=${lastMonth}$`));
    await expect(page.getByText(`Pre-check for ${monthText}`)).toBeVisible();
    await expect(page.getByText("Nothing blocks the run.")).toBeVisible();
    await expect(statusLine(page, NURSING).getByText("Open", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Start run" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Start run" }).click();
    await expect(statusLine(page, NURSING).getByText("Locked", { exact: true })).toBeVisible({ timeout: 20_000 });
    expect(await lockedPeriods(ids.nursing)).toBe(1);
    expect(await lockedPeriods(ids.housekeeping)).toBe(0);

    // Housekeeping, same organization and month: still Open, with its own pre-check, and its Start run is on.
    await pick(page, "Department", HOUSEKEEPING);
    await expect(page).toHaveURL(new RegExp(`departmentId=${ids.housekeeping}&month=${lastMonth}$`));
    await expect(statusLine(page, HOUSEKEEPING).getByText("Open", { exact: true })).toBeVisible();
    await expect(page.getByText(`Pre-check for ${monthText}`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Start run" })).toBeEnabled();
    expect(await lockedPeriods(ids.housekeeping)).toBe(0);

    // Back to Nursing: it is Locked; cancelling its run opens its month again, and Housekeeping is still untouched.
    await pick(page, "Department", NURSING);
    await expect(page).toHaveURL(new RegExp(`departmentId=${ids.nursing}&month=${lastMonth}$`));
    await expect(statusLine(page, NURSING).getByText("Locked", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancel run" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Reason").fill("E2E: started for a test");
    await dialog.getByRole("button", { name: "Cancel run" }).click();
    await expect(statusLine(page, NURSING).getByText("Open", { exact: true })).toBeVisible({ timeout: 20_000 });
    expect(await lockedPeriods(ids.nursing)).toBe(0);
    expect(await lockedPeriods(ids.housekeeping)).toBe(0);
  });

  test("Start all clean departments locks the clean ones and lists the blocked one", async ({ page }) => {
    test.setTimeout(120_000);
    await seedStartAll();
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);

    // The parent is chosen, the list is searched for this test's departments (dq), and the list is opened (with a department chosen it is collapsed).
    await open(page, `/hr/payroll?organizationId=${startAll.organizationId}&departmentId=${startAll.parent}&month=${lastMonth}&dq=${encodeURIComponent("E2E SA")}`);
    await expect(page.getByRole("heading", { name: "Payroll generation" })).toBeVisible();
    // The toolbar (Start all, the child-departments switch) is there at once; only the table is behind the button.
    await expect(page.getByRole("button", { name: "Start all clean departments" })).toBeVisible();
    await expect(page.getByRole("switch", { name: "Include child departments" })).toBeEnabled();
    await expect(page.locator("#payroll-department-table")).toHaveCount(0);
    await page.getByRole("button", { name: /^Departments of / }).click();
    const table = page.locator("#payroll-department-table");
    const rowOf = (name) => table.locator("tr").filter({ hasText: name });
    await expect(rowOf(SA.a)).toContainText("Not started");
    await expect(rowOf(SA.a).getByRole("button", { name: "Start run" })).toBeVisible();
    await expect(rowOf(SA.b)).toContainText("Not started");
    await expect(rowOf(SA.c)).toContainText("Blocked");
    await expect(rowOf(SA.c)).toContainText("1 to clear");
    await expect(rowOf(SA.c).getByRole("button", { name: "Start run" })).toHaveCount(0);
    await expect(rowOf(SA.parent)).toContainText("Nobody to pay");

    // Start all for the parent and the departments below it: nothing outside this test's departments is touched.
    await page.getByRole("switch", { name: "Include child departments" }).click();
    await expect(page.getByRole("switch", { name: "Include child departments" })).toBeChecked();
    await page.getByRole("button", { name: "Start all clean departments" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Start all clean departments" }).click();

    const result = page.getByRole("dialog");
    await expect(result.getByRole("region", { name: "Started" })).toContainText(SA.a, { timeout: 20_000 });
    await expect(result.getByRole("region", { name: "Started" })).toContainText(SA.b);
    await expect(result.getByRole("region", { name: "Started" })).not.toContainText(SA.c);
    const blocked = result.getByRole("region", { name: "Blocked" });
    await expect(blocked).toContainText(SA.c);
    await expect(blocked).toContainText("Leave applications still waiting for a decision");
    const skipped = result.getByRole("region", { name: "Skipped" });
    await expect(skipped).toContainText(SA.parent);
    await expect(skipped).toContainText("Nobody is paid from this department in this month");

    // The clean ones are locked, the blocked one and the parent are not.
    expect(await lockedPeriods(startAll.a)).toBe(1);
    expect(await lockedPeriods(startAll.b)).toBe(1);
    expect(await lockedPeriods(startAll.c)).toBe(0);
    expect(await lockedPeriods(startAll.parent)).toBe(0);

    // Closing the result shows the same on the list: the worker is not running, so the locked months wait (shown as Running).
    await page.keyboard.press("Escape");
    await expect(result).toHaveCount(0);
    await expect(rowOf(SA.a)).toContainText("Running", { timeout: 20_000 });
    await expect(rowOf(SA.b)).toContainText("Running");
    await expect(rowOf(SA.c)).toContainText("Blocked");
  });
});
