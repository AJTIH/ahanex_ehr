// Loads the reviewed reference data (indian-masters.review.csv, from build-indian-masters-review.mjs) into the HR masters.
// Usage: node scripts/hr-import/load-indian-masters.mjs [--dry-run | --apply] [--campus <code>] [--dir <folder>]
// Default is a DRY RUN: nothing is written without --apply. Insert-only: a name that already exists is never added twice or changed; rows with an
// action other than `keep` are left out. Writes indian-masters.load-report.csv (kind, parent, name, result, reason) next to the review file.
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { parseCsv, toCsv } from "../../src/features/hr-master/import/csv.js";
import { loadIndianMasters } from "./indian-masters-load-core.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const KNOWN = new Set(["--dry-run", "--apply", "--campus", "--dir"]);
for (let i = 0; i < args.length; i += 1) {
  if (!KNOWN.has(args[i])) fail(`Unknown or malformed argument "${args[i]}". Write options as "--campus TMC" (a space, no "=").`);
  if (args[i] === "--campus" || args[i] === "--dir") {
    if (args[i + 1] === undefined || args[i + 1].startsWith("--")) fail(`${args[i]} needs a value.`);
    i += 1;
  }
}
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const apply = args.includes("--apply");
if (apply && args.includes("--dry-run")) fail("Choose either --dry-run or --apply, not both.");
const opsDir = valueOf("--dir") ? path.resolve(valueOf("--dir")) : path.join(root, "database", "ops", "hr-import");
const campusCode = valueOf("--campus") || "TMC";

const rows = parseCsv(await fs.readFile(path.join(opsDir, "indian-masters.review.csv"), "utf8").catch(() => fail("indian-masters.review.csv is missing: run build-indian-masters-review.mjs first.")));

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4" });
await conn.query("SET time_zone = '+00:00'");
try {
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  if (!campus) throw new Error(`No campus with code ${campusCode}.`);
  console.log(`${apply ? "APPLY" : "DRY RUN"} on database ${DB_NAME}, campus ${campusCode}`);
  const { counts, report } = await loadIndianMasters(conn, rows, { apply, campusId: Number(campus.id) });
  await fs.writeFile(path.join(opsDir, "indian-masters.load-report.csv"), toCsv(report, ["kind", "parent", "name", "result", "reason"]), "utf8");
  console.table(counts);
  const total = Object.values(counts).reduce((sum, c) => sum + c.inserted, 0);
  console.log(`${total} ${apply ? "added" : "to add"}`);
} finally {
  await conn.end();
}
