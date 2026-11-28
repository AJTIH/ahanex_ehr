import { ADMIN, NEWBIE, USERMGR } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// The per-user "Disable two-factor authentication" switch on the Add user / Edit user forms. Only a Super Administrator /
// Administrator sees or changes it; every change is audited. (It replaced the global Off / Roles / Everyone mode that
// used to live in Settings -> Security.)
const SWITCH = { name: "Disable two-factor authentication" };

test.describe("Disable two-factor authentication", () => {
  test.describe.serial("an Administrator", () => {
    test.beforeEach(async ({ page }) => {
      await signIn(page, ADMIN);
      await expect(page).toHaveURL(/\/modules$/);
    });

    test("sees the switch on the Add user form, off by default", async ({ page }) => {
      await open(page, "/users/new");
      await expect(page.getByRole("switch", SWITCH)).not.toBeChecked();
    });

    test("switches it on for a user: saved and audited", async ({ page }) => {
      const id = await scalar("SELECT id FROM users WHERE username = ?", [NEWBIE.username]);
      expect(await scalar("SELECT mfa_disabled FROM users WHERE id = ?", [id])).toBe(0);
      await open(page, `/users/${id}/edit`);
      await page.getByRole("switch", SWITCH).click();
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page).toHaveURL(/\/users$/);

      expect(await scalar("SELECT mfa_disabled FROM users WHERE id = ?", [id])).toBe(1);
      expect(
        await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PERMISSION_CHANGE' AND summary = 'Two-factor authentication switched off for e2e_newbie'"),
      ).toBe(1);
    });

    test("switches it back on", async ({ page }) => {
      const id = await scalar("SELECT id FROM users WHERE username = ?", [NEWBIE.username]);
      await open(page, `/users/${id}/edit`);
      await expect(page.getByRole("switch", SWITCH)).toBeChecked();
      await page.getByRole("switch", SWITCH).click();
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page).toHaveURL(/\/users$/);
      expect(await scalar("SELECT mfa_disabled FROM users WHERE id = ?", [id])).toBe(0);
      expect(
        await scalar("SELECT COUNT(*) FROM audit_events WHERE summary = 'Two-factor authentication switched back on for e2e_newbie'"),
      ).toBe(1);
    });

    test("creating a user with it on stores it", async ({ page }) => {
      const username = `e2e_nomfa_${Date.now().toString(36)}`;
      await open(page, "/users/new");
      await page.getByLabel("Username").fill(username);
      await page.getByLabel("Full name").fill("E2E No Two-Factor");
      await page.getByLabel("Temporary password").fill("Welcome2026x");
      await page.getByRole("switch", SWITCH).click();
      await page.getByRole("button", { name: "Create user" }).click();
      await expect(page).toHaveURL(/\/users$/);
      expect(await scalar("SELECT mfa_disabled FROM users WHERE username = ?", [username])).toBe(1);
    });

    test("the Security settings no longer offer a sign-in two-factor mode", async ({ page }) => {
      await open(page, "/settings/security");
      await expect(page.getByLabel(/Document unlock time/)).toBeVisible();
      await expect(page.getByRole("radio")).toHaveCount(0);
    });
  });

  test("a user manager who is not an administrator is not offered the switch on the Add or Edit form", async ({ page }) => {
    await signIn(page, USERMGR);
    await expect(page).toHaveURL(/\/modules$/);

    await open(page, "/users/new");
    await expect(page.getByLabel("Username")).toBeVisible();
    await expect(page.getByRole("switch", SWITCH)).toHaveCount(0);

    const id = await scalar("SELECT id FROM users WHERE username = ?", [NEWBIE.username]);
    await open(page, `/users/${id}/edit`);
    await expect(page.getByLabel("Full name")).toBeVisible();
    await expect(page.getByRole("switch", SWITCH)).toHaveCount(0);
  });
});
