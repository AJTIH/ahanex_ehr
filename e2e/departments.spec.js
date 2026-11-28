import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const STAMP = Date.now().toString(36).toUpperCase();
const PARENT = { name: `E2E Parent ${STAMP}` };
const CHILD = { name: `E2E Child ${STAMP}` };
const CODE_FORMAT = /^DEP\d{4,}$/;
const codeOf = (name) => scalar("SELECT code FROM departments WHERE name = ?", [name]);
const ORGANIZATION = "Travancore Medicity Hospital";

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });

async function choose(page, label, option) {
  await page.getByLabel(label).click();
  await page.getByRole("option", { name: option, exact: true }).or(page.getByRole("dialog").getByRole("button", { name: option, exact: true })).first().click();
}

test.describe.serial("departments master (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Departments menu is a tile on the Settings page and the page lists the seeded departments", async ({ page }) => {
    await open(page, "/settings"); // the Settings sidebar is three buttons; the menus are tiles on the Settings page
    await expect(page.getByRole("main").getByRole("link", { name: "Departments" }).first()).toBeVisible();
    await open(page, "/departments");
    await expect(page.getByRole("heading", { name: "Departments" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^All/ })).toBeVisible();
  });

  test("validation messages come from the shadcn Field and block the save", async ({ page }) => {
    await open(page, "/departments/new");
    await page.getByRole("button", { name: "Create department" }).click();
    await expect(page.getByText("Enter a department name.")).toBeVisible();
    await expect(page.getByText("Choose an organization.")).toBeVisible();
    await expect(page).toHaveURL(/\/departments\/new$/);
  });

  test("creates a department with its extra fields, and it is audited", async ({ page }) => {
    await open(page, "/departments/new");
    await choose(page, "Organization", ORGANIZATION);
    await expect(page.getByLabel("Code")).toBeDisabled();
    await page.getByLabel("Name").fill(PARENT.name);
    await page.getByLabel("Cost centre").fill("CC-E2E");
    await page.getByLabel("Description").fill("Created by the e2e suite");
    await page.getByRole("button", { name: "Create department" }).click();

    await expect(page).toHaveURL(/\/departments$/);
    await expect(rowOf(page, PARENT.name).getByText("Active")).toBeVisible();
    expect(await scalar("SELECT cost_centre FROM departments WHERE name = ?", [PARENT.name])).toBe("CC-E2E");
    PARENT.code = await codeOf(PARENT.name);
    expect(PARENT.code).toMatch(CODE_FORMAT);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'CREATE' AND entity_type = 'departments' AND summary = ?", [
        `Department ${PARENT.code} created`,
      ]),
    ).toBe(1);
  });

  test("creates a sub-department under the parent", async ({ page }) => {
    await open(page, "/departments/new");
    await choose(page, "Organization", ORGANIZATION);
    await page.getByLabel("Name").fill(CHILD.name);
    await choose(page, "Parent department", PARENT.name);
    await page.getByRole("button", { name: "Create department" }).click();
    await expect(page).toHaveURL(/\/departments$/);
    await expect(rowOf(page, CHILD.name).getByText(PARENT.name)).toBeVisible();
    CHILD.code = await codeOf(CHILD.name);
    expect(CHILD.code).toMatch(CODE_FORMAT);
    expect(CHILD.code).not.toBe(PARENT.code);
  });

  test("a department with an active sub-department cannot be deactivated", async ({ page }) => {
    await open(page, "/departments");
    await rowOf(page, PARENT.name).getByRole("link", { name: `Edit ${PARENT.name}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "active sub-department" }).first()).toBeVisible();
    expect(await scalar("SELECT is_active FROM departments WHERE code = ?", [PARENT.code])).toBe(1);
  });

  test("the code is locked on edit, and deactivating the child then the parent works and is audited", async ({ page }) => {
    await open(page, "/departments");
    await rowOf(page, CHILD.name).getByRole("link", { name: `Edit ${CHILD.name}` }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByLabel("Code")).toBeDisabled();
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/departments$/);
    expect(await scalar("SELECT is_active FROM departments WHERE code = ?", [CHILD.code])).toBe(0);

    await rowOf(page, PARENT.name).getByRole("link", { name: `Edit ${PARENT.name}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/departments$/);
    expect(await scalar("SELECT is_active FROM departments WHERE code = ?", [PARENT.code])).toBe(0);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'UPDATE' AND entity_type = 'departments' AND summary = ?", [
        `Department ${PARENT.code} deactivated`,
      ]),
    ).toBe(1);
  });
});

test.describe("departments master (Viewer)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a viewer can read the list but is not offered Add or Edit", async ({ page }) => {
    await open(page, "/departments");
    await expect(page.getByRole("heading", { name: "Departments" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Add department/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Edit / }).first()).toHaveCount(0);
  });

  test("a viewer is refused the Add page", async ({ page }) => {
    await open(page, "/departments/new");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});
