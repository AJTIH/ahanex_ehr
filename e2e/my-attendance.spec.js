import { hash } from "@node-rs/argon2";
import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { NOMENU } from "./support/accounts.js";
import { expect, open, signIn, test } from "./support/test.js";

// My attendance (migrations 0075 punches, 0076 rules and 0077 the HR.MYATTEND.ACCESS right must be applied). One employee of this spec only, a duty
// shift, a weekly-off shift, a PUBLISHED roster for three days of LAST month and their punches are written straight to the tables, so the spec does not
// depend on the seed or other specs. A login linked to that person sees their own days (a 12-minute late within grace, a missed punch, a week off) and
// "Grace used 12 of 90 min"; another employee's punches never show; a login with no linked person is told so; a month in the future is refused with a message.
const STAMP = Date.now().toString(36).toUpperCase();
const PERSON_NAME = `E2E Attendance Person ${STAMP}`;
const OTHER_NAME = `E2E Attendance Other ${STAMP}`;
const EMPLOYEE = { username: "e2e_myatt_emp", password: "E2e-MyAtt-Pass-1", displayName: "E2E My Attendance Employee" };
const UNLINKED = { username: "e2e_myatt_free", password: "E2e-MyAttFree-Pass-1", displayName: "E2E My Attendance Unlinked" };
const ROLE = ["E2E_MYATT", "E2E my attendance", ["CAMPUS.ACCESS", "HR.MYATTEND.ACCESS"]];

// Last month in India time: the screen refuses a future month and the roster must be in the past for the days to be settled.
const campusToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const [y, m] = campusToday.split("-").map(Number);
const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
const day = (n) => `${lastMonth}-${String(n).padStart(2, "0")}`;
const joined = new Date(Date.parse(`${campusToday}T00:00:00Z`) - 120 * 86_400_000).toISOString().slice(0, 10);
// India 09:12 on a date is 03:42 UTC on the same date.
const utc = (date, hhmm) => `${date} ${hhmm}:00.000`;
const sourceBase = 80_000_000 + Math.floor(Math.random() * 1_000_000);

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
    const dept = await idBy("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
    const desg = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);

    const makePerson = async (name) => {
      const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, name]);
      const term = await createTestEmployee({ campusId: campus, personId: person.insertId, organizationId: hospital, joinedOn: joined }, conn);
      await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, ?)", [term, hospital, dept, desg, joined]);
      const [[row]] = await conn.execute("SELECT employment_id, employee_no FROM employees WHERE id = ?", [term]);
      return { personId: person.insertId, term, employmentId: Number(row.employment_id), empNo: String(row.employee_no) };
    };
    const mine = await makePerson(PERSON_NAME);
    const other = await makePerson(OTHER_NAME);

    const [work] = await conn.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [campus, `MA${STAMP}`.slice(0, 18), `E2E day shift ${STAMP}`]);
    const [off] = await conn.execute("INSERT INTO shifts (campus_id, code, name, kind) VALUES (?, ?, ?, 'WEEKLY_OFF')", [campus, `MO${STAMP}`.slice(0, 18), `E2E week off ${STAMP}`]);
    const [period] = await conn.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status, published_at) VALUES (?, ?, ?, 'PUBLISHED', NOW(3)) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)", [campus, dept, `${lastMonth}-01`]);
    const entry = (person, date, shift) =>
      conn.execute("INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)", [campus, period.insertId, person.employmentId, person.term, dept, hospital, date, shift]);
    await entry(mine, day(3), work.insertId);
    await entry(mine, day(4), work.insertId);
    await entry(mine, day(5), off.insertId);
    await entry(other, day(3), work.insertId);

    let n = 0;
    const punch = (person, date, hhmmUtc) =>
      conn.execute("INSERT INTO attendance_punches (campus_id, source_id, source_code, employment_id, punched_at, match_status) VALUES (?, ?, ?, ?, ?, 'MATCHED')", [campus, sourceBase + ++n, person.empNo, person.employmentId, utc(date, hhmmUtc)]);
    await punch(mine, day(3), "03:42"); // 09:12 India: 12 minutes late, within the 30 / 90 grace
    await punch(mine, day(3), "11:32"); // 17:02 India
    await punch(mine, day(4), "03:30"); // 09:00 India, and no out punch: a missed punch
    await punch(other, day(3), "05:41"); // 11:11 India, someone else's punch that must never show
    await punch(other, day(3), "11:30");

    const [role] = await conn.execute("SELECT id FROM roles WHERE code = ?", [ROLE[0]]);
    let roleId = role[0]?.id;
    if (!roleId) {
      roleId = (await conn.execute("INSERT INTO roles (code, name, is_system) VALUES (?, ?, 0)", [ROLE[0], ROLE[1]]))[0].insertId;
      for (const permission of ROLE[2]) await conn.execute("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, p.id FROM permissions p WHERE p.code = ?", [roleId, permission]);
    }
    for (const [account, personId] of [[EMPLOYEE, mine.personId], [UNLINKED, null]]) {
      if (await idBy("SELECT id FROM users WHERE username = ?", [account.username])) continue;
      const passwordHash = await hash(account.password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 }); // same settings as e2e/global-setup.js
      const [user] = await conn.execute("INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled, person_id) VALUES (?, ?, ?, 0, NULL, 0, ?)", [account.username, account.displayName, passwordHash, personId]);
      await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'CAMPUS', NULL)", [user.insertId, roleId, campus]);
    }
    return mine.empNo;
  } finally {
    await conn.end();
  }
}

