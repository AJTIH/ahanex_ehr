import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Punch sync (migration 0075 must be applied: attendance_* tables, the HR.PUNCHSYNC.* rights). The e2e server has no ZK_DB_* values (playwright.config.mjs
// blanks them), so the page says "Not configured" and Run now is off; no ZK connection is ever made. A device is written straight to the table.
const STAMP = Date.now().toString(36).toUpperCase();
const SERIAL = `E2E-SN-${STAMP}`;
const ALIAS = `E2E Lift ${STAMP}`;

let campus;

async function seed() {
  const conn = await connect(testDatabaseName());
  try {
    [[{ id: campus }]] = await conn.execute("SELECT id FROM campuses WHERE code = 'TMC'");
    await conn.execute("INSERT INTO attendance_terminals (campus_id, terminal_sn, alias, area, punch_count) VALUES (?, ?, ?, 'E2E LIFT', 42)", [campus, SERIAL, ALIAS]);
  } finally {
    await conn.end();
  }
}

test.beforeAll(seed);

test.describe.serial("Punch sync (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings/hrm/punch-sync");
    await expect(page.getByRole("heading", { name: "Punch sync" })).toBeVisible();
  });

  test("the Settings page lists Punch sync, and the status says the ZK database is not configured", async ({ page }) => {
    await open(page, "/settings/hrm");
    await expect(page.getByRole("link", { name: /^Punch sync/ }).first()).toBeVisible();
    await open(page, "/settings/hrm/punch-sync");
    await expect(page.getByText("Not configured").first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Punch sync status" }).getByRole("alert")).toContainText("not configured"); // (Next's route announcer is also a role=alert)
    await expect(page.getByRole("button", { name: /Run now/ })).toBeDisabled();
    // No credential or address is ever on the page.
    await expect(page.locator("body")).not.toContainText(/192\.168|medinex_ro|webadmin/);
  });

  test("the settings are saved and audited", async ({ page }) => {
    await page.getByLabel("Minutes between polls").fill("5");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Punch sync settings saved")).toBeVisible();
    expect(await scalar("SELECT interval_minutes FROM attendance_sync_state WHERE campus_id = ?", [campus])).toBe(5);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PUNCH_SYNC_SETTINGS_CHANGED'")).toBeGreaterThan(0);
  });

  test("an interval outside 1 to 60 is refused on the page", async ({ page }) => {
    await page.getByLabel("Minutes between polls").fill("61");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Enter at most 60 minutes.")).toBeVisible();
  });

  test("a device can be switched off for attendance, and it is audited", async ({ page }) => {
    const row = page.getByRole("row").filter({ has: page.getByText(ALIAS, { exact: true }) });
    await expect(row).toBeVisible();
    const flag = row.getByRole("switch");
    await expect(flag).toBeChecked();
    await flag.click();
    await expect(flag).not.toBeChecked();
    await expect.poll(() => scalar("SELECT counts_for_attendance FROM attendance_terminals WHERE campus_id = ? AND terminal_sn = ?", [campus, SERIAL])).toBe(0);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PUNCH_TERMINAL_CHANGED'")).toBeGreaterThan(0);
    await page.reload();
    await expect(page.getByRole("row").filter({ has: page.getByText(ALIAS, { exact: true }) }).getByRole("switch")).not.toBeChecked();
  });
});
