import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const LIST = "/settings/hrm/leave-types";
const STAMP = Date.now().toString(36).toUpperCase();
const CODE = `E${STAMP}`; // at most 10 letters and digits
const NAME = `E2E Leave ${STAMP}`;
const RENAMED = `E2E Leave renamed ${STAMP}`;
const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });
// The list is paged (14 seeded types), so every lookup goes through the search box first.
const find = async (page, name) => {
  await page.getByPlaceholder("Search leave types...").fill(name);
  return rowOf(page, name);
};

test.describe.serial("Leave types (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the menu entry opens the list, which has the seeded Casual and Maternity (women only) types", async ({ page }) => {
    await open(page, "/settings/hrm");
    await page.getByRole("link", { name: /^Leave types/ }).first().click();
    await expect(page).toHaveURL(/\/settings\/hrm\/leave-types$/);
    await expect(page.getByRole("heading", { name: "Leave types" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(await find(page, "Casual")).toBeVisible();
    const maternity = await find(page, "Maternity");
    await expect(maternity).toBeVisible();
    await expect(maternity.getByText("Women only", { exact: true })).toBeVisible();
  });

  test("a blank code and name are refused by the shadcn Field", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByRole("button", { name: "Create leave type" }).click();
    await expect(page.getByText("Enter a code.")).toBeVisible();
    await expect(page.getByText("Enter a name.")).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/hrm\/leave-types\/new$/);
  });

  test("creates a leave type, then renames and deactivates it", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByLabel("Code", { exact: true }).fill(CODE);
    await page.getByLabel("Name", { exact: true }).fill(NAME);
    await page.getByRole("button", { name: "Create leave type" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/leave-types$/);
    await page.waitForLoadState("networkidle");
    await expect(await find(page, NAME)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM leave_types WHERE name = ?", [NAME])).toBe(1);

    await (await find(page, NAME)).getByRole("link", { name: `Edit ${NAME}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Name", { exact: true }).fill(RENAMED);
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/leave-types$/);
    await page.waitForLoadState("networkidle");
    await expect((await find(page, RENAMED)).getByText("Inactive", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM leave_types WHERE name = ?", [RENAMED])).toBe(0);
  });

  test("reactivates it", async ({ page }) => {
    await open(page, LIST);
    await (await find(page, RENAMED)).getByRole("link", { name: `Edit ${RENAMED}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/leave-types$/);
    await page.waitForLoadState("networkidle");
    await expect((await find(page, RENAMED)).getByText("Active", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM leave_types WHERE name = ?", [RENAMED])).toBe(1);
  });

  test("the Entitlements dialog saves the days of a category and they are there after a reload", async ({ page }) => {
    await open(page, LIST);
    await (await find(page, RENAMED)).getByRole("button", { name: `Entitlements of ${RENAMED}` }).click();
    const dialog = page.getByRole("dialog");
    const days = dialog.getByLabel("Days per year").first();
    await expect(days).toBeVisible();
    await days.fill("9");
    await dialog.getByRole("button", { name: "Save entitlements" }).click();
    await expect(dialog).toBeHidden();
    expect(await scalar("SELECT COUNT(*) FROM leave_entitlements e JOIN leave_types lt ON lt.id = e.leave_type_id WHERE lt.name = ?", [RENAMED])).toBe(1);

    await page.reload();
    await page.waitForLoadState("networkidle");
    await (await find(page, RENAMED)).getByRole("button", { name: `Entitlements of ${RENAMED}` }).click();
    await expect(page.getByRole("dialog").getByLabel("Days per year").first()).toHaveValue("9");
  });
});

test.describe("Leave types — closed to people without the rights", () => {
  for (const [label, account] of [["a viewer", VIEWER], ["a user with no menu rights", NOMENU]]) {
    test(`${label} is refused`, async ({ page }) => {
      await signIn(page, account);
      await expect(page).toHaveURL(/\/modules$/);
      await open(page, LIST);
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    });
  }
});
