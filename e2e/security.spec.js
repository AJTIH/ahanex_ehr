import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

test.describe("server-side authorization", () => {
  test("a private API answers 401 JSON without a session", async ({ request }) => {
    const response = await request.get("/api/auth/me");
    expect(response.status()).toBe(401);
    expect(await response.json()).toMatchObject({ success: false, code: "UNAUTHENTICATED" });
  });

  test("the session API reports the signed-in user and never the password hash", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    const response = await page.request.get("/api/auth/me");
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ success: true, data: { username: ADMIN.username } });
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/password_hash|passwordHash|\$argon2|token_hash|sessionId/i);
    expect(Object.keys(body.data).sort()).toEqual(
      ["activeCampusId", "campuses", "displayName", "email", "id", "mfaPending", "mustChangePassword", "username"],
    );
  });

  test("a viewer is refused the user-create page and the denial is audited", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    const before = Number(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PERMISSION_DENIED'"));
    await open(page, "/users/new");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    expect(Number(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PERMISSION_DENIED'"))).toBeGreaterThan(before);
  });

  test("a viewer only sees the modules the role allows", async ({ page }) => {
    await signIn(page, VIEWER);
    const modules = page.getByRole("navigation", { name: "Modules" });
    await expect(modules.getByText("Settings", { exact: true })).toBeVisible();
    await expect(modules.getByText("BIS")).toHaveCount(0);
  });

  test("the BIS fetch page is closed to a viewer (no BIS.FETCH.VIEW)", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings/bis-fetch");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});
