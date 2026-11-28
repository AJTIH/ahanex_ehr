// Applies database/analytics-migrations/*.sql to the BIS ANALYTICS database (default `chams_bis`),
// creating the database first if it does not exist. Separate from the operational migrations on
// purpose (bis-architecture.md §4). Usage: npm run bis:migrate. Applied files are never re-run or edited.
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { ANALYTICS_DB_NAME, analyticsConnectionOptions } from "../src/lib/bis/analytics-db.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "analytics-migrations");

if (!/^[A-Za-z0-9_]+$/.test(ANALYTICS_DB_NAME)) {
  console.error("BIS_DB_NAME may only contain letters, digits and underscores.");
  process.exit(1);
}

const conn = await mysql.createConnection({ ...analyticsConnectionOptions, multipleStatements: true });

try {
  await conn.query(
    `CREATE DATABASE IF NOT EXISTS \`${ANALYTICS_DB_NAME}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
  );
  await conn.query(`USE \`${ANALYTICS_DB_NAME}\``);
  await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename   VARCHAR(190) NOT NULL PRIMARY KEY,
    applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ENGINE=InnoDB`);

  const [rows] = await conn.query("SELECT filename FROM schema_migrations");
  const applied = new Set(rows.map((r) => r.filename));
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".sql")).sort();

  let count = 0;
  for (const file of files) {
    if (applied.has(file)) continue;
    console.log(`Applying ${file} to ${ANALYTICS_DB_NAME} ...`);
    await conn.query(await fs.readFile(path.join(dir, file), "utf8"));
    await conn.query("INSERT INTO schema_migrations (filename) VALUES (?)", [file]);
    count += 1;
  }
  console.log(count ? `Done. ${count} migration(s) applied.` : "Analytics database is up to date.");
} catch (error) {
  console.error("Analytics migration failed:", error.sqlMessage || error.message);
  process.exitCode = 1;
} finally {
  await conn.end();
}
