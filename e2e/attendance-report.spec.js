import { hash } from "@node-rs/argon2";
import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN, NOMENU } from "./support/accounts.js";
import { expect, open, signIn, test } from "./support/test.js";

// Attendance report (migrations 0075-0078 applied: punches, rules, the My attendance right and HR.ATTENDREPORT.ACCESS / VIEW). Written straight to the
// tables for this spec only: in the Hospital a department PARENT with a CHILD below it, and in the Dental College a department DENTAL; one employee in each
// of the three, and last month's published roster and punches for the child's employee. The Super Administrator (campus-wide) picks organization ->
// department, opens a person and sees all of it; an HR login whose VIEW right is scoped to the HOSPITAL only sees the hospital: the dental college is not in
// its picker, a dental organization in the address is refused with a message, and a dental person opened by number is not found.
const STAMP = Date.now().toString(36).toUpperCase();
const HR_SCOPED = { username: "e2e_report_hr", password: "E2e-ReportHr-Pass-1", displayName: "E2E Report HR (hospital only)" };
const ACCESS_ROLE = ["E2E_REPORT_ACCESS", "E2E report access", ["CAMPUS.ACCESS", "HR.ATTENDREPORT.ACCESS"]]; // the menu, campus-wide like every menu right
const VIEW_ROLE = ["E2E_REPORT_VIEW", "E2E report view", ["HR.ATTENDREPORT.VIEW"]]; // the data right, assigned for the Hospital only
const NAMES = { parent: `E2E Rpt Parent ${STAMP}`, child: `E2E Rpt Child ${STAMP}`, dental: `E2E Rpt Dental ${STAMP}` };

const campusToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const [y, m] = campusToday.split("-").map(Number);
const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
const day = (n) => `${lastMonth}-${String(n).padStart(2, "0")}`;
const joined = new Date(Date.parse(`${campusToday}T00:00:00Z`) - 120 * 86_400_000).toISOString().slice(0, 10);
const sourceBase = 95_000_000 + Math.floor(Math.random() * 1_000_000);

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
    const dental = await idBy("SELECT id FROM organizations WHERE code = 'TDC'");
    const designationOf = (org) => idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org]);
    const dept = async (org, name, parent = null) => Number((await conn.execute("INSERT INTO departments (organization_id, parent_department_id, code, name) VALUES (?, ?, ?, ?)", [org, parent, `R${STAMP}${Math.floor(Math.random() * 1000)}`.slice(0, 28), name]))[0].insertId);
    const parent = await dept(hospital, NAMES.parent);
    const child = await dept(hospital, NAMES.child, parent);
    const dentalDept = await dept(dental, NAMES.dental);

    const makePerson = async (label, org, department) => {
      const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, `E2E Rpt ${label} ${STAMP}`]);
      const term = await createTestEmployee({ campusId: campus, personId: person.insertId, organizationId: org, joinedOn: joined }, conn);
      const desg = (await designationOf(org)) ?? (await designationOf(hospital));
      await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, ?)", [term, org, department, desg, joined]);
      const [[row]] = await conn.execute("SELECT employment_id, employee_no FROM employees WHERE id = ?", [term]);
      return { term, employmentId: Number(row.employment_id), empNo: String(row.employee_no), name: `E2E Rpt ${label} ${STAMP}` };
    };
    const inParent = await makePerson("Parent", hospital, parent);
    const inChild = await makePerson("Child", hospital, child);
    const inDental = await makePerson("Dental", dental, dentalDept);

    // The child's employee: a published roster (a day shift on the 3rd and the 4th) and punches (12 minutes late on the 3rd, a missed punch on the 4th).
    const [work] = await conn.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [campus, `RP${STAMP}`.slice(0, 18), `E2E report shift ${STAMP}`]);
    const [period] = await conn.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status, published_at) VALUES (?, ?, ?, 'PUBLISHED', NOW(3))", [campus, child, `${lastMonth}-01`]);
    for (const d of [3, 4]) {
      await conn.execute("INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)", [campus, period.insertId, inChild.employmentId, inChild.term, child, hospital, day(d), work.insertId]);
    }
    let n = 0;
    const punch = (date, hhmmUtc) => conn.execute("INSERT INTO attendance_punches (campus_id, source_id, source_code, employment_id, punched_at, match_status) VALUES (?, ?, ?, ?, ?, 'MATCHED')", [campus, sourceBase + ++n, inChild.empNo, inChild.employmentId, `${date} ${hhmmUtc}:00.000`]);
    await punch(day(3), "03:42"); // 09:12 India
    await punch(day(3), "11:30"); // 17:00 India
    await punch(day(4), "03:30"); // 09:00 India, no out punch

    // The scoped HR login: the menu right campus-wide, the data right for the Hospital only.
    const roleOf = async ([code, name, rights]) => {
      let roleId = await idBy("SELECT id FROM roles WHERE code = ?", [code]);
      if (!roleId) {
        roleId = (await conn.execute("INSERT INTO roles (code, name, is_system) VALUES (?, ?, 0)", [code, name]))[0].insertId;
        for (const right of rights) await conn.execute("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, p.id FROM permissions p WHERE p.code = ?", [roleId, right]);
      }
      return roleId;
    };
    const accessRole = await roleOf(ACCESS_ROLE);
    const viewRole = await roleOf(VIEW_ROLE);
    if (!(await idBy("SELECT id FROM users WHERE username = ?", [HR_SCOPED.username]))) {
      const passwordHash = await hash(HR_SCOPED.password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 }); // same settings as e2e/global-setup.js
      const [user] = await conn.execute("INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled) VALUES (?, ?, ?, 0, NULL, 0)", [HR_SCOPED.username, HR_SCOPED.displayName, passwordHash]);
      await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'CAMPUS', NULL)", [user.insertId, accessRole, campus]);
      await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'ORGANIZATION', ?)", [user.insertId, viewRole, campus, hospital]);
    }
    return { inParent, inChild, inDental, dentalOrganizationId: Number(dental) };
  } finally {
    await conn.end();
  }
}

