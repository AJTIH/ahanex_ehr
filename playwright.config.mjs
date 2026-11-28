import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";
import { testDatabaseName } from "./test-support/test-database.js";

// End-to-end tests (`npm run test:e2e`): a real Chromium against a production build of the app and a real
// MySQL database — the throwaway test database (default `chams_test`) that e2e/global-setup.js rebuilds
// and e2e/global-teardown.js drops. Your own data is never touched. The first run builds the app (~1–2 min).
// Port of the e2e server: 3100 unless E2E_PORT says otherwise (e.g. when another project already uses 3100).
const PORT = Number(process.env.E2E_PORT || 3100);
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.js",
  globalSetup: "./e2e/global-setup.js",
  globalTeardown: "./e2e/global-teardown.js",
  // The specs share one database: run them one at a time, in file order.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npx next build && npx next start -p ${PORT}`,
    url: `${BASE_URL}/login`,
    reuseExistingServer: false,
    timeout: 420_000,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      // Playwright sets NODE_ENV=test, which Next.js builds do not support.
      NODE_ENV: "production",
      NEXT_DIST_DIR: ".next-e2e",
      DB_NAME: testDatabaseName(),
      APP_URL: BASE_URL,
      STORAGE_DIR: "storage-e2e",
      // The e2e server must run as production, so it needs this explicit opt-in to use the test file backends
      // (local folder + test scanner). Never set ALLOW_INSECURE_TEST_BACKENDS on a real server.
      ALLOW_INSECURE_TEST_BACKENDS: "1",
      STORAGE_DRIVER: "local",
      VIRUS_SCANNER: "mock",
      FILE_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
      FILE_ENCRYPTION_KEY_ID: "k1",
      FILE_TOKEN_SECRET: "e2e-only-file-token-secret-0123456789abcdef",
      // The e2e specs sign in as the seeded admin with a password only; two-factor is covered by unit tests.
      PASSWORD_PEPPER: "e2e-only-password-pepper-0123456789abcdef",
      // Each test sends its own X-Forwarded-For (e2e/support/test.js); it is only believed behind a trusted proxy.
      TRUST_PROXY: "true",
      MFA_REQUIRED_ROLES: "",
      // The e2e server must never see the real ZK punch database (dotenv would pass it on from .env): the Punch sync page then says "Not configured".
      ZK_DB_HOST: "",
      ZK_DB_USER: "",
      ZK_DB_PASSWORD: "",
      ZK_DB_NAME: "",
      MFA_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
      PROFILE_ENCRYPTION_KEY: Buffer.alloc(32, 13).toString("base64"),
      // No real SMS in tests: the mock driver writes each message to this file for the specs to read.
      SMS_DRIVER: "mock",
      SMS_MOCK_FILE: "storage-e2e/mock-sms.jsonl",
      // No SMTP in tests: no real email is ever sent.
      SMTP_HOST: "",
    },
  },
});
