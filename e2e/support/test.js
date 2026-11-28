import { expect, test as base } from "@playwright/test";
import { connect, testDatabaseName } from "../../test-support/test-database.js";

const octet = (max, min = 0) => Math.floor(Math.random() * (max - min)) + min;

// A fresh client address for every test (the app reads the first X-Forwarded-For entry), so each test
// has its own login rate-limit bucket and one test's failures never block another.
export const randomClientIp = () => `10.${octet(256)}.${octet(256)}.${octet(255, 1)}`;

export const test = base.extend({
  extraHTTPHeaders: async ({}, provide) => {
    await provide({ "x-forwarded-for": randomClientIp() });
  },
});

export { expect };

// Opens a page and waits until React has hydrated it, so typing and clicking are never lost.
export async function open(page, path) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

// unlockDocs: the Document module also asks for a one-time code. Specs that are not about that gate pass
// { unlockDocs: true } and the session is opened for Documents straight in the database (e2e/doc-step-up.spec.js
// exercises the real code flow).
export async function signIn(page, account, { next, password = account.password, unlockDocs = false } = {}) {
  await open(page, next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  await page.getByLabel("User code").fill(account.username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  if (unlockDocs) {
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));
    await unlockDocuments(account);
  }
}

// Opens the Document module for the account's live sessions without a code (database only).
export async function unlockDocuments(account, minutes = 60) {
  const conn = await connect(testDatabaseName());
  try {
    await conn.execute(
      `UPDATE user_sessions SET doc_unlocked_until = DATE_ADD(NOW(3), INTERVAL ? MINUTE)
        WHERE revoked_at IS NULL AND user_id = (SELECT id FROM users WHERE username = ?)`,
      [minutes, account.username],
    );
  } finally {
    await conn.end();
  }
}

// Marks a one-time code for one secure file as already typed correctly (database only), for specs that are not about
// the code itself; the next open of that file consumes it.
export async function verifyFileCodeFor(account, fileId) {
  const conn = await connect(testDatabaseName());
  try {
    await conn.execute(
      `INSERT INTO document_otp_challenges (user_id, session_id, purpose, file_id, code_hash, expires_at, verified_at)
       SELECT s.user_id, s.id, 'DOC_FILE', ?, REPEAT('0', 64), DATE_ADD(NOW(3), INTERVAL 5 MINUTE), NOW(3)
         FROM user_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.revoked_at IS NULL AND u.username = ? ORDER BY s.id DESC LIMIT 1`,
      [fileId, account.username],
    );
  } finally {
    await conn.end();
  }
}

export async function signOut(page) {
  // A success toast sits over the avatar for a few seconds and would swallow the click: let it go first.
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 15_000 });
  // The avatar button opens the user menu (module picker and module topbars); the topbar is the first header on the page.
  await page.locator("header").first().getByRole("button").last().click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login/);
}

// Reads one value from the test database, for checks a browser cannot make (audit rows, flags).
export async function scalar(sql, params = []) {
  const conn = await connect(testDatabaseName());
  try {
    const [rows] = await conn.execute(sql, params);
    return Object.values(rows[0] ?? {})[0] ?? null;
  } finally {
    await conn.end();
  }
}