// Opens a drop-down and picks an item by typing the start of its name and pressing Enter. With every department in the list the open list is not
// always in the accessibility tree, so a role lookup for the option is not reliable here (the list itself is on screen and works).
async function pick(page, label, itemName) {
  const box = page.getByRole("combobox", { name: label });
  await expect(box).toBeEnabled();
  await box.click();
  await page.keyboard.type(itemName);
  await page.keyboard.press("Enter");
}

const rowOf = (page, person) => page.locator(`tr[data-emp-no="${person.empNo}"]`);
async function search(page, person) {
  await page.getByRole("textbox", { name: "Search" }).fill(person.empNo);
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/q=/);
}

test.describe.serial("Attendance report (HR)", () => {
  let people;
  test.beforeAll(async () => {
    people = await seed();
  });

  test("the Super Administrator sees Attendance report in the menu and finds people of every organization", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance-report?month=${lastMonth}`);
    await expect(page.locator("[data-slot='sidebar']").getByRole("link", { name: "Attendance report" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Attendance report" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Organization" })).toBeVisible();
    await search(page, people.inChild);
    await expect(rowOf(page, people.inChild)).toBeVisible();
    await page.getByRole("textbox", { name: "Search" }).fill(people.inDental.empNo);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(rowOf(page, people.inDental)).toBeVisible();
  });

  test("choosing an organization narrows the departments and the people to it", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance-report?month=${lastMonth}`);
    await page.getByRole("combobox", { name: "Organization" }).click();
    await page.getByRole("option", { name: /Dental College/ }).click();
    await expect(page).toHaveURL(/organization=\d+/);
    await page.getByRole("combobox", { name: "Department" }).click();
    await expect(page.getByRole("option", { name: new RegExp(NAMES.dental) })).toBeVisible();
    await expect(page.getByRole("option", { name: new RegExp(NAMES.parent) })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await search(page, people.inDental);
    await expect(rowOf(page, people.inDental)).toBeVisible();
    await expect(rowOf(page, people.inChild)).toHaveCount(0);
  });

  test("a department brings its child departments, and the switch turns them off", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance-report?month=${lastMonth}`);
    await pick(page, "Department", NAMES.parent);
    await expect(page).toHaveURL(/department=\d+/);
    await expect(rowOf(page, people.inParent)).toBeVisible();
    await expect(rowOf(page, people.inChild)).toBeVisible();
    await page.getByRole("switch", { name: "Include child departments" }).click();
    await expect(page).toHaveURL(/children=0/);
    await expect(rowOf(page, people.inParent)).toBeVisible();
    await expect(rowOf(page, people.inChild)).toHaveCount(0);
  });

  test("a person opens to their month on the sheet with HR's codes, and Back keeps the choice", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance-report?month=${lastMonth}`);
    await search(page, people.inChild);
    await page.getByRole("link", { name: `Open attendance of Emp No ${people.inChild.empNo}` }).click();
    await expect(page.getByRole("heading", { name: `Emp No ${people.inChild.empNo}` })).toBeVisible();
    const late = page.locator(`[data-testid="days-table"] tr[data-date="${day(3)}"]`);
    await expect(late.getByLabel("Present, late within grace")).toHaveText("P");
    await expect(page.locator(`[data-testid="days-table"] tr[data-date="${day(4)}"]`).getByLabel("Unauthorised absence")).toHaveText("UA"); // last month's missed punch: the time to regularise has passed
    await expect(page.getByRole("list", { name: "Attendance codes used this month" })).toContainText("Unauthorised absence");
    await page.getByRole("link", { name: "Back to Attendance report" }).click();
    await expect(page).toHaveURL(/\/hr\/attendance-report\?.*q=/);
    await expect(rowOf(page, people.inChild)).toBeVisible();
  });

  test("an HR login scoped to the Hospital sees the hospital only", async ({ page }) => {
    await signIn(page, HR_SCOPED);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance-report?month=${lastMonth}`);
    await expect(page.getByRole("heading", { name: "Attendance report" })).toBeVisible();
    await page.getByRole("combobox", { name: "Organization" }).click();
    await expect(page.getByRole("option", { name: /Medicity Hospital/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /Dental College/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await search(page, people.inChild);
    await expect(rowOf(page, people.inChild)).toBeVisible();
    await page.getByRole("textbox", { name: "Search" }).fill(people.inDental.empNo);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(rowOf(page, people.inDental)).toHaveCount(0);
  });

  test("outside the scope: a dental organization in the address is refused with a message, and a dental person by number is not found", async ({ page }) => {
    await signIn(page, HR_SCOPED);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance-report?organization=${people.dentalOrganizationId}&month=${lastMonth}`);
    await expect(page.getByRole("alert").filter({ hasText: "That organization or department is not available to you." })).toBeVisible();
    // The page streams, so a not-found answer arrives as the not-found page under a 200 status; what matters is that it is the not-found page and shows nothing of the person.
    await page.goto(`/hr/attendance-report/${people.inDental.employmentId}?month=${lastMonth}`);
    await expect(page.getByRole("heading", { name: /doesn.t exist/ })).toBeVisible();
    await expect(page.getByText(people.inDental.name)).toHaveCount(0);
    const own = await page.goto(`/hr/attendance-report/${people.inChild.employmentId}?month=${lastMonth}`);
    expect(own?.status()).toBe(200);
  });

  test("a login without the Attendance report right cannot open it", async ({ page }) => {
    await signIn(page, NOMENU);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/attendance-report");
    await expect(page.getByRole("heading", { name: "Attendance report" })).toHaveCount(0);
  });
});
