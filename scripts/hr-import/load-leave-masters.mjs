// Loads the leave / attendance master plans (extract-leave-masters.mjs) into CHAMS: leave types, shifts, holidays and the department shift matrix.
// Never connects to the legacy database. Default is a DRY RUN: nothing is written without --apply.
// Usage: node scripts/hr-import/load-leave-masters.mjs [--dry-run | --apply] [--master leave_types|shifts|holidays|department_shifts|all] [--limit N] [--campus <code>] [--dir <folder>]
//   --dir  a folder laid out like database/ops/hr-import/ (the integration test uses a temporary one; the git-ignore check is skipped then)
// One transaction PER MASTER (the matrix: per department). Idempotent through legacy_id. The department matrix reads structure-map.csv (load-structure.mjs):
// a legacy section maps to its child department when the structure import matched it, otherwise the legacy department; rows matching neither are listed.
// Output is counts only; leave-master-load-report.csv holds legacy ids + codes.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { parseCsv, toCsv } from "../../src/features/hr-master/import/csv.js";
import { UNMAPPED_COLUMNS, buildDepartmentMap } from "../../src/features/leave-attendance-import/leave-master-plan.js";
import { MASTERS, balanced, loadLeaveMasters } from "./leave-masters-load-core.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const WITH_VALUE = ["--master", "--limit", "--campus", "--dir"];
const KNOWN = new Set(["--dry-run", "--apply", ...WITH_VALUE]);
for (let i = 0; i < args.length; i += 1) {
  if (!KNOWN.has(args[i])) fail(`Unknown or malformed argument "${args[i]}". Write options as "--limit 20" (a space, no "=").`);
  if (WITH_VALUE.includes(args[i])) {
    if (args[i + 1] === undefined || args[i + 1].startsWith("--")) fail(`${args[i]} needs a value.`);
    i += 1;
  }
}
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
if (valueOf("--limit") !== null && !(Number.isInteger(Number(valueOf("--limit"))) && Number(valueOf("--limit")) > 0)) fail("--limit must be a positive whole number.");
const apply = args.includes("--apply");
if (apply && args.includes("--dry-run")) fail("Choose either --dry-run or --apply, not both.");
const master = valueOf("--master") ?? "all";
if (master !== "all" && !MASTERS.includes(master)) fail(`--master must be one of: ${MASTERS.join(", ")}, all.`);
const masters = master === "all" ? MASTERS : [master];
const customDir = valueOf("--dir");
const opsDir = customDir ? path.resolve(customDir) : path.join(root, "database", "ops", "hr-import");
const privateDir = path.join(opsDir, "private");
const limit = valueOf("--limit") ? Number(valueOf("--limit")) : Infinity;
const campusCode = valueOf("--campus") || "TMC";
if (!customDir && spawnSync("git", ["check-ignore", "-q", "database/ops/hr-import/private/x.csv"], { cwd: root }).status !== 0) {
  fail("Refusing to run: database/ops/hr-import/private/ is not ignored by git.");
}

const plans = (await fs.readFile(path.join(privateDir, "leave-master-plans.jsonl"), "utf8").catch(() => fail("leave-master-plans.jsonl is missing: run extract-leave-masters.mjs first.")))
  .split("\n").filter(Boolean).map((line) => JSON.parse(line));

let departmentMap = new Map();
if (masters.includes("department_shifts")) {
  const structure = await fs.readFile(path.join(opsDir, "structure-map.csv"), "utf8").catch(() => null);
  if (structure === null) fail("structure-map.csv is missing: run load-structure.mjs --apply first (the department matrix needs it), or use --master with another master.");
  departmentMap = buildDepartmentMap(parseCsv(structure));
}

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4" });
await conn.query("SET time_zone = '+00:00'");
try {
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  if (!campus) throw new Error(`No campus with code ${campusCode}.`);
  console.log(`${apply ? "APPLY" : "DRY RUN"} on database ${DB_NAME}, campus ${campusCode}, masters: ${masters.join(", ")}`);

  const { counts, report, created } = await loadLeaveMasters(conn, plans, { apply, campusId: Number(campus.id), limit, masters, departmentMap });
  await fs.mkdir(privateDir, { recursive: true });
  await fs.writeFile(path.join(privateDir, "leave-master-load-report.csv"), toCsv(report, ["master", "legacy_id", "chams_id", "code", "result", "reason", "issues", "detail"]), "utf8");
  for (const m of masters) {
    const c = counts[m];
    console.log(`${m}: in ${c.total} = ${c.loaded} ${apply ? "loaded" : "to load"} + ${c.skipped} skipped + ${c.rejected} rejected (${c.rows} rows)`);
  }
  if (created.length) console.log(`leave types with no CHAMS equivalent, created INACTIVE for HR to review: ${created.length} (codes in the report)`);
  console.log("legacy columns with no CHAMS column (not imported):");
  for (const m of masters) console.log(`  ${m}: ${UNMAPPED_COLUMNS[m].join("; ")}`);
  if (!balanced(counts)) console.log("!! DOES NOT BALANCE");
} finally {
  await conn.end();
}
