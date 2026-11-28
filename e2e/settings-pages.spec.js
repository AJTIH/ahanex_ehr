import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Every Settings page opens for the Super Administrator and is closed (403) to a user without its Access right; the three
// Settings landing pages list only the menus the user may open. The pages' own flows are in their own specs
// (admin-screens, files-settings, security, hr-*.spec.js, renewals); this one is the smoke + permission net across all of them.

const sidebar = (page) => page.locator("[data-slot='sidebar']");
const forbidden = (page) => page.getByRole("heading", { name: /have access/ });

// url -> something only that page shows.
const PAGES = [
  { url: "/settings/sessions", text: (p) => p.getByRole("heading", { name: "Active sessions" }) },
  { url: "/settings/audit", text: (p) => p.getByRole("heading", { name: "Audit trail" }) },
  { url: "/settings/access-review", text: (p) => p.getByRole("heading", { name: "Access review" }) },
  { url: "/settings/file-storage", text: (p) => p.getByText("File storage", { exact: true }).first() },
  { url: "/settings/security", text: (p) => p.getByText("Security", { exact: true }).first() },
  { url: "/settings/bis-fetch", text: (p) => p.getByText("BIS data fetch", { exact: true }).first() },
  { url: "/settings/hrm/policy", text: (p) => p.getByRole("heading", { name: "HR policy settings" }) },
  { url: "/settings/hrm/completion", text: (p) => p.getByRole("heading", { name: "Profile completion" }) },
  { url: "/settings/hrm/seniority", text: (p) => p.getByRole("heading", { name: "Seniority levels" }) },
  { url: "/settings/hrm/categories", text: (p) => p.getByRole("heading", { name: "Employment categories" }) },
  { url: "/settings/hrm/leave-types", text: (p) => p.getByRole("heading", { name: "Leave types" }) },
  { url: "/settings/hrm/leave-by-category", text: (p) => p.getByRole("heading", { name: "Leave by category" }) },
  { url: "/settings/hrm/shifts", text: (p) => p.getByRole("heading", { name: "Shifts" }) },
  { url: "/settings/hrm/holidays", text: (p) => p.getByRole("heading", { name: "Holidays" }) },
  { url: "/settings/hrm/masters/religions", text: (p) => p.getByRole("heading", { name: "Religions" }) },
];

test.describe("Settings pages: Super Administrator", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  for (const { url, text } of PAGES) {
    test(`${url} opens`, async ({ page }) => {
      await open(page, url);
      await expect(forbidden(page)).toHaveCount(0);
      await expect(text(page)).toBeVisible();
    });
  }

  test("the sidebar has the three buttons: Common, HRM and BIS settings", async ({ page }) => {
    await open(page, "/settings");
    for (const name of ["Common settings", "HRM settings", "BIS settings"]) {
      await expect(sidebar(page).getByRole("link", { name })).toBeVisible();
    }
  });

  test("Common settings lists the security, organisation and integration menus", async ({ page }) => {
    await open(page, "/settings");
    const main = page.getByRole("main");
    for (const name of ["Users", "Roles", "Active sessions", "Audit trail", "Access review", "Departments", "File storage", "Security"]) {
      await expect(main.getByRole("link", { name }), name).toBeVisible();
    }
    await expect(main.getByRole("link", { name: "Policy settings" })).toHaveCount(0);
  });

  test("HRM settings lists the HRM menus and links to Policy settings and Profile completion", async ({ page }) => {
    await open(page, "/settings/hrm");
    const main = page.getByRole("main");
    for (const name of ["Employment categories", "Seniority levels", "Leave types", "Shifts", "Holidays", "Policy settings", "Profile completion"]) {
      await expect(main.getByRole("link", { name }), name).toBeVisible();
    }
    await expect(main.getByRole("link", { name: "BIS data fetch" })).toHaveCount(0);
    await main.getByRole("link", { name: "Policy settings" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/policy$/);
  });

  test("BIS settings lists BIS data fetch and it opens", async ({ page }) => {
    await open(page, "/settings/bis");
    await page.getByRole("main").getByRole("link", { name: "BIS data fetch" }).click();
    await expect(page).toHaveURL(/\/settings\/bis-fetch$/);
  });

  test("the sections are collapsible", async ({ page }) => {
    await open(page, "/settings");
    const link = page.getByRole("main").getByRole("link", { name: "Users" });
    await expect(link).toBeVisible();
    await page.getByRole("main").getByText("Security", { exact: true }).first().click();
    await expect(link).toBeHidden();
    await page.getByRole("main").getByText("Security", { exact: true }).first().click();
    await expect(link).toBeVisible();
  });

});

test.describe("Settings pages: closed to people without the rights", () => {
  // The Viewer role holds no settings-page rights (only Users / Roles / organisation View); NOMENU holds View without Access.
  for (const account of [VIEWER, NOMENU]) {
    test(`${account.username}: every page answers 403`, async ({ page }) => {
      await signIn(page, account);
      await expect(page).toHaveURL(/\/modules$/);
      for (const { url } of PAGES) {
        await open(page, url);
        await expect(forbidden(page), url).toBeVisible();
      }
    });
  }

  test("a viewer's HRM and BIS settings pages list no menu", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    for (const url of ["/settings/hrm", "/settings/bis"]) {
      await open(page, url);
      // (the top bar's Approvals icon, /settings/approvals, also sits inside <main>: it is not a settings menu)
      await expect(page.getByRole("main").locator('a[href^="/settings/"]:not([href="/settings/approvals"])')).toHaveCount(0);
    }
  });

  test("a viewer's Common settings does not list the settings it cannot open", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings");
    const main = page.getByRole("main");
    for (const name of ["Active sessions", "Audit trail", "Access review", "File storage", "Security"]) {
      await expect(main.getByRole("link", { name }), name).toHaveCount(0);
    }
  });

  test("a refused settings page is recorded as PERMISSION_DENIED in the audit trail", async ({ page }) => {
    const before = Number(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PERMISSION_DENIED'"));
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings/hrm/policy");
    await expect(forbidden(page)).toBeVisible();
    expect(Number(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PERMISSION_DENIED'"))).toBeGreaterThan(before);
  });

  test("a signed-out visitor is sent to the login page from every settings page", async ({ page }) => {
    for (const url of ["/settings", "/settings/hrm", "/settings/bis", "/settings/security", "/settings/hrm/policy"]) {
      await page.goto(url);
      await expect(page, url).toHaveURL(/\/login/);
    }
  });
});
