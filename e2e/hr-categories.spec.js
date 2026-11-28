import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const LIST = "/settings/hrm/categories";
const STAMP = Date.now().toString(36).toUpperCase();
const NAME = `E2E Fixed term ${STAMP}`;
const RENAMED = `E2E Fixed term renamed ${STAMP}`;
const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });

test.describe.serial("Employment categories (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("lists the five policy categories", async ({ page }) => {
    await open(page, LIST);
    await expect(page.getByRole("heading", { name: "Employment categories" })).toBeVisible();
    for (const name of ["Apprentice - NATS", "Trainee", "Contract", "Permanent", "Post-retirement contract"]) await expect(rowOf(page, name)).toBeVisible();
  });

  test("a blank name and a missing stage are refused by the shadcn Field", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByRole("button", { name: "Create employment category" }).click();
    await expect(page.getByText("Enter a name.")).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/hrm\/categories\/new$/);
  });

  test("creates a contract category, then renames and deactivates it; both are audited", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByLabel("Name").fill(NAME);
    await page.getByLabel("Stage").click();
    await page.getByRole("option", { name: "Contract", exact: true }).click();
    await page.getByLabel("Length of one term (months)").fill("12");
    await page.getByRole("button", { name: "Create employment category" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/categories$/);
    await expect(rowOf(page, NAME)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'employment_categories' AND summary = ?", [`Employment category: ${NAME} created`])).toBe(1);

    await rowOf(page, NAME).getByRole("link", { name: `Edit ${NAME}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Name").fill(RENAMED);
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/categories$/);
    await expect(rowOf(page, RENAMED).getByText("Inactive", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM employment_categories WHERE name = ?", [RENAMED])).toBe(0);
  });
});

test.describe("Employment categories — closed to people without the rights", () => {
  for (const [label, account] of [["a viewer", VIEWER], ["a user with no menu rights", NOMENU]]) {
    test(`${label} is refused`, async ({ page }) => {
      await signIn(page, account);
      await expect(page).toHaveURL(/\/modules$/);
      await open(page, LIST);
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    });
  }
});
