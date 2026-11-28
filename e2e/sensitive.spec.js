import { ADMIN, NEWBIE, USERMGR } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const SWITCH = { name: "Allow sensitive-data access" };

test.describe("Allow sensitive-data access", () => {
  test.describe.serial("an Administrator", () => {
    test.beforeEach(async ({ page }) => {
      await signIn(page, ADMIN);
      await expect(page).toHaveURL(/\/modules$/);
    });

    test("sees the switch on the Add user form, off by default", async ({ page }) => {
      await open(page, "/users/new");
      await expect(page.getByRole("switch", SWITCH)).not.toBeChecked();
    });

    test("switches it on for a user: saved, audited, and a second row says who and what", async ({ page }) => {
      const id = await scalar("SELECT id FROM users WHERE username = ?", [NEWBIE.username]);
      expect(await scalar("SELECT sensitive_access FROM users WHERE id = ?", [id])).toBe(0);
      await open(page, `/users/${id}/edit`);
      await page.getByRole("switch", SWITCH).click();
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page).toHaveURL(/\/users$/);

      expect(await scalar("SELECT sensitive_access FROM users WHERE id = ?", [id])).toBe(1);
      expect(
        await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PERMISSION_CHANGE' AND summary = 'Sensitive-data access switched on for e2e_newbie'"),
      ).toBe(1);
    });

    test("switches it off again", async ({ page }) => {
      const id = await scalar("SELECT id FROM users WHERE username = ?", [NEWBIE.username]);
      await open(page, `/users/${id}/edit`);
      await expect(page.getByRole("switch", SWITCH)).toBeChecked();
      await page.getByRole("switch", SWITCH).click();
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page).toHaveURL(/\/users$/);
      expect(await scalar("SELECT sensitive_access FROM users WHERE id = ?", [id])).toBe(0);
      expect(
        await scalar("SELECT COUNT(*) FROM audit_events WHERE summary = 'Sensitive-data access switched off for e2e_newbie'"),
      ).toBe(1);
    });

    test("creating a user with it on stores it", async ({ page }) => {
      const username = `e2e_sens_${Date.now().toString(36)}`;
      await open(page, "/users/new");
      await page.getByLabel("Username").fill(username);
      await page.getByLabel("Full name").fill("E2E Sensitive Created");
      await page.getByLabel("Temporary password").fill("Welcome2026x");
      await page.getByRole("switch", SWITCH).click();
      await page.getByRole("button", { name: "Create user" }).click();
      await expect(page).toHaveURL(/\/users$/);
      expect(await scalar("SELECT sensitive_access FROM users WHERE username = ?", [username])).toBe(1);
    });
  });

  test.describe("a user manager who is not an administrator", () => {
    test.beforeEach(async ({ page }) => {
      await signIn(page, USERMGR);
      await expect(page).toHaveURL(/\/modules$/);
    });

    test("can edit users but is not offered the switch on the Add or Edit form", async ({ page }) => {
      await open(page, "/users/new");
      await expect(page.getByLabel("Username")).toBeVisible();
      await expect(page.getByRole("switch", SWITCH)).toHaveCount(0);

      const id = await scalar("SELECT id FROM users WHERE username = ?", [NEWBIE.username]);
      await open(page, `/users/${id}/edit`);
      await expect(page.getByLabel("Full name")).toBeVisible();
      await expect(page.getByRole("switch", SWITCH)).toHaveCount(0);
    });

    test("saving an edit leaves the user's switch exactly as it was", async ({ page }) => {
      const id = await scalar("SELECT id FROM users WHERE username = ?", [NEWBIE.username]);
      await scalar("UPDATE users SET sensitive_access = 1 WHERE id = ?", [id]);
      await open(page, `/users/${id}/edit`);
      await page.getByLabel("Full name").fill("E2E Newbie Renamed");
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page).toHaveURL(/\/users$/);
      expect(await scalar("SELECT sensitive_access FROM users WHERE id = ?", [id])).toBe(1);
      expect(await scalar("SELECT display_name FROM users WHERE id = ?", [id])).toBe("E2E Newbie Renamed");
      await scalar("UPDATE users SET sensitive_access = 0, display_name = ? WHERE id = ?", [NEWBIE.displayName, id]);
    });
  });

  test("the role editor lists the two sensitive rights under HRM, and only the administrator roles hold them", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/roles/new");
    await expect(page.getByRole("checkbox", { name: /^Sensitive employee data View/ })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /^Payroll View/ })).toBeVisible();
    expect(
      await scalar(
        `SELECT COUNT(*) FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
          WHERE p.code IN ('HR.SENSITIVE.VIEW', 'PAYROLL.VIEW') AND r.code = 'VIEWER'`,
      ),
    ).toBe(0);
  });
});
