// Vitest global setup for `npm run test:integration`: a fresh test database before the run, dropped after.
import { dropTestDatabase, rebuildTestDatabase } from "./test-database.js";

export async function setup() {
  await rebuildTestDatabase();
}

export async function teardown() {
  // Keep the database for inspection with KEEP_TEST_DB=1.
  if (process.env.KEEP_TEST_DB !== "1") await dropTestDatabase();
}
