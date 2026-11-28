import { expect, open, scalar, signIn, test } from "./support/test.js";
import { ADMIN } from "./support/accounts.js";

// Attendance rules (migration 0076 must be applied: attendance_rules with the seeded Default, the HR.ATTENDRULE.* rights). The Super Administrator adds a
// rule for one organization, sees the worked examples follow the numbers on the form, and meets the protections: one active rule per organization, and
// the default can neither be switched off nor given an organization. The HR policy page no longer has the grace inputs.
const STAMP = Date.now().toString(36).toUpperCase();
const CODE = `E2E${STAMP}`.slice(0, 20);
const NAME = `E2E Ward rule ${STAMP}`;
const SECOND_CODE = `E2F${STAMP}`.slice(0, 20);

// Opens a searchable picker (a dialog with one button per item) and picks an item, retrying the pair if the page was not ready for the click yet.
async function choose(page, trigger, item) {
  await expect(async () => {
    await trigger.click();
    await page.getByRole("dialog").getByRole("button", { name: item }).first().click({ timeout: 4000 });
  }).toPass({ timeout: 20_000 });
}

test.describe.serial("Attendance rules (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Settings page lists Attendance rules, and the seeded Default is there with the policy's numbers", async ({ page }) => {
    await open(page, "/settings/hrm");
    await expect(page.getByRole("link", { name: /^Attendance rules/ }).first()).toBeVisible();
    await open(page, "/settings/hrm/attendance-rules");
    await expect(page.getByRole("heading", { name: "Attendance rules" })).toBeVisible();
    const row = page.getByRole("row").filter({ hasText: "DEFAULT" });
    await expect(row).toBeVisible();
    await expect(row).toContainText("All organizations");
    await expect(row).toContainText("30 / 90 min");
    await expect(row).toContainText("Half a day");
  });

  test("a rule is added for an organization: the examples follow the numbers, Try your own works, and the rule is saved and audited", async ({ page }) => {
    await open(page, "/settings/hrm/attendance-rules/new");
    await page.getByLabel("Code", { exact: true }).fill(CODE);
    await page.getByLabel("Name", { exact: true }).fill(NAME);
    await choose(page, page.getByLabel("Applies to"), /Dental College/);

    // The worked examples use the numbers on the form.
    await expect(page.getByText(/35 min is over the 30-minute daily limit/)).toBeVisible();
    await page.getByLabel("Grace per day (minutes)").fill("45");
    await expect(page.getByText(/50 min is over the 45-minute daily limit/)).toBeVisible();
    await expect(page.getByText(/35 min is over the 30-minute daily limit/)).toHaveCount(0);

    // Try your own.
    await page.getByLabel("In punch", { exact: true }).fill("09:45");
    await expect(page.getByRole("status").filter({ hasText: "Late without valid reason" })).toBeVisible();
    await page.getByLabel("In punch", { exact: true }).fill("09:10");
    await expect(page.getByRole("status").filter({ hasText: "Late 10 min, within grace" })).toBeVisible();

    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/attendance-rules$/);
    const row = page.getByRole("row").filter({ hasText: CODE });
    await expect(row).toContainText("Dental College");
    await expect(row).toContainText("45 / 90 min");
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'ATTENDANCE_RULE_CREATED'")).toBeGreaterThan(0);
    expect(await scalar("SELECT late_grace_day_minutes FROM attendance_rules WHERE code = ?", [CODE])).toBe(45);
  });

  test("a second active rule for the same organization is refused with a message", async ({ page }) => {
    await open(page, "/settings/hrm/attendance-rules/new");
    await page.getByLabel("Code", { exact: true }).fill(SECOND_CODE);
    await page.getByLabel("Name", { exact: true }).fill(`${NAME} again`);
    await choose(page, page.getByLabel("Applies to"), /Dental College/);
    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "An active rule already exists for this organization." })).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM attendance_rules WHERE code = ?", [SECOND_CODE])).toBe(0);
  });

  test("a number the schema refuses is shown on the field, and a daily grace above the monthly one too", async ({ page }) => {
    await open(page, "/settings/hrm/attendance-rules/new");
    await page.getByLabel("Code", { exact: true }).fill(`E2G${STAMP}`.slice(0, 20));
    await page.getByLabel("Name", { exact: true }).fill(`${NAME} bad`);
    await page.getByLabel("Early-going tolerance (minutes)").fill("");
    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(page.getByText("Enter the early-going tolerance in minutes.")).toBeVisible();
    await page.getByLabel("Early-going tolerance (minutes)").fill("0");
    await page.getByLabel("Grace per day (minutes)").fill("100");
    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(page.getByText("The daily grace cannot be more than the monthly grace.")).toBeVisible();
  });

  test("the default rule cannot be switched off or given an organization", async ({ page }) => {
    await open(page, "/settings/hrm/attendance-rules");
    await page.getByRole("link", { name: /^Edit Default/ }).click();
    await expect(page).toHaveURL(/\/attendance-rules\/\d+\/edit$/);
    await expect(page.getByRole("checkbox", { name: /Active/ })).toBeDisabled();
    await expect(page.getByLabel("Applies to")).toBeDisabled();
    await expect(page.getByText("The default rule applies to every organization.")).toBeVisible();
  });

  test("the worked examples of a row open from the list", async ({ page }) => {
    await open(page, "/settings/hrm/attendance-rules");
    await page.getByRole("button", { name: `Examples of ${NAME}` }).click();
    await expect(page.getByRole("dialog")).toContainText("50 min is over the 45-minute daily limit");
  });

  test("the HR policy page no longer has the grace inputs and links to Attendance rules", async ({ page }) => {
    await open(page, "/settings/hrm/policy");
    await expect(page.getByText("Attendance and leave")).toBeVisible();
    await expect(page.getByLabel("Grace minutes per month")).toHaveCount(0);
    await expect(page.getByLabel("Grace minutes per day")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Attendance rules" }).last()).toBeVisible();
  });
});
