import "dotenv/config";
import path from "node:path";
import { defineConfig } from "vitest/config";
import { testDatabaseName } from "./test-support/test-database.js";

// Integration tests (`npm run test:integration`) talk to a real MySQL 8 server, but only to the
// throwaway test database (default `chams_test`) that test-support/integration-global-setup.js
// rebuilds from database/migrations + database/seed.js and drops afterwards. Your own data is never touched.
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve("src"),
      "server-only": path.resolve("test-support/server-only.js"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/integration/**/*.test.js"],
    globalSetup: ["test-support/integration-global-setup.js"],
    env: { DB_NAME: testDatabaseName(), PROFILE_ENCRYPTION_KEY: Buffer.alloc(32, 13).toString("base64") },
    // One shared database: run files one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    clearMocks: true,
  },
});
