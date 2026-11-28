import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const LIST = "/settings/hrm/seniority";
const STAMP = Date.now().toString(36).toUpperCase();
const NAME = `E2E Deputy ${STAMP}`;
const RENAMED = `E2E Deputy renamed ${STAMP}`;
// A rank no seed uses (the seed is 10..70) and inside the allowed 1..1000: random per run so a repeated run rarely clashes.
const RANK = 100 + Math.floor(Math.random() * 900);
const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });

test.describe.serial("Seniority levels (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("lists the seven starting levels with their ranks", async ({ page }) => {
    await open(page, LIST);
    await expect(page.getByRole("heading", { name: "Seniority levels" })).toBeVisible();
    for (const [name, rank] of [["Staff", "10"], ["Assistant Manager", "40"], ["Head", "70"]]) {
      await expect(rowOf(page, name)).toBeVisible();
      await expect(rowOf(page, name).getByText(rank, { exact: true })).toBeVisible();
    }
  });

  test("a blank name and a missing rank are refused by the shadcn Field", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByRole("button", { name: "Create seniority level" }).click();
    await expect(page.getByText("Enter a name.")).toBeVisible();
    await expect(page.getByText("Enter the rank.")).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/hrm\/seniority\/new$/);
  });

  test("a rank another level already has is refused", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByLabel("Name").fill(`E2E clash ${STAMP}`);
    await page.getByLabel("Rank").fill("40");
    await page.getByRole("button", { name: "Create seniority level" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already has this rank" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/hrm\/seniority\/new$/);
  });

  test("creates a level, then renames and deactivates it; both are audited", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByLabel("Name").fill(NAME);
    await page.getByLabel("Rank").fill(String(RANK));
    await page.getByRole("button", { name: "Create seniority level" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/seniority$/);
    await expect(rowOf(page, NAME)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'seniority_levels' AND summary = ?", [`Seniority level: ${NAME} created`])).toBe(1);

    await rowOf(page, NAME).getByRole("link", { name: `Edit ${NAME}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Name").fill(RENAMED);
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/seniority$/);
    await expect(rowOf(page, RENAMED).getByText("Inactive", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM seniority_levels WHERE name = ?", [RENAMED])).toBe(0);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'seniority_levels' AND summary = ?", [`Seniority level: ${NAME} deactivated`])).toBe(1);
  });
});

test.describe("Seniority levels — closed to people without the rights", () => {
  for (const [label, account] of [["a viewer", VIEWER], ["a user with no menu rights", NOMENU]]) {
    test(`${label} is refused`, async ({ page }) => {
      await signIn(page, account);
      await expect(page).toHaveURL(/\/modules$/);
      await open(page, LIST);
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    });
  }
});
