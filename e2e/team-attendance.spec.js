import { hash } from "@node-rs/argon2";
import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Team attendance (migrations 0075-0077 applied). A head of department is recognised from the head records, with no right to assign. Written straight to
// the tables for this spec only: a department PARENT with a CHILD below it, a third department APART, one employee in each, last month's published roster
// and punches for the child's employee, a login that is the HEAD of PARENT (a live department_approvers row; its role only opens the HRM module), and a
// login with the same role that heads nothing. The head sees the parent's and the child's people and not the other department's, opens a person's month
// day by day, and cannot reach a person outside by changing the number in the address; the other login gets the 403 page and no menu item.
const STAMP = Date.now().toString(36).toUpperCase();
const HEAD = { username: "e2e_team_head", password: "E2e-TeamHead-Pass-1", displayName: "E2E Team Head" };
const PLAIN = { username: "e2e_team_plain", password: "E2e-TeamPlain-Pass-1", displayName: "E2E Team Plain" };
const ROLE = ["E2E_TEAMHOD", "E2E team head role", ["CAMPUS.ACCESS", "HR.MYATTEND.ACCESS"]]; // opens the HRM module; gives no team right
const NAMES = { parent: `E2E Parent ${STAMP}`, child: `E2E Child ${STAMP}`, apart: `E2E Apart ${STAMP}` };

const campusToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const [y, m] = campusToday.split("-").map(Number);
const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
const day = (n) => `${lastMonth}-${String(n).padStart(2, "0")}`;
const joined = new Date(Date.parse(`${campusToday}T00:00:00Z`) - 120 * 86_400_000).toISOString().slice(0, 10);
const sourceBase = 90_000_000 + Math.floor(Math.random() * 1_000_000);

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
    const desg = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
    const dept = async (name, parent = null) => Number((await conn.execute("INSERT INTO departments (organization_id, parent_department_id, code, name) VALUES (?, ?, ?, ?)", [hospital, parent, `T${STAMP}${Math.floor(Math.random() * 1000)}`.slice(0, 28), name]))[0].insertId);
    const parent = await dept(NAMES.parent);
    const child = await dept(NAMES.child, parent);
    const apart = await dept(NAMES.apart);

    const makePerson = async (label, department) => {
      const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, `E2E Team ${label} ${STAMP}`]);
      const term = await createTestEmployee({ campusId: campus, personId: person.insertId, organizationId: hospital, joinedOn: joined }, conn);
      await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, ?)", [term, hospital, department, desg, joined]);
      const [[row]] = await conn.execute("SELECT employment_id, employee_no FROM employees WHERE id = ?", [term]);
      return { term, employmentId: Number(row.employment_id), empNo: String(row.employee_no), name: `E2E Team ${label} ${STAMP}` };
    };
    const inParent = await makePerson("Parent", parent);
    const inChild = await makePerson("Child", child);
    const inApart = await makePerson("Apart", apart);

    // The child's employee: a published roster (a day shift on the 3rd and the 4th) and punches (12 minutes late on the 3rd, a missed punch on the 4th).
    const [work] = await conn.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [campus, `TM${STAMP}`.slice(0, 18), `E2E team shift ${STAMP}`]);
    const [period] = await conn.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status, published_at) VALUES (?, ?, ?, 'PUBLISHED', NOW(3))", [campus, child, `${lastMonth}-01`]);
    for (const d of [3, 4]) {
      await conn.execute("INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)", [campus, period.insertId, inChild.employmentId, inChild.term, child, hospital, day(d), work.insertId]);
    }
    let n = 0;
    const punch = (date, hhmmUtc) => conn.execute("INSERT INTO attendance_punches (campus_id, source_id, source_code, employment_id, punched_at, match_status) VALUES (?, ?, ?, ?, ?, 'MATCHED')", [campus, sourceBase + ++n, inChild.empNo, inChild.employmentId, `${date} ${hhmmUtc}:00.000`]);
    await punch(day(3), "03:42"); // 09:12 India
    await punch(day(3), "11:30"); // 17:00 India
    await punch(day(4), "03:30"); // 09:00 India, no out punch

    const [role] = await conn.execute("SELECT id FROM roles WHERE code = ?", [ROLE[0]]);
    let roleId = role[0]?.id;
    if (!roleId) {
      roleId = (await conn.execute("INSERT INTO roles (code, name, is_system) VALUES (?, ?, 0)", [ROLE[0], ROLE[1]]))[0].insertId;
      for (const permission of ROLE[2]) await conn.execute("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, p.id FROM permissions p WHERE p.code = ?", [roleId, permission]);
    }
    let headUserId = await idBy("SELECT id FROM users WHERE username = ?", [HEAD.username]);
    for (const account of [HEAD, PLAIN]) {
      if (await idBy("SELECT id FROM users WHERE username = ?", [account.username])) continue;
      const passwordHash = await hash(account.password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 }); // same settings as e2e/global-setup.js
      const [user] = await conn.execute("INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled) VALUES (?, ?, ?, 0, NULL, 0)", [account.username, account.displayName, passwordHash]);
      await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'CAMPUS', NULL)", [user.insertId, roleId, campus]);
      if (account === HEAD) headUserId = user.insertId;
    }
    // The head record: a live HEAD row of the parent department naming the head login.
    await conn.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, effective_from, is_active) VALUES (?, 'HEAD', ?, ?, 1)", [parent, headUserId, joined]);
    return { inParent, inChild, inApart };
  } finally {
    await conn.end();
  }
}

