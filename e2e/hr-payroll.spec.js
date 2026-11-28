import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Payroll generation (HRM -> Payroll): the screen opens for the Super Administrator with the organization, department and month pickers, asks for a
// department before it shows any run, offers only months that have ended, shows the pre-check of a department's Open month, and is closed (403) to a user
// without HR.PAYROLL.ACCESS. Starting a run needs the payroll worker, so the run itself is covered by the integration tests (payroll-run-job), not here;
// the start and cancel of one department from the screen are in e2e/payroll-by-department.spec.js.

const forbidden = (page) => page.getByRole("heading", { name: /have access/ });
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const currentMonthLabel = () => {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date()).split("-");
  return `${MONTH_NAMES[Number(month) - 1]} ${year}`;
};
// "March 2026" for the month `n` months before the current one (the screen offers last month first, so 2 is the second choice).
const monthLabelAgo = (n) => {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date()).split("-").map(Number);
  const then = new Date(Date.UTC(year, month - 1 - n, 1));
  return `${MONTH_NAMES[then.getUTCMonth()]} ${then.getUTCFullYear()}`;
};
// The same month as it goes in the address ("2026-03").
const monthValueAgo = (n) => {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date()).split("-").map(Number);
  const then = new Date(Date.UTC(year, month - 1 - n, 1));
  return `${then.getUTCFullYear()}-${String(then.getUTCMonth() + 1).padStart(2, "0")}`;
};
// The first active department of the Hospital in the test database (the seed has a few), to open the screen on.
const aDepartmentId = () => scalar("SELECT d.id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.code = 'TMH' AND d.is_active = 1 ORDER BY d.id LIMIT 1");
// Opens a drop-down and picks an item by typing the start of its name and pressing Enter (works for a plain drop-down and for a searchable field).
async function pick(page, label, itemName) {
  const box = page.getByRole("combobox", { name: label });
  await expect(box).toBeEnabled();
  await box.click();
  await page.keyboard.type(itemName);
  await page.keyboard.press("Enter");
}

test.describe("Payroll generation: Super Administrator", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the screen opens with the organization, department and month pickers and asks for a department", async ({ page }) => {
    await open(page, "/hr/payroll");
    await expect(forbidden(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Payroll generation" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Organization" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Department" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Month" })).toBeVisible();
    // No department chosen: nothing about a run is shown.
    await expect(page.getByText("Choose a department", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Past runs", exact: false })).toHaveCount(0);
    // (The department list below the request has a Start run button on each clean row; the run's own controls are what is absent.)
    await expect(page.getByRole("button", { name: "Cancel run" })).toHaveCount(0);
    await expect(page.getByText(/^Pre-check for /)).toHaveCount(0);
  });

  test("a department shows its past runs and, while its month is Open, the pre-check", async ({ page }) => {
    const departmentId = await aDepartmentId();
    await open(page, `/hr/payroll?departmentId=${departmentId}`);
    await expect(forbidden(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Past runs", exact: false })).toBeVisible();
    // A fresh test database has no run of this department: its month is Open and the pre-check panel shows with its Start run button.
    const runs = Number(await scalar("SELECT COUNT(*) FROM payroll_periods WHERE department_id = ?", [departmentId]));
    if (runs === 0) {
      await expect(page.getByText(/^Pre-check for /)).toBeVisible();
      await expect(page.getByRole("button", { name: "Start run" })).toBeVisible();
    }
  });

  // With 24 months the Month field is a searchable field (src/components/ui/select.jsx: 6 or more options), whose list items are buttons in a popover, not
  // `option` roles: the list is read inside the open popover, and the search box answers "No matches" for a month that is not offered.
  test("the month list offers only months that have ended", async ({ page }) => {
    await open(page, "/hr/payroll");
    const box = page.getByRole("combobox", { name: "Month" });
    await expect(box).toBeEnabled();
    await box.click();
    const list = page.locator("[data-slot='popover-content']");
    await expect(list.getByRole("button").first()).toBeVisible();
    await expect(list.getByRole("button")).toHaveCount(24);
    await expect(list.getByRole("button", { name: monthLabelAgo(1), exact: true })).toBeVisible(); // last month is offered
    // The current month is not: searching for it finds nothing.
    await page.keyboard.type(currentMonthLabel());
    await expect(list.getByText("No matches", { exact: true })).toBeVisible();
    await expect(list.getByRole("button")).toHaveCount(0);
  });

  test("choosing a month puts it in the address, and keeps the department", async ({ page }) => {
    const departmentId = await aDepartmentId();
    await open(page, `/hr/payroll?departmentId=${departmentId}`);
    // Open the field, type the month's name and press Enter (the searchable field picks the first match).
    await pick(page, "Month", monthLabelAgo(2));
    await expect(page).toHaveURL(new RegExp(String.raw`/hr/payroll\?organizationId=\d+&departmentId=${departmentId}&month=${monthValueAgo(2)}$`));
    await expect(page.getByRole("combobox", { name: "Month" })).toHaveValue(monthLabelAgo(2));
  });

  test("the Payroll menu is in the HRM sidebar", async ({ page }) => {
    await open(page, "/hr");
    // The sidebar groups are collapsed until one holds the open page, so open the Payroll group first.
    const sidebar = page.locator("[data-slot='sidebar']");
    await sidebar.getByRole("button", { name: "Payroll", exact: true }).click();
    await expect(sidebar.getByRole("link", { name: "Payroll generation" })).toBeVisible();
  });
});

test.describe("Payroll generation: closed to people without the right", () => {
  test("a viewer gets 403", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/payroll");
    await expect(forbidden(page)).toBeVisible();
  });

  test("a signed-out visitor is sent to the login page", async ({ page }) => {
    await page.goto("/hr/payroll");
    await expect(page).toHaveURL(/\/login/);
  });
});
