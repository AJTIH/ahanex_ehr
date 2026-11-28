import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const LIST = "/settings/hrm/shifts";
const STAMP = Date.now().toString(36).toUpperCase();
const CODE = `E2E${STAMP}`; // at most 20 letters and digits
const NAME = `E2E Shift ${STAMP}`;
const RENAMED = `E2E Shift renamed ${STAMP}`;
const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });
const find = async (page, name) => {
  await page.getByPlaceholder("Search shifts...").fill(name);
  return rowOf(page, name);
};

test.describe.serial("Shifts (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the menu entry opens the list", async ({ page }) => {
    await open(page, "/settings/hrm");
    await page.getByRole("link", { name: /^Shifts/ }).first().click();
    await expect(page).toHaveURL(/\/settings\/hrm\/shifts$/);
    await expect(page.getByRole("heading", { name: "Shifts" })).toBeVisible();
  });

  test("a work shift without times is refused with a message", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByLabel("Code", { exact: true }).fill(`${CODE}X`);
    await page.getByLabel("Name", { exact: true }).fill(`${NAME} no times`);
    await page.getByRole("button", { name: "Create shift" }).click();
    await expect(page.getByText("Enter the start time.")).toBeVisible();
    await expect(page.getByText("Enter the end time.")).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/hrm\/shifts\/new$/);
    expect(await scalar("SELECT COUNT(*) FROM shifts WHERE code = ?", [`${CODE}X`])).toBe(0);
  });

  test("a shift ticked as ending after midnight but ending the same day is refused", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByLabel("Code", { exact: true }).fill(`${CODE}Y`);
    await page.getByLabel("Name", { exact: true }).fill(`${NAME} same day`);
    await page.getByLabel("Start time", { exact: true }).fill("07:00");
    await page.getByLabel("End time", { exact: true }).fill("15:00");
    await page.getByRole("checkbox", { name: "Ends after midnight" }).click();
    await page.getByRole("button", { name: "Create shift" }).click();
    await expect(page.getByText("this shift ends the same day")).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/hrm\/shifts\/new$/);
  });

  test("creates a work shift with times, then renames and deactivates it", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByLabel("Code", { exact: true }).fill(CODE);
    await page.getByLabel("Name", { exact: true }).fill(NAME);
    await page.getByLabel("Start time", { exact: true }).fill("07:00");
    await page.getByLabel("End time", { exact: true }).fill("15:00");
    await page.getByRole("button", { name: "Create shift" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/shifts$/);
    await page.waitForLoadState("networkidle");
    const row = await find(page, NAME);
    await expect(row).toBeVisible();
    await expect(row.getByText("07:00", { exact: false })).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM shifts WHERE code = ?", [CODE])).toBe(1);

    await row.getByRole("link", { name: `Edit ${NAME}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Name", { exact: true }).fill(RENAMED);
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/shifts$/);
    await page.waitForLoadState("networkidle");
    await expect((await find(page, RENAMED)).getByText("Inactive", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM shifts WHERE code = ?", [CODE])).toBe(0);
  });

  test("reactivates it", async ({ page }) => {
    await open(page, LIST);
    await (await find(page, RENAMED)).getByRole("link", { name: `Edit ${RENAMED}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/shifts$/);
    await page.waitForLoadState("networkidle");
    await expect((await find(page, RENAMED)).getByText("Active", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM shifts WHERE code = ?", [CODE])).toBe(1);
  });

  test("the Departments dialog maps a department and it is still ticked after a reload", async ({ page }) => {
    await open(page, LIST);
    await (await find(page, RENAMED)).getByRole("button", { name: `Departments of ${RENAMED}` }).click();
    const dialog = page.getByRole("dialog");
    const first = dialog.getByRole("group", { name: "Departments" }).getByRole("checkbox").first();
    await expect(first).toBeVisible();
    await first.click();
    await expect(first).toBeChecked();
    await dialog.getByRole("button", { name: "Save departments" }).click();
    await expect(dialog).toBeHidden();
    expect(await scalar("SELECT COUNT(*) FROM department_shifts ds JOIN shifts s ON s.id = ds.shift_id WHERE s.code = ?", [CODE])).toBe(1);

    await page.reload();
    await page.waitForLoadState("networkidle");
    await (await find(page, RENAMED)).getByRole("button", { name: `Departments of ${RENAMED}` }).click();
    await expect(page.getByRole("dialog").getByRole("group", { name: "Departments" }).getByRole("checkbox").first()).toBeChecked();
  });
});

test.describe("Shifts — closed to people without the rights", () => {
  for (const [label, account] of [["a viewer", VIEWER], ["a user with no menu rights", NOMENU]]) {
    test(`${label} is refused`, async ({ page }) => {
      await signIn(page, account);
      await expect(page).toHaveURL(/\/modules$/);
      await open(page, LIST);
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    });
  }
});
