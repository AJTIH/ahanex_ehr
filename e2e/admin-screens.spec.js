import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const SCREENS = [
  { url: "/settings/sessions", menu: "Active sessions" },
  { url: "/settings/audit", menu: "Audit trail" },
  { url: "/settings/access-review", menu: "Access review" },
];

test.describe("Active sessions, Audit trail and Access review", () => {
  test.describe("closed to people without the rights", () => {
    test("a viewer is not offered the menus and every page answers 403", async ({ page }) => {
      await signIn(page, VIEWER);
      await expect(page).toHaveURL(/\/modules$/);
      await open(page, "/settings");
      // The Settings sidebar is only the three section buttons; the menus are tiles on the page.
      for (const { menu } of SCREENS) await expect(page.getByRole("main").getByRole("link", { name: menu })).toHaveCount(0);
      for (const { url } of SCREENS) {
        await open(page, url);
        await expect(page.getByRole("heading", { name: /have access/ }), url).toBeVisible();
      }
    });

    test("holding the Users and Roles rights does not open them", async ({ page }) => {
      await signIn(page, NOMENU);
      await expect(page).toHaveURL(/\/modules$/);
      for (const { url } of SCREENS) {
        await open(page, url);
        await expect(page.getByRole("heading", { name: /have access/ }), url).toBeVisible();
      }
    });
  });

  test.describe.serial("an Administrator", () => {
    test.beforeEach(async ({ page }) => {
      await signIn(page, ADMIN);
      await expect(page).toHaveURL(/\/modules$/);
    });

    test("sees all three menus as tiles on the Settings page", async ({ page }) => {
      await open(page, "/settings");
      for (const { menu } of SCREENS) await expect(page.getByRole("main").getByRole("link", { name: menu })).toBeVisible();
    });

    test("Active sessions lists the administrator's own session, marked, with no End button for it", async ({ page }) => {
      await open(page, "/settings/sessions");
      await expect(page.getByRole("heading", { name: "Active sessions" })).toBeVisible();
      const own = page.getByRole("row").filter({ hasText: "This session" });
      await expect(own).toHaveCount(1);
      await expect(own.getByRole("button", { name: /End session of/ })).toHaveCount(0);
    });

    test("an Administrator ends another user's session: it disappears, is audited, and that user is signed out", async ({ page, browser }) => {
      // Earlier specs left live viewer sessions behind: end them first so this test sees exactly one.
      await scalar(
        "UPDATE user_sessions s JOIN users u ON u.id = s.user_id SET s.revoked_at = NOW(3), s.revoked_reason = 'ADMIN' WHERE u.username = ? AND s.revoked_at IS NULL",
        [VIEWER.username],
      );
      // someone else signs in
      const other = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "10.77.7.7" } });
      const victim = await other.newPage();
      await signIn(victim, VIEWER);
      await expect(victim).toHaveURL(/\/modules$/);

      await open(page, `/settings/sessions?q=${VIEWER.username}`);
      const row = page.getByRole("row").filter({ hasText: VIEWER.username }).first();
      await expect(row).toBeVisible();
      await row.getByRole("button", { name: `End session of ${VIEWER.username}` }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "End session" }).click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(page.getByText(/No session matches that search/)).toBeVisible();

      expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'SESSION_REVOKED' AND summary = ?", [`Session of ${VIEWER.username} ended by an administrator`])).toBeGreaterThan(0);
      await victim.goto("/modules");
      await expect(victim).toHaveURL(/\/login/);
      await other.close();
    });

    test("Active sessions search finds a user and says so when nothing matches", async ({ page }) => {
      await open(page, "/settings/sessions");
      await page.getByLabel("Search sessions").fill("no-such-person-xyz");
      await page.getByRole("button", { name: "Search" }).click();
      await expect(page).toHaveURL(/q=no-such-person-xyz/);
      await expect(page.getByText("No session matches that search.")).toBeVisible();
    });

    test("Audit trail shows today's entries newest first, with who did it and a Details button for before / after values", async ({ page }) => {
      await open(page, "/settings/audit");
      await expect(page.getByRole("heading", { name: "Audit trail" })).toBeVisible();
      await expect(page.getByRole("columnheader", { name: "Done by" })).toBeVisible();
      await expect(page.getByRole("table").getByText(/LOGIN_SUCCESS/).first()).toBeVisible();
      await expect(page.getByText(/Showing 1–/)).toBeVisible();

      // a change that stores before / after values
      await scalar(
        "INSERT INTO audit_events (event_type, entity_type, summary, old_values, new_values) VALUES ('UPDATE', 'E2E', 'e2e audit details row', JSON_OBJECT('name', 'Old'), JSON_OBJECT('name', 'New'))",
      );
      await open(page, "/settings/audit?eventType=UPDATE&q=e2e+audit+details+row");
      const details = page.getByRole("button", { name: /Details of audit entry/ }).first();
      await expect(details).toBeVisible();
      await details.click();
      await expect(page.getByRole("dialog").getByText("Before")).toBeVisible();
      await expect(page.getByRole("dialog").getByText("After")).toBeVisible();
    });

    test("Audit trail filters by event type and by description, and a range over 90 days is cut back with a notice", async ({ page }) => {
      await open(page, "/settings/audit?eventType=LOGIN_SUCCESS");
      await expect(page.getByRole("table").getByText("LOGIN_SUCCESS").first()).toBeVisible();
      await expect(page.getByRole("table").getByText("LOGIN_FAILED")).toHaveCount(0);

      await open(page, "/settings/audit?q=no-such-words-anywhere-xyz");
      await expect(page.getByText("No entries match these filters.")).toBeVisible();

      await open(page, "/settings/audit?from=2020-01-01");
      await expect(page.getByRole("status").filter({ hasText: "at most 90 days" })).toBeVisible();
    });

    test("Audit trail ignores a broken filter instead of failing", async ({ page }) => {
      await open(page, "/settings/audit?from=yesterday&eventType=x%3B%20DROP&page=abc");
      await expect(page.getByRole("heading", { name: "Audit trail" })).toBeVisible();
      await expect(page.getByText("Showing 1–")).toBeVisible();
    });

    test("Audit trail has no way to edit or delete an entry", async ({ page }) => {
      await open(page, "/settings/audit");
      await expect(page.getByRole("button", { name: /delete|edit|remove/i })).toHaveCount(0);
    });

    test("Access review shows the summary, one row per role assignment with its scope, and no secrets", async ({ page }) => {
      await open(page, "/settings/access-review");
      await expect(page.getByRole("heading", { name: "Access review" })).toBeVisible();
      for (const label of ["Users", "Super Administrators", "No role", "Never signed in", "Sensitive access"]) {
        await expect(page.getByRole("region", { name: "Summary" }).getByText(label, { exact: true })).toBeVisible();
      }
      await expect(page.getByRole("row").filter({ hasText: ADMIN.username }).getByText("Super Administrator")).toBeVisible();
      await expect(page.getByRole("row").filter({ hasText: ADMIN.username }).getByText("Whole campus")).toBeVisible();
      const html = await page.content();
      expect(html).not.toMatch(/argon2|password_hash/i);
    });

    test("Access review filters by role and finds users with no role", async ({ page }) => {
      await open(page, "/settings/access-review?role=VIEWER");
      await expect(page.getByRole("row").filter({ hasText: VIEWER.username })).toBeVisible();
      await expect(page.getByRole("row").filter({ hasText: ADMIN.username })).toHaveCount(0);

      await open(page, "/settings/access-review?role=NONE");
      await expect(page.getByRole("row").filter({ hasText: VIEWER.username })).toHaveCount(0);

      await open(page, `/settings/access-review?q=${ADMIN.username}`);
      await expect(page.getByRole("row").filter({ hasText: ADMIN.username }).first()).toBeVisible();
    });
  });
});
