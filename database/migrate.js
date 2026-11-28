// Applies database/migrations/*.sql in filename order and records them in schema_migrations.
// Usage: npm run db:migrate. Applied files are never re-run or edited (migration-standard.md).
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");
const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;

const conn = await mysql.createConnection({
  host: DB_HOST,
  port: Number(DB_PORT || 3306),
  user: DB_USER,
  password: DB_PASSWORD,
  multipleStatements: true,
});

try {
  // Stored instants are UTC (rule 10) whatever the MySQL server's own time zone is.
  await conn.query("SET time_zone = '+00:00'");
  await conn.query(
    `CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
  );
  await conn.query(`USE \`${DB_NAME}\``);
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
    const sql = await fs.readFile(path.join(dir, file), "utf8");
    console.log(`Applying ${file} ...`);
    await conn.query(sql); // DDL auto-commits; a failure stops the run so it can be fixed
    await conn.query("INSERT INTO schema_migrations (filename) VALUES (?)", [file]);
    count += 1;
  }
  console.log(count ? `Done. ${count} migration(s) applied.` : "Database is up to date.");
} catch (error) {
  console.error("Migration failed:", error.sqlMessage || error.message);
  process.exitCode = 1;
} finally {
  await conn.end();
}
