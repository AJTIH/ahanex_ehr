import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Duty roster (migration 0074 must be applied: roster_periods, roster_entries, roster_entry_history, the HR.ROSTER.* rights). One department with one
// approved duty code and one employee of this spec only are written straight to the tables. The Super Administrator then plans a cell and saves it
// (a draft), copies the previous month into the empty cells, and publishes the month. The month planned is the CURRENT month of the campus calendar
// (open until the attendance lock on the 1st of the next month); the previous month holds the entries the copy reads, written directly.
const STAMP = Date.now().toString(36).toUpperCase();
const DEPARTMENT_NAME = `E2E Roster Dept ${STAMP}`;
const SHIFT_CODE = `R${STAMP}`.slice(0, 8);
const PERSON_NAME = `E2E Roster Person ${STAMP}`;

const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const MONTH = `${campusToday().slice(0, 7)}`; // "YYYY-MM"
const MONTH_START = `${MONTH}-01`;
const previousMonthStart = () => {
  const [year, month] = MONTH.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 2, 1));
  return date.toISOString().slice(0, 10);
};
const dayLabel = (iso) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

let departmentId;
let shiftId;
let employeeNo;
let employmentId;

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
    departmentId = Number((await conn.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [hospital, `RS${STAMP}`.slice(0, 28), DEPARTMENT_NAME]))[0].insertId);
    shiftId = Number(
      (await conn.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '08:00', '14:00')", [campus, SHIFT_CODE, `E2E roster shift ${STAMP}`]))[0].insertId,
    );
    await conn.execute("INSERT INTO department_shifts (department_id, shift_id) VALUES (?, ?)", [departmentId, shiftId]);

    const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, PERSON_NAME]);
    const employeeId = await createTestEmployee({ campusId: campus, personId: person.insertId, organizationId: hospital, joinedOn: "2020-01-01" }, conn);
    const desg = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
    await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2020-01-01')", [employeeId, hospital, departmentId, desg]);
    const [[term]] = await conn.execute("SELECT employee_no, employment_id FROM employees WHERE id = ?", [employeeId]);
    employeeNo = String(term.employee_no);
    employmentId = Number(term.employment_id);

    // Last month: the duty code on every day, written straight to the tables (that month is already locked, which does not matter for a source).
    const [period] = await conn.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status, entry_count) VALUES (?, ?, ?, 'PUBLISHED', 28)", [campus, departmentId, previousMonthStart()]);
    for (let day = 1; day <= 28; day += 1) {
      const date = `${previousMonthStart().slice(0, 8)}${String(day).padStart(2, "0")}`;
      await conn.execute(
        "INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
        [campus, period.insertId, employmentId, employeeId, departmentId, hospital, date, shiftId],
      );
    }
  } finally {
    await conn.end();
  }
}

test.beforeAll(seed);

test.describe.serial("Duty roster (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Duty roster opens from the HRM menu and shows the department's grid with the employee's Emp No", async ({ page }) => {
    await open(page, `/hr/roster?department=${departmentId}&mode=month&month=${MONTH}`);
    await expect(page.getByRole("heading", { name: "Duty roster" })).toBeVisible();
    await expect(page.getByText(employeeNo, { exact: true })).toBeVisible();
    await expect(page.getByText(PERSON_NAME)).toBeVisible();
  });

  test("a cell is planned from the department's approved duty codes and saved as a draft", async ({ page }) => {
    await open(page, `/hr/roster?department=${departmentId}&mode=month&month=${MONTH}`);
    const cell = page.getByRole("button", { name: `Emp No ${employeeNo}, ${dayLabel(`${MONTH}-03`)}: empty` });
    await expect(async () => {
      await cell.click();
      await page.getByRole("option", { name: new RegExp(`^${SHIFT_CODE} —`) }).first().click({ timeout: 4000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByText("1 unsaved change")).toBeVisible();
    await page.getByRole("button", { name: /Save/ }).click();
    await expect(page.getByText("Roster saved")).toBeVisible();

    expect(await scalar("SELECT COUNT(*) FROM roster_entries WHERE department_id = ? AND employment_id = ? AND roster_date = ? AND shift_id = ?", [departmentId, employmentId, `${MONTH}-03`, shiftId])).toBe(1);
    expect(await scalar("SELECT status FROM roster_periods WHERE department_id = ? AND period_month = ?", [departmentId, MONTH_START])).toBe("DRAFT");
  });

  test("Copy from previous month shows the counts and fills the empty cells", async ({ page }) => {
    await open(page, `/hr/roster?department=${departmentId}&mode=month&month=${MONTH}`);
    await page.getByRole("button", { name: /Copy from previous month/ }).click();
    await expect(page.getByText(/empty cells from/)).toBeVisible();
    await page.getByRole("button", { name: "Copy", exact: true }).click();
    await expect(page.getByText(/cells filled from/)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM roster_entries WHERE department_id = ? AND roster_date LIKE ? AND source = 'COPY'", [departmentId, `${MONTH}-%`])).toBeGreaterThan(0);
  });

  test("the month is published; the status and the history baseline follow", async ({ page }) => {
    await open(page, `/hr/roster?department=${departmentId}&mode=month&month=${MONTH}`);
    await page.getByRole("button", { name: /^Publish/ }).click();
    await expect(page.getByText(/^Publish .+\?$/)).toBeVisible();
    await page.getByRole("button", { name: "Publish", exact: true }).last().click();
    await expect(page.getByText("Published", { exact: true })).toBeVisible();
    expect(await scalar("SELECT status FROM roster_periods WHERE department_id = ? AND period_month = ?", [departmentId, MONTH_START])).toBe("PUBLISHED");
    expect(
      await scalar("SELECT COUNT(*) FROM roster_entry_history h JOIN roster_periods p ON p.id = h.period_id WHERE p.department_id = ? AND p.period_month = ? AND h.change_kind = 'PUBLISHED'", [departmentId, MONTH_START]),
    ).toBeGreaterThan(0);
  });
});
