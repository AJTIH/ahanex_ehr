import fs from "node:fs/promises";
import path from "node:path";
import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Document step-up security and the global two-factor switch (doc/plan/design-dms-step-up-security.md).
// The e2e server runs the mock SMS driver, which appends every message to this file (playwright.config.mjs).
const SMS_FILE = path.resolve("storage-e2e", "mock-sms.jsonl");
const MOBILE = "9123456780"; // given to the Viewer for this spec only

async function sentCodes(mobile) {
  const text = await fs.readFile(SMS_FILE, "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((m) => m.mobile === mobile);
}

async function latestCode(countBefore) {
  await expect.poll(async () => (await sentCodes(MOBILE)).length).toBeGreaterThan(countBefore);
  const all = await sentCodes(MOBILE);
  return all[all.length - 1].otp;
}

test.describe.serial("Document module one-time-code gate", () => {
  test.beforeAll(async () => {
    await scalar("UPDATE users SET mobile = ? WHERE username = ?", [MOBILE, VIEWER.username]);
  });
  test.afterAll(async () => {
    await scalar("UPDATE users SET mobile = NULL WHERE username = ?", [VIEWER.username]);
    await scalar("DELETE FROM app_settings WHERE setting_key = 'doc.unlock_minutes'");
  });
  test.beforeEach(() => scalar("DELETE FROM rate_limits"));

  test("a signed-in user sees only the unlock screen, and nothing is texted until they ask", async ({ page }) => {
    const before = (await sentCodes(MOBILE)).length;
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules/);
    await open(page, "/doc/documents");
    await expect(page.getByText("Documents are locked")).toBeVisible();
    await expect(page.getByText("We will text a 6-digit code to ••••••6780.")).toBeVisible();
    expect((await sentCodes(MOBILE)).length).toBe(before);
    await expect(page.getByRole("heading", { name: "Documents", exact: true })).toHaveCount(0);
  });

  test("a wrong code is refused; the right code opens Documents; Lock now closes them again", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules/);
    await open(page, "/doc/documents");
    const before = (await sentCodes(MOBILE)).length;
    await page.getByRole("button", { name: "Send code" }).click();
    const code = await latestCode(before);

    await page.getByLabel("Code").fill(code === "000000" ? "111111" : "000000");
    await page.getByRole("button", { name: "Unlock Documents" }).click();
    await expect(page.getByText(/not valid or has expired/i)).toBeVisible();
    await expect(page.getByText("Documents are locked")).toBeVisible();

    await page.getByLabel("Code").fill(code);
    await page.getByRole("button", { name: "Unlock Documents" }).click();
    await expect(page.getByText(/Documents unlocked until/)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'DOC_UNLOCKED'")).toBeGreaterThan(0);

    await page.getByRole("button", { name: "Lock now" }).click();
    await expect(page.getByText("Documents are locked")).toBeVisible();
  });

  test("the code cannot be used twice", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules/);
    await open(page, "/doc/documents");
    const before = (await sentCodes(MOBILE)).length;
    await page.getByRole("button", { name: "Send code" }).click();
    const code = await latestCode(before);
    await page.getByLabel("Code").fill(code);
    await page.getByRole("button", { name: "Unlock Documents" }).click();
    await expect(page.getByText(/Documents unlocked until/)).toBeVisible();
    await page.getByRole("button", { name: "Lock now" }).click();
    await expect(page.getByText("Documents are locked")).toBeVisible();
    // The locked screen starts over with "Send code"; the code field only appears once a new code has been asked for.
    await page.getByRole("button", { name: "Send code" }).click();
    await page.getByLabel("Code").fill(code);
    await page.getByRole("button", { name: "Unlock Documents" }).click();
    await expect(page.getByText(/not valid or has expired/i)).toBeVisible();
  });
});

test.describe.serial("Settings → Security", () => {
  test.afterAll(() => scalar("DELETE FROM app_settings WHERE setting_key = 'doc.unlock_minutes'"));

  test("an administrator sees the Document unlock time, and no sign-in two-factor mode (that is a per-user switch now)", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules/);
    await open(page, "/settings/security");
    await expect(page.getByLabel(/Document unlock time/)).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(0);
  });

  test("a viewer cannot open the Security settings", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules/);
    await page.goto("/settings/security");
    await expect(page.getByRole("heading", { name: /don.t have access/i })).toBeVisible();
  });
});
