import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, signIn, test } from "./support/test.js";

const sidebar = (page) => page.locator("[data-slot='sidebar']");

test.describe("menu Access rights (Settings)", () => {
  // The Settings sidebar is only the three section buttons; every menu is a tile on a Settings page (Common, HRM or BIS settings).
  test("the Super Administrator sees every menu on the Settings pages", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings");
    for (const name of ["Users", "Roles", "File storage"]) {
      await expect(page.getByRole("main").getByRole("link", { name }).first()).toBeVisible();
    }
    await open(page, "/settings/bis");
    await expect(page.getByRole("main").getByRole("link", { name: "BIS data fetch" }).first()).toBeVisible();
  });

  test("a viewer opens Users and Roles (it can read them) but is not offered File storage or BIS data fetch", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings");
    const main = page.getByRole("main");
    await expect(main.getByRole("link", { name: "Users" }).first()).toBeVisible();
    await expect(main.getByRole("link", { name: "Roles" }).first()).toBeVisible();
    await expect(main.getByRole("link", { name: "File storage" })).toHaveCount(0);
    await open(page, "/settings/bis");
    await expect(page.getByRole("main").getByRole("link", { name: "BIS data fetch" })).toHaveCount(0);
  });

  test("View without Access: the menu is hidden everywhere and its page answers 403", async ({ page }) => {
    await signIn(page, NOMENU);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings");
    await expect(sidebar(page).getByRole("link", { name: "Users" })).toHaveCount(0);
    await expect(sidebar(page).getByRole("link", { name: "Roles" })).toHaveCount(0);
    // not on the Settings page itself either (its tiles live in <main>, not the sidebar)
    await expect(page.getByRole("main").getByRole("link", { name: "Users" })).toHaveCount(0);

    await open(page, "/users");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    await open(page, "/roles");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });

  test("the menu search does not offer a menu the user has no Access right for", async ({ page }) => {
    await signIn(page, NOMENU);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings");
    await page.getByPlaceholder("Search menu...").fill("Users");
    await expect(page.getByText("No matching menu found.")).toBeHidden();
    await expect(page.getByRole("option", { name: /^Users/ })).toHaveCount(0);
  });

  test("the role editor shows an Access box for Users, Roles, File storage and BIS data fetch", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/roles/new");
    for (const menu of ["Users", "Roles", "File storage", "BIS data fetch"]) {
      await expect(page.getByRole("checkbox", { name: new RegExp(`^${menu} Access`) })).toBeVisible();
    }
  });
});
