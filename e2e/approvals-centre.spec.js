import { ADMIN } from "./support/accounts.js";
import { expect, open, signIn, test } from "./support/test.js";

// The approvals centre is the same in every module: tiles, tabs with counts, My requests, and an Approvals entry in the module's own sidebar.
// It shows the signed-in user's own approvals, so any signed-in person opens it. Employees are named by Emp No only (never the Emp ID).
const MODULE_PATHS = [
  { name: "CRM", path: "/campus/approvals" },
  { name: "HRM", path: "/hr/approvals" },
  { name: "BIS", path: "/bis/approvals" },
  { name: "Task", path: "/task/approvals" },
  { name: "Doc", path: "/doc/approvals" },
  { name: "Settings", path: "/settings/approvals" },
];
const TABS = ["Waiting for me", "Overdue", "Returned to me", "Waiting for others", "Decided by me"];

test.describe("Approvals centre (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN, { unlockDocs: true });
    await expect(page).toHaveURL(/\/modules$/);
  });

  for (const { name, path } of MODULE_PATHS) {
    test(`${name}: the centre opens inside the module with its tiles and tabs`, async ({ page }) => {
      await open(page, path);
      await expect(page.getByRole("heading", { name: "Approvals", exact: true })).toBeVisible();
      for (const tab of TABS) await expect(page.getByRole("navigation", { name: "Approval lists" }).getByRole("link", { name: new RegExp(`^${tab}`) })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Approvals" }).getByRole("link", { name: "My requests" })).toBeVisible();
      // The module's own sidebar stays, with Approvals lit.
      await expect(page.locator("[data-slot='sidebar']").getByRole("link", { name: "All modules" })).toBeVisible();
      await expect(page.locator("[data-sidebar=menu-button][data-active=true]", { hasText: "Approvals" })).toBeVisible();
    });
  }

  test("every module's sidebar has an Approvals entry that goes to its own centre", async ({ page }) => {
    for (const { path } of MODULE_PATHS) {
      const home = path.replace("/approvals", "");
      await open(page, home);
      await page.locator("[data-sidebar=menu-button]", { hasText: "Approvals" }).first().click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
    }
  });

  test("the topbar approvals icon inside a module goes to that module's centre", async ({ page }) => {
    await open(page, "/hr");
    await page.locator("header").getByRole("link", { name: /Approvals/ }).click();
    await expect(page).toHaveURL(/\/hr\/approvals$/);
  });

  test("a tab keeps the module and shows its own empty state or rows", async ({ page }) => {
    await open(page, "/doc/approvals");
    await page.getByRole("navigation", { name: "Approval lists" }).getByRole("link", { name: /^Overdue/ }).click();
    await expect(page).toHaveURL(/\/doc\/approvals\?tab=overdue$/);
    await expect(page.getByText(/Nothing is overdue|Probation confirmation|Contract renewal|Employee profile/).first()).toBeVisible();
  });

  test("an unknown tab falls back to the waiting list", async ({ page }) => {
    await open(page, "/hr/approvals?tab=nonsense");
    await expect(page.getByRole("navigation", { name: "Approval lists" }).getByRole("link", { name: /^Waiting for me/ })).toHaveAttribute("aria-current", "page");
  });

  test("My requests opens inside the module", async ({ page }) => {
    await open(page, "/hr/approvals");
    await page.getByRole("navigation", { name: "Approvals" }).getByRole("link", { name: "My requests" }).click();
    await expect(page).toHaveURL(/\/hr\/approvals\/my-requests$/);
    await expect(page.getByRole("heading", { name: "My requests" })).toBeVisible();
  });

  test("a request that does not exist is a not-found page in a module too", async ({ page }) => {
    await page.goto("/settings/approvals/999999999");
    await expect(page.getByRole("heading", { name: /This record doesn.t exist/ })).toBeVisible();
  });

  test("the hub /approvals still works and nothing on the centre says Emp ID", async ({ page }) => {
    await open(page, "/approvals");
    await expect(page.getByRole("heading", { name: "Approvals", exact: true })).toBeVisible();
    await expect(page.getByText(/Emp ID/)).toHaveCount(0);
  });
});

test.describe("Approvals centre (signed out)", () => {
  test("a module path sends a signed-out visitor to the login page", async ({ page }) => {
    await page.goto("/hr/approvals");
    await expect(page).toHaveURL(/\/login/);
  });
});
