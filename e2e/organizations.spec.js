import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });
const ORGANIZATION = "Travancore Allied Health School"; // an organization with no departments or designations in the seed
const STAMP = Date.now().toString(36).toUpperCase();

test.describe.serial("organizations and campus (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Organizations and Campus menus are tiles on the Settings page and there is no Add", async ({ page }) => {
    await open(page, "/settings"); // the Settings sidebar is three buttons; the menus are tiles on the Settings page
    await expect(page.getByRole("main").getByRole("link", { name: "Organizations" }).first()).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Campus" }).first()).toBeVisible();
    await open(page, "/organizations");
    await expect(page.getByRole("heading", { name: "Organizations" })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Add / })).toHaveCount(0);
    await expect(rowOf(page, ORGANIZATION)).toBeVisible();
  });

  test("the code is locked, renaming works and is audited, and it is restored", async ({ page }) => {
    await open(page, "/organizations");
    await rowOf(page, ORGANIZATION).getByRole("link", { name: `Edit ${ORGANIZATION}` }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByLabel("Code")).toBeDisabled();
    const code = await page.getByLabel("Code").inputValue();
    await page.getByLabel("Name").fill(`${ORGANIZATION} ${STAMP}`);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/organizations$/);
    expect(await scalar("SELECT name FROM organizations WHERE code = ?", [code])).toBe(`${ORGANIZATION} ${STAMP}`);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'organizations' AND summary = ?", [`Organization ${code} updated`])).toBeGreaterThanOrEqual(1);

    await rowOf(page, `${ORGANIZATION} ${STAMP}`).getByRole("link", { name: /^Edit / }).click();
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Name").fill(ORGANIZATION);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/organizations$/);
    expect(await scalar("SELECT name FROM organizations WHERE code = ?", [code])).toBe(ORGANIZATION);
  });

  test("an organization that still has active departments cannot be deactivated", async ({ page }) => {
    await open(page, "/organizations");
    await rowOf(page, "Travancore Medicity Hospital").getByRole("link", { name: /^Edit / }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Deactivate its" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/organizations\/\d+\/edit$/);
  });

  test("the campus page shows the code locked and rejects a bad time zone", async ({ page }) => {
    await open(page, "/campus-details");
    await expect(page.getByRole("heading", { name: "Campus" })).toBeVisible();
    await expect(page.getByLabel("Code")).toBeDisabled();
    await page.getByLabel("Time zone").fill("Mars/Olympus");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Choose a valid time zone.")).toBeVisible();
  });
});

test.describe("organizations and campus (Viewer)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a viewer can read both but cannot save", async ({ page }) => {
    await open(page, "/organizations");
    await expect(page.getByRole("heading", { name: "Organizations" })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Edit / }).first()).toHaveCount(0);
    await open(page, "/campus-details");
    await expect(page.getByRole("heading", { name: "Campus" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  });
});