const dayRow = (page, date) => page.locator(`[data-testid="days-table"] tr[data-date="${date}"]`);

test.describe.serial("My attendance", () => {
  let empNo;
  test.beforeAll(async () => {
    empNo = await seed();
  });

  test("an employee sees their own month: the late within grace, the missed punch, the week off and the grace used", async ({ page }) => {
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance?month=${lastMonth}`);
    await expect(page.getByRole("heading", { name: "My attendance" })).toBeVisible();
    await expect(page.getByText(new RegExp(`Emp No ${empNo} · ${PERSON_NAME}`))).toBeVisible();
    await expect(page.getByText("Grace: 30 min a day, 90 min a month")).toBeVisible();

    const late = dayRow(page, day(3));
    await expect(late).toContainText("09:12");
    await expect(late).toContainText("17:02");
    await expect(late).toContainText("7h 50m");
    await expect(late.getByLabel("Present, late within grace")).toHaveText("P");
    await expect(late.getByLabel("Late in 12 minutes, within what is allowed")).toBeVisible();
    await expect(late).toContainText("09:00"); // the shift in
    await expect(late).toContainText("17:00"); // the shift out
    await expect(late).toContainText("grace used 12 of 90");

    // a missed punch of last month: the time to regularise it has passed, so it reads UA (unauthorised absence)
    await expect(dayRow(page, day(4)).getByLabel("Unauthorised absence")).toHaveText("UA");
    await expect(dayRow(page, day(4))).toContainText("Missed punch: unauthorised absence, not regularised within 2 days.");
    await expect(dayRow(page, day(4))).toContainText("09:00");
    await expect(dayRow(page, day(5))).toContainText("Week off");
    await expect(dayRow(page, day(5)).getByLabel("Week off")).toHaveText("WOFF");

    await expect(page.getByTestId("tile-grace")).toContainText("Grace used 12 of 90 min");
    await expect(page.getByTestId("tile-missed")).toContainText("1");
  });

  test("the # button opens the day's details with every punch and its device", async ({ page }) => {
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance?month=${lastMonth}`);
    await dayRow(page, day(3)).getByRole("button", { name: /^Details of/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(`Emp No ${empNo}`);
    await expect(dialog).toContainText("09:12");
    await expect(dialog).toContainText("17:02");
    await expect(dialog).toContainText("Device not named");
  });

  test("another employee's punches never show, and the URL cannot name another employee", async ({ page }) => {
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, `/hr/attendance?month=${lastMonth}&employment=1&empNo=${OTHER_NAME}`);
    await expect(page.getByText("11:11")).toHaveCount(0);
    await expect(page.getByText(OTHER_NAME)).toHaveCount(0);
    await expect(page.getByText(new RegExp(`Emp No ${empNo}`))).toBeVisible();
  });

  test("My attendance is in the HRM menu, and the month buttons move between months", async ({ page }) => {
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/attendance");
    await expect(page.locator("[data-slot='sidebar']").getByRole("link", { name: "My attendance" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Next month" })).toBeDisabled();
    await page.getByRole("button", { name: "Previous month" }).click();
    await expect(page).toHaveURL(new RegExp(`month=${lastMonth}$`));
    await expect(page.getByText("Grace used 12 of 90 min")).toBeVisible();
  });

  test("a month in the future is refused with a message and the current month is shown", async ({ page }) => {
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/attendance?month=2099-01");
    await expect(page.getByRole("alert").filter({ hasText: "Choose a month from January 2020 up to the current month." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "My attendance" })).toBeVisible();
  });

  test("a login that is not linked to an employee is told so", async ({ page }) => {
    await signIn(page, UNLINKED);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/attendance");
    await expect(page.getByText("Your login is not linked to an employee record yet. Ask HR to link it.")).toBeVisible();
  });

  test("an account without the right cannot open the page", async ({ page }) => {
    await signIn(page, NOMENU);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/attendance");
    await expect(page.getByRole("heading", { name: "My attendance" })).toHaveCount(0);
  });
});
