import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const STAMP = Date.now().toString(36).toUpperCase();
const ITEM = { name: `E2E Room ${STAMP}` };
const RENAMED = `E2E Room Renamed ${STAMP}`;

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });

test.describe.serial("rooms master (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Rooms menu is a tile on the Settings page and the page loads", async ({ page }) => {
    await open(page, "/settings"); // the Settings sidebar is three buttons; the menus are tiles on the Settings page
    await expect(page.getByRole("main").getByRole("link", { name: "Rooms" }).first()).toBeVisible();
    await open(page, "/rooms");
    await expect(page.getByRole("heading", { name: "Rooms" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^All/ })).toBeVisible();
  });

  test("validation messages come from the shadcn Field and block the save", async ({ page }) => {
    await open(page, "/rooms/new");
    await page.getByRole("button", { name: "Create room" }).click();
    await expect(page.getByText("Enter a room name.")).toBeVisible();
    await expect(page.getByText("Choose a floor.")).toBeVisible();
    await expect(page).toHaveURL(/\/rooms\/new$/);
  });

  test("creates a room with a generated code, and it is audited", async ({ page }) => {
    await open(page, "/rooms/new");
    await expect(page.getByLabel("Code")).toBeDisabled();
    await page.getByLabel("Floor").click();
    await page.getByRole("option", { name: "Main Hospital Block · Ground Floor", exact: true }).click();
    await page.getByLabel("Name").fill(ITEM.name);
    await page.getByRole("button", { name: "Create room" }).click();

    await expect(page).toHaveURL(/\/rooms$/);
    await expect(rowOf(page, ITEM.name).getByText("Active")).toBeVisible();
    ITEM.code = await scalar("SELECT code FROM rooms WHERE name = ?", [ITEM.name]);
    expect(ITEM.code).toMatch(/^RM\d{4,}$/);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'CREATE' AND entity_type = 'rooms' AND summary = ?", [
        `Room ${ITEM.code} created`,
      ]),
    ).toBe(1);
  });

  test("the same name in the same place is refused with a readable message", async ({ page }) => {
    await open(page, "/rooms/new");
    await page.getByLabel("Floor").click();
    await page.getByRole("option", { name: "Main Hospital Block · Ground Floor", exact: true }).click();
    await page.getByLabel("Name").fill(ITEM.name);
    await page.getByRole("button", { name: "Create room" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already exists" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/rooms\/new$/);
  });

  test("the code is locked on edit; renaming and deactivating work and are audited", async ({ page }) => {
    await open(page, "/rooms");
    await rowOf(page, ITEM.name).getByRole("link", { name: `Edit ${ITEM.name}` }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByLabel("Code")).toBeDisabled();
    await expect(page.getByLabel("Code")).toHaveValue(ITEM.code);
    await page.getByLabel("Name").fill(RENAMED);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/rooms$/);
    expect(await scalar("SELECT name FROM rooms WHERE code = ?", [ITEM.code])).toBe(RENAMED);

    await rowOf(page, RENAMED).getByRole("link", { name: `Edit ${RENAMED}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/rooms$/);
    expect(await scalar("SELECT is_active FROM rooms WHERE code = ?", [ITEM.code])).toBe(0);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'UPDATE' AND entity_type = 'rooms' AND summary = ?", [
        `Room ${ITEM.code} deactivated`,
      ]),
    ).toBe(1);
  });
});

test.describe("rooms master (Viewer)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a viewer can read the list but is not offered Add or Edit", async ({ page }) => {
    await open(page, "/rooms");
    await expect(page.getByRole("heading", { name: "Rooms" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Add room/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Edit / }).first()).toHaveCount(0);
  });

  test("a viewer is refused the Add page", async ({ page }) => {
    await open(page, "/rooms/new");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});
