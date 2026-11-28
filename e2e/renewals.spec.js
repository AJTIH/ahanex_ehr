import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// A contract that ends in 10 days is set up directly in the database (the screens only add people from today), then the
// renewal is approved on the Renewals page. Needs migrations 0042 to 0044 and a seeded database.
const STAMP = Date.now().toString(36).toUpperCase();
const NAME = `E2E Renewal ${STAMP}`;
let employeeId;

// The app counts days at the campus (Asia/Kolkata), not in UTC or in the database session's time zone. Between midnight and about
// 05:30 IST the UTC date is still "yesterday", so every date the test seeds or types comes from this campus date instead.
const campusToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const campusDay = (plusDays) => new Date(Date.parse(`${campusToday}T00:00:00Z`) + plusDays * 86_400_000).toISOString().slice(0, 10);

// Puts the Contract renewal "Approval required" switch back to its default (ON) for the specs that follow.
async function releaseApprovalSwitch() {
  const conn = await connect(testDatabaseName());
  try {
    await conn.execute("DELETE FROM app_settings WHERE setting_key = 'approval.required.CONTRACT_RENEWAL'");
  } finally {
    await conn.end();
  }
}

async function seedContract(name = NAME) {
  // The throwaway test database that the e2e server uses (never the real one).
  const conn = await connect(testDatabaseName());
  await conn.query("SET @today = ?", [campusToday]); // the seed below uses @today instead of @today
  // These tests act on the Renewals page directly ("Approve and issue next term"). The Contract renewal "Approval required" switch is ON by default, so switch it off here.
  await conn.execute("INSERT INTO app_settings (setting_key, setting_value) VALUES ('approval.required.CONTRACT_RENEWAL', '0') ON DUPLICATE KEY UPDATE setting_value = '0'");
  try {
    const [[campus]] = await conn.query("SELECT id FROM campuses WHERE code = 'TMC'");
    const [[org]] = await conn.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [campus.id]);
    const [[dept]] = await conn.query("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 LIMIT 1", [org.id]);
    const [[desg]] = await conn.query("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 LIMIT 1", [org.id]);
    const [[cat]] = await conn.query("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'CONTRACT' AND is_active = 1 ORDER BY id LIMIT 1", [campus.id]);
    const base = 8_000_000_000 + Math.floor(Math.random() * 1_000_000);
    const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus.id, name]);
    const [employment] = await conn.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, DATE_SUB(@today, INTERVAL 355 DAY))", [campus.id, person.insertId, base]);
    const [term] = await conn.execute(
      `INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, term_end)
       VALUES (?, ?, ?, ?, ?, ?, DATE_SUB(@today, INTERVAL 355 DAY), DATE_ADD(@today, INTERVAL 10 DAY))`,
      [campus.id, person.insertId, employment.insertId, cat.id, org.id, base + 1],
    );
    await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, DATE_SUB(@today, INTERVAL 355 DAY))", [term.insertId, org.id, dept.id, desg.id]);
    return { id: term.insertId, no: base + 1 };
  } finally {
    await conn.end();
  }
}

test.describe.serial("Renewals (Super Administrator)", () => {
  let seeded;
  test.beforeAll(async () => {
    seeded = await seedContract();
    employeeId = seeded.id;
  });
  test.afterAll(releaseApprovalSwitch);
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a contract ending in 10 days is on the Renewals page", async ({ page }) => {
    await open(page, "/hr/renewals");
    await expect(page.getByRole("heading", { name: "Renewal / Confirmation" })).toBeVisible();
    const row = page.getByRole("row").filter({ has: page.getByText(NAME, { exact: true }) });
    await expect(row).toBeVisible();
    await expect(row.getByText("10 days", { exact: true })).toBeVisible();
  });

  test("approving the renewal issues a new Emp No, closes the old term", async ({ page }) => {
    await open(page, "/hr/renewals");
    const row = page.getByRole("row").filter({ has: page.getByText(NAME, { exact: true }) });
    await row.getByRole("button", { name: "Approve and issue next term" }).click();
    await page.getByLabel("Employment category").click();
    await page.getByRole("option", { name: "Contract", exact: true }).click();
    await page.getByRole("button", { name: "Approve and issue", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeHidden(); // the save finished (while the dialog is open the table is hidden from role queries)
    await expect(page.getByRole("row").filter({ has: page.getByText(NAME, { exact: true }) })).toHaveCount(0);

    expect(await scalar("SELECT status FROM employees WHERE id = ?", [employeeId])).toBe("CLOSED");
    expect(await scalar("SELECT closed_reason FROM employees WHERE id = ?", [employeeId])).toBe("RENEWED");
    expect(await scalar("SELECT COUNT(*) FROM employees e JOIN employees o ON o.employment_id = e.employment_id WHERE o.id = ? AND e.status = 'ACTIVE' AND e.previous_employee_id = ?", [employeeId, employeeId])).toBe(1);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'TERM_ISSUED' AND summary LIKE ?", [`Term ${seeded.no} renewed%`])).toBe(1);
  });
});

