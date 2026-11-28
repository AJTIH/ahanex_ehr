import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const STAMP = Date.now().toString(36).toUpperCase();
const ITEM = { name: `E2E Floor ${STAMP}` };
const RENAMED = `E2E Floor Renamed ${STAMP}`;

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });

test.describe.serial("floors master (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Floors menu is a tile on the Settings page and the page loads", async ({ page }) => {
    await open(page, "/settings"); // the Settings sidebar is three buttons; the menus are tiles on the Settings page
    await expect(page.getByRole("main").getByRole("link", { name: "Floors" }).first()).toBeVisible();
    await open(page, "/floors");
    await expect(page.getByRole("heading", { name: "Floors" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^All/ })).toBeVisible();
  });

  test("validation messages come from the shadcn Field and block the save", async ({ page }) => {
    await open(page, "/floors/new");
    await page.getByRole("button", { name: "Create floor" }).click();
    await expect(page.getByText("Enter a floor name.")).toBeVisible();
    await expect(page.getByText("Choose a building.")).toBeVisible();
    await expect(page).toHaveURL(/\/floors\/new$/);
  });

  test("creates a floor with a generated code, and it is audited", async ({ page }) => {
    await open(page, "/floors/new");
    await expect(page.getByLabel("Code")).toBeDisabled();
    await page.getByLabel("Building").click();
    await page.getByRole("option", { name: "Main Hospital Block", exact: true }).click();
    await page.getByLabel("Name").fill(ITEM.name);
    await page.getByLabel("Level").fill("3");
    await page.getByRole("button", { name: "Create floor" }).click();

    await expect(page).toHaveURL(/\/floors$/);
    await expect(rowOf(page, ITEM.name).getByText("Active")).toBeVisible();
    ITEM.code = await scalar("SELECT code FROM floors WHERE name = ?", [ITEM.name]);
    expect(ITEM.code).toMatch(/^FLR\d{4,}$/);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'CREATE' AND entity_type = 'floors' AND summary = ?", [
        `Floor ${ITEM.code} created`,
      ]),
    ).toBe(1);
  });

  test("the same name in the same place is refused with a readable message", async ({ page }) => {
    await open(page, "/floors/new");
    await page.getByLabel("Building").click();
    await page.getByRole("option", { name: "Main Hospital Block", exact: true }).click();
    await page.getByLabel("Name").fill(ITEM.name);
    await page.getByRole("button", { name: "Create floor" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already exists" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/floors\/new$/);
  });

  test("the code is locked on edit; renaming and deactivating work and are audited", async ({ page }) => {
    await open(page, "/floors");
    await rowOf(page, ITEM.name).getByRole("link", { name: `Edit ${ITEM.name}` }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByLabel("Code")).toBeDisabled();
    await expect(page.getByLabel("Code")).toHaveValue(ITEM.code);
    await page.getByLabel("Name").fill(RENAMED);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/floors$/);
    expect(await scalar("SELECT name FROM floors WHERE code = ?", [ITEM.code])).toBe(RENAMED);

    await rowOf(page, RENAMED).getByRole("link", { name: `Edit ${RENAMED}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/floors$/);
    expect(await scalar("SELECT is_active FROM floors WHERE code = ?", [ITEM.code])).toBe(0);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'UPDATE' AND entity_type = 'floors' AND summary = ?", [
        `Floor ${ITEM.code} deactivated`,
      ]),
    ).toBe(1);
  });

  test("a floor that still has active rooms cannot be deactivated", async ({ page }) => {
    await open(page, "/floors");
    await rowOf(page, "Second Floor").getByRole("link", { name: /^Edit / }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Deactivate its" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/floors\/\d+\/edit$/);
  });
});

test.describe("floors master (Viewer)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a viewer can read the list but is not offered Add or Edit", async ({ page }) => {
    await open(page, "/floors");
    await expect(page.getByRole("heading", { name: "Floors" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Add floor/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Edit / }).first()).toHaveCount(0);
  });

  test("a viewer is refused the Add page", async ({ page }) => {
    await open(page, "/floors/new");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});
