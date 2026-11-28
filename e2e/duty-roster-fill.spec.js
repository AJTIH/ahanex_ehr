import { createTestEmployee, nextEmployeeNo } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Duty roster: colours, outlines, bulk fill and tooltips (migration 0074 and the seeded WO / NO duty codes). A department with three approved codes
// (one duty, the seeded Weekly off and Night off), two employees and a holiday on the 10th of the CURRENT campus month is written straight to the tables.
// The grid is checked as a person sees it (classes of the columns and cells, the fill menus and dialog, the tooltip) and screenshots are kept in the
// test output folder. Nothing is published.
const STAMP = Date.now().toString(36).toUpperCase();
const DEPARTMENT_NAME = `E2E Fill Dept ${STAMP}`;
const DUTY_CODE = `D${STAMP}`.slice(0, 8);
const HOLIDAY_NAME = `E2E Festival ${STAMP}`;
const PEOPLE = [`E2E Fill Anu ${STAMP}`, `E2E Fill Bino ${STAMP}`];

const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const MONTH = campusToday().slice(0, 7);
const day = (n) => `${MONTH}-${String(n).padStart(2, "0")}`;
const dayLabel = (iso) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const weekdayName = (iso) => new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const lastDay = (() => {
  const [y, m] = MONTH.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
})();
const DAYS = Array.from({ length: lastDay }, (_, i) => day(i + 1));
const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const ALL_SUNDAYS = DAYS.filter((d) => weekday(d) === 0);
const SUNDAYS = ALL_SUNDAYS.filter((d) => d !== day(10)); // a Sunday that is the holiday is coloured as a holiday
const SECOND_SATURDAY = DAYS.find((d) => weekday(d) === 6 && Number(d.slice(8)) >= 8 && Number(d.slice(8)) <= 14);
const ORDINARY = DAYS.find((d) => weekday(d) === 2 && d !== day(10)); // a Tuesday that is not the holiday

let departmentId;
let dutyShiftId;
const empNos = [];

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
    departmentId = Number((await conn.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [hospital, `RF${STAMP}`.slice(0, 28), DEPARTMENT_NAME]))[0].insertId);
    dutyShiftId = Number((await conn.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '08:00', '14:00')", [campus, DUTY_CODE, `E2E fill duty ${STAMP}`]))[0].insertId);
    // The seeded Weekly off and Night off, plus this spec's duty, approved for the new department.
    await conn.execute("INSERT INTO department_shifts (department_id, shift_id) SELECT ?, id FROM shifts WHERE campus_id = ? AND code IN ('WO', 'NO')", [departmentId, campus]);
    await conn.execute("INSERT INTO department_shifts (department_id, shift_id) VALUES (?, ?)", [departmentId, dutyShiftId]);
    await conn.execute("INSERT INTO holidays (campus_id, holiday_date, name) VALUES (?, ?, ?)", [campus, day(10), HOLIDAY_NAME]);

    const desg = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
    // The roster lists people by Emp No: give the two numbers in the order of PEOPLE, so employee 1 is the top row.
    const firstNo = nextEmployeeNo();
    for (const [i, name] of PEOPLE.entries()) {
      const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, name]);
      const employeeId = await createTestEmployee({ campusId: campus, personId: person.insertId, organizationId: hospital, employeeNo: firstNo + i, joinedOn: "2020-01-01" }, conn);
      await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2020-01-01')", [employeeId, hospital, departmentId, desg]);
      const [[term]] = await conn.execute("SELECT employee_no FROM employees WHERE id = ?", [employeeId]);
      empNos.push(String(term.employee_no));
    }
  } finally {
    await conn.end();
  }
}

// Opens a drop-down and picks an item, retrying the pair if the page was not ready for the click yet.
async function choose(page, trigger, item) {
  await expect(async () => {
    await trigger.click();
    await page.getByRole("option", { name: item }).first().click({ timeout: 4000 });
  }).toPass({ timeout: 20_000 });
}
const cellButton = (page, empNo, iso, code) => page.getByRole("button", { name: `Emp No ${empNo}, ${dayLabel(iso)}: ${code}` });

test.beforeAll(seed);