// Needs migration 0047 (the switches and the scheduled-renewals table). The automatic-renewal switch is turned on and off
// again on the HR policy page; the renewal is approved for a start date in the future and the worker is not involved.
test.describe.serial("Renewals — approve now, run on the start date (Super Administrator)", () => {
  const SCHEDULED_NAME = `E2E Scheduled ${STAMP}`;
  const start = campusDay(11); // the day after the seeded term ends (it ends in 10 days at the campus; a later start leaves a gap and is refused)

  test.beforeAll(async () => {
    await seedContract(SCHEDULED_NAME);
  });
  test.afterAll(releaseApprovalSwitch);
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  async function setAutoRenew(page, on) {
    await open(page, "/settings/hrm/policy");
    const toggle = page.getByRole("switch", { name: "Renew contracts automatically" });
    if ((await toggle.getAttribute("aria-checked")) !== String(on)) {
      await toggle.click();
      await page.getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("HR policy settings updated")).toBeVisible();
    }
  }

  const rowOf = (page) => page.getByRole("row").filter({ has: page.getByText(SCHEDULED_NAME, { exact: true }) });

  async function scheduleIt(page) {
    await rowOf(page).getByRole("button", { name: "Approve and issue next term" }).click();
    await page.getByLabel("Employment category").click();
    await page.getByRole("option", { name: "Contract", exact: true }).click();
    await page.getByLabel("Next term starts on").fill(start);
    await page.getByRole("checkbox", { name: "Do it on the start date automatically" }).click();
    await page.getByRole("button", { name: "Approve and schedule", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  }

  test("the worker status is shown on the policy page", async ({ page }) => {
    await open(page, "/settings/hrm/policy");
    await expect(page.getByText(/HR worker:/)).toBeVisible();
  });

  test("the option is hidden while automatic renewal is off", async ({ page }) => {
    await setAutoRenew(page, false);
    await open(page, "/hr/renewals");
    await rowOf(page).getByRole("button", { name: "Approve and issue next term" }).click();
    await page.getByLabel("Next term starts on").fill(start);
    await expect(page.getByRole("checkbox", { name: "Do it on the start date automatically" })).toHaveCount(0);
  });

  test("schedules a renewal, shows Scheduled, cancels it and schedules it again", async ({ page }) => {
    await setAutoRenew(page, true);
    await open(page, "/hr/renewals");
    await scheduleIt(page);
    await expect(rowOf(page).getByText(`Scheduled for ${start}`)).toBeVisible();
    await expect(rowOf(page).getByRole("button", { name: "Approve and issue next term" })).toHaveCount(0);
    expect(await scalar("SELECT COUNT(*) FROM employee_scheduled_terms WHERE status = 'PENDING' AND term_start = ?", [start])).toBeGreaterThanOrEqual(1);

    await rowOf(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Cancel the schedule" }).click();
    await expect(rowOf(page).getByRole("button", { name: "Approve and issue next term" })).toBeVisible();
    await expect(rowOf(page).getByText(/Scheduled for/)).toHaveCount(0);

    await scheduleIt(page);
    await expect(rowOf(page).getByText(`Scheduled for ${start}`)).toBeVisible();
  });

  test("switches automatic renewal off again", async ({ page }) => {
    await setAutoRenew(page, false);
  });
});

test.describe("Renewals — closed to people without the rights", () => {
  for (const [label, account] of [["a viewer", VIEWER], ["a user with no menu rights", NOMENU]]) {
    test(`${label} is refused`, async ({ page }) => {
      await signIn(page, account);
      await expect(page).toHaveURL(/\/modules$/);
      await open(page, "/hr/renewals");
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    });
  }
});
