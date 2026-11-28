import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Opening balances (old leave): HRM -> Leave -> Opening balances. One leave type, one department with a child department and one employee in each are
// written straight to the tables, so the spec does not depend on what the seed or other specs left behind. The admin chooses the department (child
// departments included), types a balance and saves it, then downloads the Excel template, fills the second employee's box and imports it.
// Needs the crediting start date to be after the date of the balance (the default 2027-01-01 while the calendar is before it; the page refuses a date
// on or after it).
const STAMP = Date.now().toString(36).toUpperCase();
const CODE = `OB${STAMP}`.slice(0, 10);
const PARENT = `E2E Opening Parent ${STAMP}`;
const CHILD = `E2E Opening Child ${STAMP}`;
const FIRST = `E2E Opening One ${STAMP}`;
const SECOND = `E2E Opening Two ${STAMP}`;

let firstNo;
let secondNo;

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
    const category = await idBy("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' ORDER BY id LIMIT 1", [campus]);
    const desg = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
    await conn.execute(
      "INSERT IGNORE INTO leave_types (campus_id, code, name, is_paid, half_day_allowed, counts_for_weekly_off, gender_restriction, doctors_only, year_basis) VALUES (?, ?, ?, 1, 1, 1, 'ANY', 0, 'COMMON_DATE')",
      [campus, CODE, `E2E Opening Leave ${STAMP}`],
    );
    const typeId = await idBy("SELECT id FROM leave_types WHERE campus_id = ? AND code = ?", [campus, CODE]);
    await conn.execute("INSERT IGNORE INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, NULL, 1, 0)", [typeId, category]);

    const parent = (await conn.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [hospital, `OP${STAMP}`.slice(0, 20), PARENT]))[0].insertId;
    const child = (await conn.execute("INSERT INTO departments (organization_id, parent_department_id, code, name) VALUES (?, ?, ?, ?)", [hospital, parent, `OC${STAMP}`.slice(0, 20), CHILD]))[0].insertId;
    for (const [name, department] of [[FIRST, parent], [SECOND, child]]) {
      const person = (await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, name]))[0].insertId;
      const employeeId = await createTestEmployee({ campusId: campus, personId: person, organizationId: hospital, joinedOn: "2025-01-01" }, conn);
      await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2025-01-01')", [employeeId, hospital, department, desg]);
      const [[term]] = await conn.execute("SELECT employee_no FROM employees WHERE id = ?", [employeeId]);
      if (name === FIRST) firstNo = String(term.employee_no);
      else secondNo = String(term.employee_no);
    }
  } finally {
    await conn.end();
  }
}

async function choose(page, trigger, item) {
  await expect(async () => {
    await trigger.click();
    // a plain drop-down lists role "option"; a searchable picker lists one button per item in a dialog
    await page.getByRole("option", { name: item }).or(page.getByRole("dialog").getByRole("button", { name: item })).first().click({ timeout: 4000 });
  }).toPass({ timeout: 20_000 });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
}

test.beforeAll(seed);

test.describe.serial("Opening balances (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("choose a department with its child department, type a balance and save it", async ({ page }) => {
    await open(page, "/hr/leave/opening");
    await expect(page.getByRole("heading", { name: /Opening balances/ })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await choose(page, page.getByLabel("Department", { exact: true }), PARENT);
    await expect(page.getByText(firstNo)).toBeVisible();
    await expect(page.getByText(secondNo)).toBeVisible(); // the child department is included by default

    await page.getByLabel(`${FIRST}, ${CODE} days`).fill("5");
    await expect(page.getByText("1 unsaved")).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/1 saved, 0 already recorded, 0 not saved/)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM leave_balance_entries b JOIN employees e ON e.employment_id = b.employment_id JOIN leave_types t ON t.id = b.leave_type_id WHERE e.employee_no = ? AND t.code = ? AND b.entry_kind = 'OPENING' AND b.days = 5", [firstNo, CODE])).toBe(1);
  });

  test("download the Excel template, fill the second employee and import it", async ({ page }) => {
    await open(page, "/hr/leave/opening");
    await page.waitForLoadState("networkidle");
    await choose(page, page.getByLabel("Department", { exact: true }), PARENT);
    await expect(page.getByText(secondNo)).toBeVisible();
    await page.getByRole("button", { name: /Excel/ }).click();

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /Download template/ }).click()]);
    const template = path.join(os.tmpdir(), `opening-${STAMP}.xlsx`);
    await download.saveAs(template);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(template);
    const sheet = workbook.getWorksheet("Opening balances");
    let column = 0;
    sheet.getRow(3).eachCell((cell, col) => {
      if (cell.value === CODE) column = col;
    });
    sheet.eachRow((row, rowNo) => {
      if (rowNo > 3 && String(row.getCell(1).value) === secondNo) row.getCell(column).value = 3;
    });
    await workbook.xlsx.writeFile(template);

    await page.getByLabel(/Filled file/).setInputFiles(template);
    await page.getByRole("button", { name: /Check file/ }).click();
    await expect(page.getByText(/1 balances for 1 employees will be saved/)).toBeVisible();
    await page.getByRole("button", { name: /Confirm \(1\)/ }).click();
    await expect(page.getByText(/1 saved, 0 already recorded, 0 not saved/)).toBeVisible();
    fs.rmSync(template, { force: true });
    expect(await scalar("SELECT COUNT(*) FROM leave_balance_entries b JOIN employees e ON e.employment_id = b.employment_id JOIN leave_types t ON t.id = b.leave_type_id WHERE e.employee_no = ? AND t.code = ? AND b.entry_kind = 'OPENING' AND b.days = 3", [secondNo, CODE])).toBe(1);
  });
});
