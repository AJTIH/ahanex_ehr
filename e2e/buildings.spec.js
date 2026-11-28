import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const STAMP = Date.now().toString(36).toUpperCase();
const ITEM = { name: `E2E Building ${STAMP}` };
const RENAMED = `E2E Building Renamed ${STAMP}`;

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });

test.describe.serial("buildings master (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Buildings menu is a tile on the Settings page and the page loads", async ({ page }) => {
    await open(page, "/settings"); // the Settings sidebar is three buttons; the menus are tiles on the Settings page
    await expect(page.getByRole("main").getByRole("link", { name: "Buildings" }).first()).toBeVisible();
    await open(page, "/buildings");
    await expect(page.getByRole("heading", { name: "Buildings" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^All/ })).toBeVisible();
  });

  test("validation messages come from the shadcn Field and block the save", async ({ page }) => {
    await open(page, "/buildings/new");
    await page.getByRole("button", { name: "Create building" }).click();
    await expect(page.getByText("Enter a building name.")).toBeVisible();
    await expect(page).toHaveURL(/\/buildings\/new$/);
  });

  test("creates a building with a generated code, and it is audited", async ({ page }) => {
    await open(page, "/buildings/new");
    await expect(page.getByLabel("Code")).toBeDisabled();
    await page.getByLabel("Name").fill(ITEM.name);
    // Nine choices (Not assigned + the eight organizations) make this a searchable list whose items are buttons.
    await page.getByLabel("Organization").click();
    await page
      .getByRole("option", { name: "Travancore Dental College", exact: true })
      .or(page.getByRole("dialog").getByRole("button", { name: "Travancore Dental College", exact: true }))
      .first()
      .click();
    await page.getByRole("button", { name: "Create building" }).click();

    await expect(page).toHaveURL(/\/buildings$/);
    await expect(rowOf(page, ITEM.name).getByText("Active")).toBeVisible();
    await expect(rowOf(page, ITEM.name).getByText("Travancore Dental College")).toBeVisible();
    expect(await scalar("SELECT o.name FROM buildings b JOIN organizations o ON o.id = b.organization_id WHERE b.name = ?", [ITEM.name])).toBe(
      "Travancore Dental College",
    );
    ITEM.code = await scalar("SELECT code FROM buildings WHERE name = ?", [ITEM.name]);
    expect(ITEM.code).toMatch(/^BLD\d{4,}$/);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'CREATE' AND entity_type = 'buildings' AND summary = ?", [
        `Building ${ITEM.code} created`,
      ]),
    ).toBe(1);
  });

  test("the same name in the same place is refused with a readable message", async ({ page }) => {
    await open(page, "/buildings/new");
    await page.getByLabel("Name").fill(ITEM.name);
    await page.getByRole("button", { name: "Create building" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already exists" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/buildings\/new$/);
  });

  test("the code is locked on edit; renaming and deactivating work and are audited", async ({ page }) => {
    await open(page, "/buildings");
    await rowOf(page, ITEM.name).getByRole("link", { name: `Edit ${ITEM.name}` }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByLabel("Code")).toBeDisabled();
    await expect(page.getByLabel("Code")).toHaveValue(ITEM.code);
    await page.getByLabel("Name").fill(RENAMED);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/buildings$/);
    expect(await scalar("SELECT name FROM buildings WHERE code = ?", [ITEM.code])).toBe(RENAMED);

    await rowOf(page, RENAMED).getByRole("link", { name: `Edit ${RENAMED}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/buildings$/);
    expect(await scalar("SELECT is_active FROM buildings WHERE code = ?", [ITEM.code])).toBe(0);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'UPDATE' AND entity_type = 'buildings' AND summary = ?", [
        `Building ${ITEM.code} deactivated`,
      ]),
    ).toBe(1);
  });

  test("a building that still has active floors cannot be deactivated", async ({ page }) => {
    await open(page, "/buildings");
    await rowOf(page, "Main Hospital Block").getByRole("link", { name: /^Edit / }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Deactivate its" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/buildings\/\d+\/edit$/);
  });
});

test.describe("buildings master (Viewer)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a viewer can read the list but is not offered Add or Edit", async ({ page }) => {
    await open(page, "/buildings");
    await expect(page.getByRole("heading", { name: "Buildings" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Add building/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Edit / }).first()).toHaveCount(0);
  });

  test("a viewer is refused the Add page", async ({ page }) => {
    await open(page, "/buildings/new");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});
