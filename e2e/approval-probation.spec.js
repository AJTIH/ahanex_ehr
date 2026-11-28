import { ADMIN } from "./support/accounts.js";
import { expect, open, signIn, test } from "./support/test.js";

// The owner's example end to end needs a probation employee, a head in another department and two accounts that are set up per site, so
// this spec checks the parts that do not: the inbox opens for any signed-in person and starts empty-safe, an unknown request is a 404, and
// the Settings pages for heads and incharges and for workflows are reachable from the menu.
test.describe("Approvals (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the topbar shortcut opens the approvals inbox", async ({ page }) => {
    await page.getByRole("link", { name: /^Approvals/ }).click();
    await expect(page).toHaveURL(/\/approvals$/);
    await expect(page.getByRole("heading", { name: "Approvals" })).toBeVisible();
  });

  test("a request that does not exist is a not-found page", async ({ page }) => {
    // A loading.js boundary streams the page, so the status is already 200 when notFound() fires: check the page, not the status.
    await page.goto("/approvals/999999999");
    await expect(page.getByRole("heading", { name: /This page doesn.t exist/ })).toBeVisible();
  });

  test("the Settings menu lists Heads and incharges and Approval workflows", async ({ page }) => {
    await open(page, "/settings");
    await expect(page.getByRole("link", { name: /Heads and incharges/ }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /Approval workflows/ }).first()).toBeVisible();
  });

  test("the heads and incharges page lists departments with a Manage link", async ({ page }) => {
    await open(page, "/department-approvers");
    await expect(page.getByRole("heading", { name: "Heads and incharges" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Manage heads and incharges of/ }).first()).toBeVisible();
  });
});