test.describe.serial("Duty roster colours, bulk fill and tooltips (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/roster?department=${departmentId}&mode=month&month=${MONTH}`);
    await expect(page.getByRole("heading", { name: "Duty roster" })).toBeVisible();
  });

  test("Sundays and the second Saturday share one colour, the holiday of the calendar another", async ({ page }, testInfo) => {
    const weekoffHeads = page.locator("th[data-tone='weekoff']");
    await expect(weekoffHeads).toHaveCount(SUNDAYS.length + (SECOND_SATURDAY && SECOND_SATURDAY !== day(10) ? 1 : 0));
    await expect(page.locator("th[data-tone='holiday']")).toHaveCount(1);
    await expect(page.locator("th[data-tone='holiday']")).toHaveAttribute("aria-label", `${weekdayName(day(10))} ${dayLabel(day(10))}`);
    await expect(page.locator(`th[aria-label="${weekdayName(ORDINARY)} ${dayLabel(ORDINARY)}"]`)).not.toHaveAttribute("data-tone", /.+/);
    await expect(page.getByRole("list", { name: "Colour key" })).toContainText("Sunday and second Saturday");
    await page.screenshot({ path: testInfo.outputPath("01-empty-grid.png"), fullPage: true });
  });

  test("a row is filled from its name: a duty plan with Sunday as the week off; the outline follows the column colour", async ({ page }, testInfo) => {
    await page.getByRole("button", { name: `Fill options for Emp No ${empNos[0]}` }).click();
    await page.getByRole("menuitem", { name: /Choose a duty for all days/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(`Emp No ${empNos[0]}`);
    // The duty plan lists the duty, the week off and the night off, the last two marked by their kind.
    await dialog.getByRole("combobox", { name: "Duty plan" }).click();
    await expect(page.getByRole("option", { name: /^WO — Weekly off · Week off$/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /^NO — Night off · Night \/ other off$/ })).toBeVisible();
    await page.getByRole("option", { name: new RegExp(`^${DUTY_CODE} —`) }).click();
    await expect(dialog.getByRole("switch", { name: "Sunday is a week off" })).toBeChecked();
    await expect(dialog.getByRole("status")).toContainText(`${ALL_SUNDAYS.length} ${ALL_SUNDAYS.length === 1 ? "Sunday" : "Sundays"} as WO`);
    await page.screenshot({ path: testInfo.outputPath("02-fill-dialog.png") });
    await dialog.getByRole("button", { name: "Set duty" }).click();
    await expect(page.getByText(/\d+ unsaved changes?/)).toBeVisible();

    // A Sunday is the week off, an ordinary day the duty; the cell outline takes the colour of its column.
    const sunday = cellButton(page, empNos[0], SUNDAYS[0], "WO");
    await expect(sunday).toBeVisible();
    await expect(sunday).toHaveClass(/border-destructive/);
    const ordinary = cellButton(page, empNos[0], ORDINARY, DUTY_CODE);
    await expect(ordinary).toHaveClass(/border-foreground\/25/);
    await expect(ordinary).not.toHaveClass(/border-destructive|border-warning/);
    const holiday = cellButton(page, empNos[0], day(10), weekday(day(10)) === 0 ? "WO" : DUTY_CODE);
    await expect(holiday).toHaveClass(/border-warning/);
    if (SECOND_SATURDAY && SECOND_SATURDAY !== day(10)) await expect(cellButton(page, empNos[0], SECOND_SATURDAY, DUTY_CODE)).toHaveClass(/border-destructive/);
    await page.screenshot({ path: testInfo.outputPath("03-row-filled.png"), fullPage: true });
  });

  test("copy the first day's duty along a row, and the top employee's duty down a column", async ({ page }) => {
    // Employee 1 holds nothing saved yet, so set the first day by hand, then copy it along the row.
    const first = DAYS[0];
    await cellButton(page, empNos[0], first, "empty").click();
    await page.getByRole("option", { name: new RegExp(`^${DUTY_CODE} —`) }).click();
    await page.getByRole("button", { name: `Fill options for Emp No ${empNos[0]}` }).click();
    await page.getByRole("menuitem", { name: /Copy the first day's duty to all days/ }).click();
    await expect(page.getByText(`${lastDay} unsaved changes`)).toBeVisible();

    // Down the column of the 3rd: the top employee's duty goes to the second employee.
    await page.getByRole("button", { name: `Fill options for ${weekdayName(day(3))} ${dayLabel(day(3))}` }).click();
    await page.getByRole("menuitem", { name: /Copy the top employee's duty to all employees/ }).click();
    await expect(cellButton(page, empNos[1], day(3), DUTY_CODE)).toBeVisible();
    await expect(page.getByText(`${lastDay + 1} unsaved changes`)).toBeVisible();
    await page.getByRole("button", { name: /Discard/ }).click();
    await expect(page.getByText("No unsaved changes")).toBeVisible();
  });

  test("the entire sheet is filled with a night off and saved as a draft", async ({ page }, testInfo) => {
    await page.getByRole("button", { name: /Fill entire sheet/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("2 employees on this page");
    await choose(page, dialog.getByRole("combobox", { name: "Duty plan" }), /^NO — Night off/);
    await dialog.getByRole("switch", { name: "Sunday is a week off" }).click(); // off: every day gets the night off
    await dialog.getByRole("button", { name: "Set duty" }).click();
    await expect(page.getByText(`${lastDay * 2} unsaved changes`)).toBeVisible();
    await page.getByRole("button", { name: /^Save/ }).click();
    await expect(page.getByText("Roster saved")).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM roster_entries e JOIN shifts s ON s.id = e.shift_id WHERE e.department_id = ? AND s.code = 'NO'", [departmentId])).toBe(lastDay * 2);
    expect(await scalar("SELECT status FROM roster_periods WHERE department_id = ? AND period_month = ?", [departmentId, `${MONTH}-01`])).toBe("DRAFT");
    await page.screenshot({ path: testInfo.outputPath("04-sheet-saved.png"), fullPage: true });
  });

  test("a cell has a tooltip with the employee, the day and the duty; a holiday names the holiday", async ({ page }) => {
    await cellButton(page, empNos[0], day(10), "NO").hover();
    const tip = page.getByRole("tooltip");
    await expect(tip).toContainText(`Emp No ${empNos[0]}`);
    await expect(tip).toContainText(PEOPLE[0]);
    await expect(tip).toContainText(`Holiday: ${HOLIDAY_NAME}`);
    await expect(tip).toContainText("NO — Night off");
    // A real cursor leaves the cell and keeps moving; Radix keeps a tooltip open until the pointer moves outside its hover area.
    await page.mouse.move(640, 560, { steps: 12 });
    await page.mouse.move(300, 650, { steps: 12 });
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await cellButton(page, empNos[0], SUNDAYS[0], "NO").hover();
    await expect(page.getByRole("tooltip")).toContainText("Sunday");
  });
});
