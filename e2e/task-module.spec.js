import { ADMIN } from "./support/accounts.js";
import { expect, open, signIn, test } from "./support/test.js";

// Task module design screens (sample data). The Super Administrator holds TASK.ACCESS after `db:seed`.
test.describe("Task module (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the module picker offers Task and opens its home with the Task sidebar", async ({ page }) => {
    await page.getByRole("link", { name: "Task", exact: true }).click();
    await expect(page).toHaveURL(/\/task$/);
    await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
    // The Task sidebar groups its menus: Work and Planning.
    const sidebar = page.locator("[data-slot='sidebar']");
    for (const [group, names] of [["Work", ["My tasks", "Projects", "Portfolios", "Timesheets"]], ["Planning", ["Recurring jobs", "Meetings"]]]) {
      await sidebar.getByRole("button", { name: group, exact: true }).click();
      for (const name of names) await expect(sidebar.getByRole("link", { name, exact: true }).first()).toBeVisible();
    }
  });

  test("My tasks switches between the five views and opens the detail pane", async ({ page }) => {
    await open(page, "/task/my-tasks");
    for (const view of ["Board", "Calendar", "Timeline", "Dashboard", "List"]) {
      await page.getByRole("tab", { name: view, exact: true }).click();
      await expect(page.getByRole("tab", { name: view, exact: true })).toHaveAttribute("data-state", "active");
    }
    await page.getByRole("button", { name: /EHR login failure/ }).first().click();
    await expect(page.getByRole("dialog")).toContainText("EHR login failure");
  });

  test("a project page opens from the projects list", async ({ page }) => {
    await open(page, "/task/projects");
    await page.getByRole("link", { name: /NABH accreditation 2027/ }).click();
    await expect(page).toHaveURL(/\/task\/projects\/nabh-2027$/);
    await expect(page.getByRole("heading", { name: "NABH accreditation 2027" })).toBeVisible();
  });

  test("the add-task form shows its validation messages and blocks the save", async ({ page }) => {
    await open(page, "/task/tasks/new");
    await page.getByRole("button", { name: "Create task" }).click();
    await expect(page.getByText("Task name is required")).toBeVisible();
    await expect(page.getByText("Choose a project")).toBeVisible();
    await expect(page).toHaveURL(/\/task\/tasks\/new$/);
  });

  test("recurring jobs, portfolios, timesheets and meetings pages load", async ({ page }) => {
    for (const [path, heading] of [
      ["/task/schedules", "Recurring jobs"],
      ["/task/portfolios", "Portfolios"],
      ["/task/timesheets", "Timesheets"],
      ["/task/meetings", "Meetings & weekly planning"],
    ]) {
      await open(page, path);
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    }
  });
});

// Module picker layout.
test.describe("Module picker (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("shows every module with its label, Settings and Doc included", async ({ page }) => {
    const nav = page.getByRole("navigation", { name: "Modules" });
    for (const name of ["CRM", "HRM", "BIS", "Task", "Doc", "Settings"]) {
      await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    }
    await expect(nav.getByText("Settings & Master")).toHaveCount(0);
  });
});
