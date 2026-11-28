import fs from "node:fs/promises";
import path from "node:path";
import { ADMIN, NOMOBILE, OTPER, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// The e2e server runs the mock SMS driver, which appends every message to this file (playwright.config.mjs).
const SMS_FILE = path.resolve("storage-e2e", "mock-sms.jsonl");

async function sentCodes(mobile) {
  const text = await fs.readFile(SMS_FILE, "utf8").catch(() => "");
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((m) => m.mobile === mobile);
}

async function latestCode(mobile, countBefore) {
  await expect.poll(async () => (await sentCodes(mobile)).length).toBeGreaterThan(countBefore);
  const all = await sentCodes(mobile);
  return all[all.length - 1].otp;
}

// Signs in with the password; for an OTP user this lands on the second step.
async function passwordStep(page, account) {
  await signIn(page, account);
  await expect(page).toHaveURL(/\/mfa/);
  await page.waitForLoadState("networkidle");
}

const clearLimits = () => scalar("DELETE FROM rate_limits");

test.describe.serial("SMS OTP sign-in", () => {
  test.beforeEach(clearLimits);

  test("a user allowed OTP is stopped after the password and nothing is texted until they ask", async ({ page }) => {
    const before = (await sentCodes(OTPER.mobile)).length;
    await passwordStep(page, OTPER);
    await expect(page.getByRole("heading", { name: "Two-factor authentication" })).toBeVisible();
    await expect(page.getByText("We will text a 6-digit code to ••••••3210.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send code" })).toBeVisible();
    expect((await sentCodes(OTPER.mobile)).length).toBe(before);

    // Half signed in: other pages send the user back to the second step.
    await page.goto("/modules");
    await expect(page).toHaveURL(/\/mfa/);
  });

  test("the right code completes the sign-in and is audited without the code or the full number", async ({ page }) => {
    const before = (await sentCodes(OTPER.mobile)).length;
    await passwordStep(page, OTPER);
    await page.getByRole("button", { name: "Send code" }).click();
    await expect(page.getByLabel("SMS code")).toBeVisible();

    const code = await latestCode(OTPER.mobile, before);
    await page.getByLabel("SMS code").fill(code);
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page).toHaveURL(/\/modules$/);

    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'OTP_SENT' AND summary LIKE '%3210'")).toBeGreaterThan(0);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'OTP_VERIFIED'")).toBeGreaterThan(0);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE summary LIKE ? OR summary LIKE '%9876543210%'", [`%${code}%`])).toBe(0);
    expect(await scalar("SELECT COUNT(*) FROM user_otp_challenges WHERE code_hash = ?", [code])).toBe(0); // only a hash is stored
  });

  test("a wrong code is refused and the user stays half signed in", async ({ page }) => {
    const before = (await sentCodes(OTPER.mobile)).length;
    await passwordStep(page, OTPER);
    await page.getByRole("button", { name: "Send code" }).click();
    const real = await latestCode(OTPER.mobile, before);
    const wrong = real === "000000" ? "111111" : "000000";

    await page.getByLabel("SMS code").fill(wrong);
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByText(/not valid or has expired/)).toBeVisible();
    await expect(page).toHaveURL(/\/mfa/);
    await page.goto("/modules");
    await expect(page).toHaveURL(/\/mfa/);
  });

  test("a code cannot be used twice, and a new session needs a new code", async ({ page, browser }) => {
    const before = (await sentCodes(OTPER.mobile)).length;
    await passwordStep(page, OTPER);
    await page.getByRole("button", { name: "Send code" }).click();
    const code = await latestCode(OTPER.mobile, before);
    await page.getByLabel("SMS code").fill(code);
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page).toHaveURL(/\/modules$/);

    // Same code, brand-new session: refused (it was single-use and bound to the first session).
    const other = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "10.9.9.9" } });
    const second = await other.newPage();
    await passwordStep(second, OTPER);
    await second.getByRole("button", { name: "Send code" }).click();
    await expect(second.getByLabel("SMS code")).toBeVisible();
    await second.getByLabel("SMS code").fill(code);
    await second.getByRole("button", { name: "Verify" }).click();
    await expect(second.getByText(/not valid or has expired/)).toBeVisible();
    await other.close();
  });

  test("Resend is held back for a minute after a code is sent", async ({ page }) => {
    await passwordStep(page, OTPER);
    await page.getByRole("button", { name: "Send code" }).click();
    await expect(page.getByRole("button", { name: /Resend in \d+s/ })).toBeDisabled();
  });

  test("an OTP user with no mobile number is told to ask an administrator", async ({ page }) => {
    await passwordStep(page, NOMOBILE);
    await expect(page.getByRole("alert").filter({ hasText: "No mobile number is registered" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Send code" })).toHaveCount(0);
  });

  test("a user without OTP signs in with the password alone", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
  });
});

test.describe.serial("administrator switches OTP on and off", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the user form has a mobile number and an Allow OTP switch that needs the number", async ({ page }) => {
    await open(page, "/users/new");
    const allow = page.getByRole("switch", { name: "Allow OTP sign-in" });
    await expect(allow).toBeDisabled();
    await page.getByLabel("Mobile number").fill("9123456780");
    await expect(allow).toBeEnabled();
  });

  test("creating a user with a mobile number and OTP stores both and audits the number masked", async ({ page }) => {
    const username = `e2e_otp_${Date.now().toString(36)}`;
    await open(page, "/users/new");
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Full name").fill("E2E OTP Created");
    await page.getByLabel("Mobile number").fill("+91 91234-56780");
    await page.getByLabel("Temporary password").fill("Welcome2026x");
    await page.getByRole("switch", { name: "Allow OTP sign-in" }).click();
    await page.getByRole("button", { name: "Create user" }).click();
    await expect(page).toHaveURL(/\/users$/);

    expect(await scalar("SELECT mobile FROM users WHERE username = ?", [username])).toBe("9123456780");
    expect(await scalar("SELECT otp_enabled FROM users WHERE username = ?", [username])).toBe(1);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'users' AND new_values LIKE '%9123456780%'")).toBe(0);
  });

  test("an invalid mobile number is refused on the form", async ({ page }) => {
    await open(page, "/users/new");
    await page.getByLabel("Username").fill("e2e_badmobile");
    await page.getByLabel("Full name").fill("Bad Mobile");
    await page.getByLabel("Mobile number").fill("12345");
    await page.getByLabel("Temporary password").fill("Welcome2026x");
    await page.getByRole("button", { name: "Create user" }).click();
    await expect(page.getByText("Enter a valid 10-digit mobile number.")).toBeVisible();
    await expect(page).toHaveURL(/\/users\/new$/);
  });

  test("editing a user can switch OTP off, and they then sign in with the password alone", async ({ page, browser }) => {
    const id = await scalar("SELECT id FROM users WHERE username = ?", [OTPER.username]);
    await open(page, `/users/${id}/edit`);
    const allow = page.getByRole("switch", { name: "Allow OTP sign-in" });
    await expect(allow).toBeChecked();
    await allow.click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/users$/);
    expect(await scalar("SELECT otp_enabled FROM users WHERE username = ?", [OTPER.username])).toBe(0);

    const other = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "10.8.8.8" } });
    const fresh = await other.newPage();
    await signIn(fresh, OTPER);
    await expect(fresh).toHaveURL(/\/modules$/);
    await other.close();

    // Put it back for any later spec.
    await scalar("UPDATE users SET otp_enabled = 1 WHERE username = ?", [OTPER.username]);
  });
});
