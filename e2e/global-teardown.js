import fs from "node:fs/promises";
import path from "node:path";
import { dropTestDatabase } from "../test-support/test-database.js";

export default async function globalTeardown() {
  await fs.rm(path.resolve("storage-e2e"), { recursive: true, force: true });
  // Keep the database for inspection with KEEP_TEST_DB=1.
  if (process.env.KEEP_TEST_DB !== "1") await dropTestDatabase();
}
