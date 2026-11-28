import { ADMIN, LOCKEE, NEWBIE, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, signOut, test } from "./support/test.js";

const GENERIC = "Invalid user code or password.";

test.describe("sign-in", () => {
  test("a protected page sends you to the login page and back after signing in", async ({ page }) => {
    await page.goto("/roles");
    await expect(page).toHaveURL(/\/login\?next=%2Froles/);
    await page.getByLabel("User code").fill(ADMIN.username);
    await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/roles$/);
  });

  test("signing in lands on the module picker", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await expect(page.getByRole("navigation", { name: "Modules" }).getByText("Settings", { exact: true })).toBeVisible();
  });

  test("a wrong password and an unknown user get the same generic message", async ({ page }) => {
    await signIn(page, VIEWER, { password: "Not-The-Password-9" });
    await expect(page.getByText(GENERIC)).toBeVisible();
    await signIn(page, { username: "nobody_here" , password: "Whatever-Pass-1" });
    await expect(page.getByText(GENERIC)).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("an off-site next= is ignored (no open redirect)", async ({ page }) => {
    await signIn(page, ADMIN, { next: "//evil.example.com/steal" });
    await expect(page).toHaveURL(/localhost:\d+\/modules$/); // same site, never the off-site address
  });

  test("a forged session cookie is rejected by the server", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "chams_session", value: "forged-token-value", url: baseURL }]);
    await page.goto("/modules");
    await expect(page).toHaveURL(/\/login/);
  });

  test("signing out ends the session for good", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await signOut(page);
    await page.goto("/modules");
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe("forced password change", () => {
  test("a new account must change its password before anything else", async ({ page }) => {
    await signIn(page, NEWBIE);
    await expect(page).toHaveURL(/\/change-password$/);

    // Other pages keep sending the user back.
    await page.goto("/modules");
    await expect(page).toHaveURL(/\/change-password$/);

    await page.getByLabel("Current password").fill(NEWBIE.password);
    await page.getByLabel("New password", { exact: true }).fill(NEWBIE.newPassword);
    await page.getByLabel("Confirm new password").fill(NEWBIE.newPassword);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page).toHaveURL(/\/modules$/);
    expect(await scalar("SELECT must_change_password FROM users WHERE username = ?", [NEWBIE.username])).toBe(0);
  });
});

test.describe("lock-out", () => {
  test("five wrong passwords lock the account; the right one is then refused too", async ({ page }) => {
    for (let i = 0; i < 5; i += 1) {
      await signIn(page, LOCKEE, { password: `Wrong-Password-${i}` });
      await expect(page.getByText(GENERIC)).toBeVisible();
    }
    expect(await scalar("SELECT locked_until > NOW(3) FROM users WHERE username = ?", [LOCKEE.username])).toBe(1);
    expect(
      await scalar(
        "SELECT COUNT(*) FROM audit_events WHERE event_type = 'ACCOUNT_LOCKED' AND entity_id = (SELECT id FROM users WHERE username = ?)",
        [LOCKEE.username],
      ),
    ).toBe(1);

    // The per-user rate limit (5 per 15 min) now stops a 6th try before the lock is even checked.
    await signIn(page, LOCKEE);
    await expect(page.getByText("Too many attempts. Please try again later.")).toBeVisible();

    // With the rate limit cleared, the lock alone still refuses the RIGHT password, with the generic message.
    await scalar("DELETE FROM rate_limits WHERE scope = 'LOGIN_USER'");
    await signIn(page, LOCKEE);
    await expect(page.getByText(GENERIC)).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("the login page itself is reachable without a session", async ({ page }) => {
    await open(page, "/login");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  });
});