test.describe.serial("Team attendance (head of department)", () => {
  let people;
  test.beforeAll(async () => {
    people = await seed();
  });

  test("the head sees Team attendance in the menu, with the parent's and the child's people and not the other department's", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/team-attendance?month=${lastMonth}`);
    await expect(page.locator("[data-slot='sidebar']").getByRole("link", { name: "Team attendance" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Team attendance" })).toBeVisible();
    await expect(page.locator(`tr[data-emp-no="${people.inParent.empNo}"]`)).toBeVisible();
    await expect(page.locator(`tr[data-emp-no="${people.inChild.empNo}"]`)).toBeVisible();
    await expect(page.locator(`tr[data-emp-no="${people.inApart.empNo}"]`)).toHaveCount(0);
    await expect(page.getByText(people.inApart.name)).toHaveCount(0);
  });

  test("the child employee's row shows the month's counts and the grace used", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/team-attendance?month=${lastMonth}`);
    const row = page.locator(`tr[data-emp-no="${people.inChild.empNo}"]`);
    await expect(row).toContainText("12 of 90 min");
    await expect(row).toContainText(NAMES.child);
  });

  test("switching child departments off leaves only the department the user heads", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/team-attendance?month=${lastMonth}`);
    await page.getByRole("switch", { name: "Include child departments" }).click();
    await expect(page).toHaveURL(/children=0/);
    await expect(page.locator(`tr[data-emp-no="${people.inParent.empNo}"]`)).toBeVisible();
    await expect(page.locator(`tr[data-emp-no="${people.inChild.empNo}"]`)).toHaveCount(0);
  });

  test("choosing the child department shows only its people", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/team-attendance?month=${lastMonth}`);
    await page.getByRole("combobox", { name: "Department" }).click();
    await page.getByRole("option", { name: new RegExp(NAMES.child) }).click();
    await expect(page).toHaveURL(/department=\d+/);
    await expect(page.locator(`tr[data-emp-no="${people.inChild.empNo}"]`)).toBeVisible();
    await expect(page.locator(`tr[data-emp-no="${people.inParent.empNo}"]`)).toHaveCount(0);
  });

  test("searching by Emp No narrows the list", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/team-attendance?month=${lastMonth}`);
    await page.getByRole("textbox", { name: "Search" }).fill(people.inChild.empNo); // (the Search button also carries the label)
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.locator(`tr[data-emp-no="${people.inChild.empNo}"]`)).toBeVisible();
    await expect(page.locator(`tr[data-emp-no="${people.inParent.empNo}"]`)).toHaveCount(0);
  });

  test("a person opens to their month on the sheet, and Back returns to the list", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/team-attendance?month=${lastMonth}`);
    await page.getByRole("link", { name: `Open attendance of Emp No ${people.inChild.empNo}` }).click();
    await expect(page.getByRole("heading", { name: `Emp No ${people.inChild.empNo}` })).toBeVisible();
    const late = page.locator(`[data-testid="days-table"] tr[data-date="${day(3)}"]`);
    await expect(late).toContainText("09:12");
    await expect(late.getByLabel("Present, late within grace")).toHaveText("P");
    await expect(page.locator(`[data-testid="days-table"] tr[data-date="${day(4)}"]`).getByLabel("Unauthorised absence")).toHaveText("UA"); // last month's missed punch: the time to regularise has passed
    await page.getByRole("link", { name: "Back to Team attendance" }).click();
    await expect(page).toHaveURL(/\/hr\/team-attendance/);
    await expect(page.getByRole("heading", { name: "Team attendance" })).toBeVisible();
  });

  test("a person outside the head's departments cannot be reached by changing the number in the address", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    // The page streams, so a not-found answer arrives as the not-found page under a 200 status; what matters is that it is the not-found page and shows nothing of the person.
    await page.goto(`/hr/team-attendance/${people.inApart.employmentId}?month=${lastMonth}`);
    await expect(page.getByRole("heading", { name: /doesn.t exist/ })).toBeVisible();
    await expect(page.getByText(people.inApart.name)).toHaveCount(0);
    expect(await scalar("SELECT COUNT(*) FROM departments WHERE name = ?", [NAMES.apart])).toBe(1);
  });

  test("a login that heads nothing gets the 403 page and no menu item", async ({ page }) => {
    await signIn(page, PLAIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/attendance");
    await expect(page.locator("[data-slot='sidebar']").getByRole("link", { name: "Team attendance" })).toHaveCount(0);
    // (the answer streams, so the 403 page is recognised by its heading, as on the Settings pages)
    await page.goto("/hr/team-attendance");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    await page.goto(`/hr/team-attendance/${people.inChild.employmentId}`);
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });

  test("a department id from outside is refused with a message and the whole team shows", async ({ page }) => {
    await signIn(page, HEAD);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/team-attendance?department=999999999&month=${lastMonth}`);
    await expect(page.getByRole("alert").filter({ hasText: "That department is not one you head." })).toBeVisible();
    await expect(page.locator(`tr[data-emp-no="${people.inParent.empNo}"]`)).toBeVisible();
  });
});
