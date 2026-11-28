import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// An active employee with no profile at all (0 % complete) is set up directly in the database, then looked for on
// Profiles to complete. The Settings -> HRM -> Profile completion switches are flipped and restored.
// Needs migration 0060 (the checklist, HR.PROFILE / HR.COMPLETION rights) and a seeded database.
const STAMP = Date.now().toString(36).toUpperCase();
const NAME = `E2E Incomplete ${STAMP}`;
let employeeId;

async function seedIncompletePerson() {
  const conn = await connect(testDatabaseName()); // the throwaway test database the e2e server uses (never the real one)
  try {
    const [[campus]] = await conn.query("SELECT id FROM campuses WHERE code = 'TMC'");
    const [[org]] = await conn.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [campus.id]);
    const [[cat]] = await conn.query("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' AND is_active = 1 ORDER BY id LIMIT 1", [campus.id]);
    const base = 8_500_000_000 + Math.floor(Math.random() * 1_000_000);
    const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus.id, NAME]);
    const [employment] = await conn.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2026-01-05')", [campus.id, person.insertId, base]);
    const [term] = await conn.execute(
      "INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start) VALUES (?, ?, ?, ?, ?, ?, '2026-01-05')",
      [campus.id, person.insertId, employment.insertId, cat.id, org.id, base + 1],
    );
    return { id: Number(term.insertId), empId: base, employeeNo: String(base + 1) };
  } finally {
    await conn.end();
  }
}

test.describe.serial("Profiles to complete (Super Administrator)", () => {
  let seeded;
  test.beforeAll(async () => {
    seeded = await seedIncompletePerson();
    employeeId = seeded.id;
  });
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("an employee with an empty profile is listed with 0% and who entered them", async ({ page }) => {
    await open(page, "/hr/profiles-to-complete");
    await expect(page.getByRole("heading", { name: "Profiles to complete" })).toBeVisible();
    await page.getByPlaceholder("Search name or Emp No…").fill(NAME);
    const row = page.getByRole("row").filter({ has: page.getByText(NAME, { exact: true }) });
    await expect(row).toBeVisible();
    await expect(row.getByText(seeded.employeeNo, { exact: true })).toBeVisible();
    await expect(row.getByText("0%", { exact: true })).toBeVisible();
    await expect(row.getByText("System", { exact: true })).toBeVisible();
  });

  test("search by Emp No finds the same person, and an unknown text finds nobody", async ({ page }) => {
    await open(page, "/hr/profiles-to-complete");
    const search = page.getByPlaceholder("Search name or Emp No…");
    await search.fill(seeded.employeeNo);
    await expect(page.getByRole("link", { name: NAME })).toBeVisible();
    await search.fill(`nobody-${STAMP}`);
    await expect(page.getByRole("link", { name: NAME })).toHaveCount(0);
  });

  test("clicking the name opens that employee's profile", async ({ page }) => {
    await open(page, "/hr/profiles-to-complete");
    await page.getByPlaceholder("Search name or Emp No…").fill(NAME);
    await page.getByRole("link", { name: NAME }).click();
    await expect(page).toHaveURL(new RegExp(`/hr/employees/${employeeId}/profile$`));
  });

  test("the HRM menu lists Profiles to complete", async ({ page }) => {
    await open(page, "/hr");
    // The HRM sidebar groups its menus; Profiles to complete is under Employee record.
    const sidebar = page.locator("[data-slot='sidebar']");
    await sidebar.getByRole("button", { name: "Employee record", exact: true }).click();
    await expect(sidebar.getByRole("link", { name: "Profiles to complete" })).toBeVisible();
  });

  test("a field is ticked off on the Profile completion settings and audited, then restored", async ({ page }) => {
    await open(page, "/settings/hrm/completion");
    await expect(page.getByRole("heading", { name: "Profile completion" })).toBeVisible();
    const toggle = page.getByRole("switch", { name: "Landline counts toward completion" });
    const before = await toggle.getAttribute("aria-checked");
    const flipped = before === "true" ? "false" : "true";
    const audits = () => scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'profile_completion_fields' AND summary LIKE 'Profile completion: Landline%'");
    const auditsBefore = Number(await audits());

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", flipped);
    await expect.poll(async () => Number(await scalar("SELECT counts FROM profile_completion_fields WHERE field_code = 'LANDLINE' ORDER BY id LIMIT 1"))).toBe(flipped === "true" ? 1 : 0);
    expect(Number(await audits())).toBe(auditsBefore + 1);

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("switch", { name: "Landline counts toward completion" })).toHaveAttribute("aria-checked", flipped);

    // put the setting back
    await page.getByRole("switch", { name: "Landline counts toward completion" }).click();
    await expect(page.getByRole("switch", { name: "Landline counts toward completion" })).toHaveAttribute("aria-checked", before);
    await expect.poll(async () => Number(await audits())).toBe(auditsBefore + 2);
  });

  test("doctor-only fields carry a Doctors only badge", async ({ page }) => {
    await open(page, "/settings/hrm/completion");
    await expect(page.getByText("Doctors only")).toHaveCount(2);
  });
});

test.describe("Profiles to complete — closed to people without the rights", () => {
  for (const [label, account] of [["a viewer", VIEWER], ["a user with no menu rights", NOMENU]]) {
    test(`${label} is refused the list and the settings`, async ({ page }) => {
      await signIn(page, account);
      await expect(page).toHaveURL(/\/modules$/);
      await open(page, "/hr/profiles-to-complete");
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
      await expect(page.getByRole("link", { name: NAME })).toHaveCount(0);
      await open(page, "/settings/hrm/completion");
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    });
  }
});
