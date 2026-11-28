import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const CODE = `E2E_WARD_${Date.now().toString(36).toUpperCase()}`;
const NAME = "E2E Ward Supervisor";

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByRole("cell", { name, exact: true }) });
// The list shows 10 roles a page and the test database holds more than that by now: search for the role, then find its row.
const findRole = async (page, name) => {
  await page.getByPlaceholder("Search roles...").fill(name);
  return rowOf(page, name);
};

test.describe.serial("roles master (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("validation messages come from the shadcn Field and block the save", async ({ page }) => {
    await open(page, "/roles/new");
    await page.getByRole("button", { name: "Create role" }).click();
    await expect(page.getByText("Enter a role name.")).toBeVisible();
    await expect(page).toHaveURL(/\/roles\/new$/);
  });

  test("creates a role with a permission, and it is audited", async ({ page }) => {
    await open(page, "/roles/new");
    await page.getByLabel("Code").fill(CODE);
    await page.getByRole("textbox", { name: /^Name/ }).fill(NAME);
    await page.getByRole("checkbox", { name: /^Users View/ }).click();
    await page.getByRole("button", { name: "Create role" }).click();

    await expect(page).toHaveURL(/\/roles$/);
    const row = await findRole(page, NAME);
    await expect(row.getByText("Active")).toBeVisible();
    expect(await scalar("SELECT is_active FROM roles WHERE code = ?", [CODE])).toBe(1);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'CREATE' AND entity_type = 'roles' AND summary LIKE ?", [
        `Role ${CODE}%`,
      ]),
    ).toBe(1);
  });

  test("a duplicate code is refused with a readable message", async ({ page }) => {
    await open(page, "/roles/new");
    await page.getByLabel("Code").fill(CODE);
    await page.getByRole("textbox", { name: /^Name/ }).fill("Duplicate");
    await page.getByRole("button", { name: "Create role" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "A role with this code already exists." }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/roles\/new$/);
  });

  test("deactivates the role with the Active checkbox, then reactivates it", async ({ page }) => {
    await open(page, "/roles");
    await (await findRole(page, NAME)).getByRole("link", { name: `Edit ${NAME}` }).click();
    await expect(page).toHaveURL(/\/roles\/\d+\/edit$/);
    await page.waitForLoadState("networkidle");

    const active = page.getByRole("checkbox", { name: "Active", exact: true });
    await expect(active).toBeChecked();
    await active.click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/roles$/);
    await expect(await findRole(page, NAME)).toContainText("Inactive");
    expect(await scalar("SELECT is_active FROM roles WHERE code = ?", [CODE])).toBe(0);

    await (await findRole(page, NAME)).getByRole("link", { name: `Edit ${NAME}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/roles$/);
    expect(await scalar("SELECT is_active FROM roles WHERE code = ?", [CODE])).toBe(1);
  });

  test("the permission editor is a module and menu tree with Access, View, Add, Edit, Run columns", async ({ page }) => {
    await open(page, "/roles/new");
    const settings = page.getByRole("button", { name: /^Settings/ });
    await expect(settings).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText("Module / menu")).toBeVisible();
    for (const column of ["Access", "View", "Add", "Edit", "Run"]) {
      await expect(page.getByText(column, { exact: true }).first()).toBeVisible();
    }
    await expect(page.getByRole("checkbox", { name: /^Users View/ })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /^Roles View/ })).toBeVisible();

    await settings.click();
    await expect(settings).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("checkbox", { name: /^Users View/ })).toHaveCount(0);
  });

  test("ticking Users Add and Edit saves USER.ADD and USER.EDIT, not the old Manage codes", async ({ page }) => {
    const code = `E2E_SPLIT_${Date.now().toString(36).toUpperCase()}`;
    await open(page, "/roles/new");
    await page.getByLabel("Code").fill(code);
    await page.getByRole("textbox", { name: /^Name/ }).fill("E2E Split");
    await page.getByRole("checkbox", { name: /^Users Add/ }).click();
    await page.getByRole("checkbox", { name: /^Users Edit/ }).click();
    await page.getByRole("button", { name: "Create role" }).click();
    await expect(page).toHaveURL(/\/roles$/);

    const saved = await scalar(
      "SELECT GROUP_CONCAT(p.code ORDER BY p.code) FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.code = ?",
      [code],
    );
    expect(saved).toBe("USER.ADD,USER.EDIT");
  });

  test("the Roles list has All, Active and Inactive tabs that filter the rows", async ({ page }) => {
    await open(page, "/roles");
    await expect(page.getByRole("tab", { name: /^All/ })).toBeVisible();
    await page.getByRole("tab", { name: /^Inactive/ }).click();
    await expect(page.getByRole("cell", { name: "Super Administrator", exact: true })).toHaveCount(0);
    await page.getByRole("tab", { name: /^Active/ }).click();
    await expect(page.getByRole("cell", { name: "Super Administrator", exact: true })).toBeVisible();
  });

  test("the Add role page uses the Add-user layout with a back arrow", async ({ page }) => {
    await open(page, "/roles/new");
    await expect(page.getByRole("heading", { name: "Add role" })).toBeVisible();
    await page.getByRole("link", { name: "Back to roles" }).click();
    await expect(page).toHaveURL(/\/roles$/);
  });

  test("the Super Administrator role cannot be deactivated", async ({ page }) => {
    await open(page, "/roles");
    await rowOf(page, "Super Administrator").getByRole("link", { name: "Edit Super Administrator" }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("checkbox", { name: "Active", exact: true })).toBeDisabled();
  });
});

test.describe("roles master (Viewer)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("can list roles but has no Add button", async ({ page }) => {
    await open(page, "/roles");
    await expect(page.getByRole("heading", { name: "Roles", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /Add role/ })).toHaveCount(0);
  });

  test("opening the create page directly is refused by the server", async ({ page }) => {
    await open(page, "/roles/new");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });

  test("the permission boxes are all disabled for a viewer", async ({ page }) => {
    await open(page, "/roles");
    await rowOf(page, "Viewer").getByRole("link", { name: "View Viewer" }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "View role" })).toBeVisible();
    const boxes = page.getByRole("checkbox");
    expect(await boxes.count()).toBeGreaterThan(0);
    for (const box of await boxes.all()) await expect(box).toBeDisabled();
  });

  test("a role opens read-only, with no Save button", async ({ page }) => {
    await open(page, "/roles");
    await rowOf(page, "Viewer").getByRole("link", { name: "View Viewer" }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "View role" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  });
});
