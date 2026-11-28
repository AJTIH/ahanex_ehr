import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const STAMP = Date.now().toString(36).toUpperCase();
const TITLE = { name: `E2E Title ${STAMP}` };
const RENAMED = `E2E Renamed ${STAMP}`;
const ORGANIZATION = "Travancore Medicity Hospital";

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });

test.describe.serial("designations master (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Designations page loads inside the Settings sidebar (Common settings)", async ({ page }) => {
    await open(page, "/designations");
    await expect(page.getByRole("heading", { name: "Designations" })).toBeVisible();
    // The Settings sidebar is three buttons now (Common / HRM / BIS settings); the designations menu lives under Common settings.
    await expect(page.getByRole("link", { name: "Common settings" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^All/ })).toBeVisible();
  });

  test("validation messages come from the shadcn Field and block the save", async ({ page }) => {
    await open(page, "/designations/new");
    await page.getByRole("button", { name: "Create designation" }).click();
    await expect(page.getByText("Enter a designation name.")).toBeVisible();
    await expect(page.getByText("Choose an organization.")).toBeVisible();
    await expect(page).toHaveURL(/\/designations\/new$/);
  });

  test("creates a designation with a generated code, and it is audited", async ({ page }) => {
    await open(page, "/designations/new");
    await expect(page.getByLabel("Code")).toBeDisabled();
    await page.getByLabel("Organization").click();
    await page.getByRole("option", { name: ORGANIZATION, exact: true }).or(page.getByRole("dialog").getByRole("button", { name: ORGANIZATION, exact: true })).first().click();
    await page.getByLabel("Name").fill(TITLE.name);
    await page.getByRole("button", { name: "Create designation" }).click();

    await expect(page).toHaveURL(/\/designations$/);
    await expect(rowOf(page, TITLE.name).getByText("Active")).toBeVisible();
    TITLE.code = await scalar("SELECT code FROM designations WHERE name = ?", [TITLE.name]);
    expect(TITLE.code).toMatch(/^DSG\d{4,}$/);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'CREATE' AND entity_type = 'designations' AND summary = ?", [
        `Designation ${TITLE.code} created`,
      ]),
    ).toBe(1);
  });

  test("the same name in the same organization is refused with a readable message", async ({ page }) => {
    await open(page, "/designations/new");
    await page.getByLabel("Organization").click();
    await page.getByRole("option", { name: ORGANIZATION, exact: true }).or(page.getByRole("dialog").getByRole("button", { name: ORGANIZATION, exact: true })).first().click();
    await page.getByLabel("Name").fill(TITLE.name);
    await page.getByRole("button", { name: "Create designation" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already exists in this organization" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/designations\/new$/);
  });

  test("a seniority level can be set, shows in the list, and can be cleared again (no level = not senior)", async ({ page }) => {
    await open(page, "/designations");
    await rowOf(page, TITLE.name).getByRole("link", { name: `Edit ${TITLE.name}` }).click();
    await page.waitForLoadState("networkidle");
    // The repo's Select is a combobox input: its text is its value.
    await expect(page.getByLabel("Seniority level")).toHaveValue("No level");
    await page.getByLabel("Seniority level").click();
    await page.getByRole("option", { name: "Assistant Manager", exact: true }).or(page.getByRole("dialog").getByRole("button", { name: "Assistant Manager", exact: true })).or(page.getByRole("button", { name: "Assistant Manager", exact: true })).first().click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/designations$/);
    expect(await scalar("SELECT sl.level_rank FROM designations g JOIN seniority_levels sl ON sl.id = g.seniority_level_id WHERE g.code = ?", [TITLE.code])).toBe(40);
    await expect(rowOf(page, TITLE.name).getByText("Assistant Manager", { exact: true })).toBeVisible();

    await rowOf(page, TITLE.name).getByRole("link", { name: `Edit ${TITLE.name}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Seniority level").click();
    await page.getByRole("option", { name: "No level", exact: true }).or(page.getByRole("dialog").getByRole("button", { name: "No level", exact: true })).or(page.getByRole("button", { name: "No level", exact: true })).first().click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/designations$/);
    expect(await scalar("SELECT seniority_level_id FROM designations WHERE code = ?", [TITLE.code])).toBeNull();
  });

  test("the code is locked on edit; renaming and deactivating work and are audited", async ({ page }) => {
    await open(page, "/designations");
    await rowOf(page, TITLE.name).getByRole("link", { name: `Edit ${TITLE.name}` }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByLabel("Code")).toBeDisabled();
    await expect(page.getByLabel("Code")).toHaveValue(TITLE.code);
    await page.getByLabel("Name").fill(RENAMED);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/designations$/);
    expect(await scalar("SELECT name FROM designations WHERE code = ?", [TITLE.code])).toBe(RENAMED);

    await rowOf(page, RENAMED).getByRole("link", { name: `Edit ${RENAMED}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/designations$/);
    expect(await scalar("SELECT is_active FROM designations WHERE code = ?", [TITLE.code])).toBe(0);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'UPDATE' AND entity_type = 'designations' AND summary = ?", [
        `Designation ${TITLE.code} deactivated`,
      ]),
    ).toBe(1);
  });
});

test.describe("designations master (Viewer)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a viewer can read the list but is not offered Add or Edit", async ({ page }) => {
    await open(page, "/designations");
    await expect(page.getByRole("heading", { name: "Designations" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Add designation/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Edit / }).first()).toHaveCount(0);
  });

  test("a viewer is refused the Add page", async ({ page }) => {
    await open(page, "/designations/new");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});
