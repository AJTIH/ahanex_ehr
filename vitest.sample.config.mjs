import "dotenv/config";
import path from "node:path";
import { defineConfig } from "vitest/config";

// `npm run db:seed:sample`: runs scripts/clinic-sample/*.sample.js against the database in .env (NOT the throwaway test database).
// It loads demo data through the app's services; see the header of that file.
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve("src"),
      "server-only": path.resolve("test-support/server-only.js"),
    },
  },
  test: {
    environment: "node",
    include: ["scripts/clinic-sample/**/*.sample.js"],
    fileParallelism: false,
    testTimeout: 300_000,
    env: { PROFILE_ENCRYPTION_KEY: process.env.PROFILE_ENCRYPTION_KEY ?? Buffer.alloc(32, 13).toString("base64") },
  },
});
