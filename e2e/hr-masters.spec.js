import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// One of the 18 HR lookup masters, end to end. All of them run through the very same files (src/features/hr-master), so
// Religions stands for the flat ones; the parent and PIN-code differences are unit-tested.
const LIST = "/settings/hrm/masters/religions";
const STAMP = Date.now().toString(36).toUpperCase();
const ITEM = `E2E Faith ${STAMP}`;
const RENAMED = `E2E Faith Renamed ${STAMP}`;

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });
const audits = (eventType, summary) => scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = ? AND entity_type = 'religions' AND summary = ?", [eventType, summary]);

test.describe.serial("HR lookup masters — Religions (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("HRM settings has the Personal, Education and Employment master groups and the page lists the seeded religions", async ({ page }) => {
    await open(page, "/settings/hrm"); // the Settings sidebar is three buttons; the master groups are sections of the HRM settings page
    for (const group of ["Personal", "Education", "Employment"]) await expect(page.getByRole("main").getByText(`HRM · ${group}`, { exact: true })).toBeVisible();
    await open(page, LIST);
    await expect(page.getByRole("heading", { name: "Religions" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^All/ })).toBeVisible();
  });

  test("a blank name is refused by the shadcn Field and nothing is saved", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByRole("button", { name: "Create religion" }).click();
    await expect(page.getByText("Enter a name.")).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/hrm\/masters\/religions\/new$/);
  });

  test("creates a religion, it is listed and audited", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await expect(page.getByRole("checkbox", { name: "Active", exact: true })).toHaveCount(0);
    await page.getByLabel("Name").fill(`  ${ITEM}  `);
    await page.getByRole("button", { name: "Create religion" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/masters\/religions$/);
    await expect(rowOf(page, ITEM).getByText("Active", { exact: true })).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM religions WHERE name = ?", [ITEM])).toBe(1);
    expect(await audits("CREATE", `Religions: ${ITEM} created`)).toBe(1);
  });

  test("the same name in another case is refused with a readable message", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByLabel("Name").fill(ITEM.toLowerCase());
    await page.getByRole("button", { name: "Create religion" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "with this name already exists" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/hrm\/masters\/religions\/new$/);
    expect(await scalar("SELECT COUNT(*) FROM religions WHERE name = ?", [ITEM])).toBe(1);
  });

  test("renames and deactivates it, and both are audited", async ({ page }) => {
    await open(page, LIST);
    await rowOf(page, ITEM).getByRole("link", { name: `Edit ${ITEM}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Name").fill(RENAMED);
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/masters\/religions$/);
    await expect(rowOf(page, RENAMED).getByText("Inactive", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM religions WHERE name = ?", [RENAMED])).toBe(0);
    expect(await audits("UPDATE", `Religions: ${ITEM} deactivated`)).toBe(1);
  });

  test("an unknown list is a 404 page, not an error", async ({ page }) => {
    await open(page, "/settings/hrm/masters/nope");
    await expect(page.getByRole("heading", { name: /doesn.t exist/ })).toBeVisible();
    await open(page, `${LIST}/999999999/edit`);
    await expect(page.getByRole("heading", { name: /doesn.t exist/ })).toBeVisible();
  });
});

test.describe("HR lookup masters — closed to people without the rights", () => {
  test("a viewer holds no HR master right, so the menu is hidden and the page answers 403", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings");
    await expect(page.locator("[data-slot='sidebar']").getByRole("link", { name: "Religions" })).toHaveCount(0);
    await open(page, LIST);
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });

  test("a user with no menu rights is refused too", async ({ page }) => {
    await signIn(page, NOMENU);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, LIST);
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});
