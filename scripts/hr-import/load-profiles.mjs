// Loads the profile import plans (extract-profiles.mjs) into CHAMS: personal details, addresses and languages of the persons that
// load-employees.mjs created. Never connects to the legacy database. Default is a DRY RUN: nothing is written without --apply.
// Usage: node scripts/hr-import/load-profiles.mjs [--dry-run | --apply] [--em-id N] [--limit N] [--campus <code>] [--dir <folder>]
//   --dir  a folder laid out like database/ops/hr-import/ (the integration test uses a temporary one; the git-ignore check is skipped then)
// One transaction PER PERSON; only missing rows are inserted, nothing existing is changed, a row edited in the app is left alone.
// Output is counts only; profile-load-report.csv holds em_ids + codes, profile-conflicts.csv the fields where a rehired person's records differ.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { parseCsv, toCsv } from "../../src/features/hr-master/import/csv.js";
import { balanced, loadProfiles } from "./profile-load-core.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const WITH_VALUE = ["--em-id", "--limit", "--campus", "--dir"];
const KNOWN = new Set(["--dry-run", "--apply", ...WITH_VALUE]);
for (let i = 0; i < args.length; i += 1) {
  if (!KNOWN.has(args[i])) fail(`Unknown or malformed argument "${args[i]}". Write options as "--limit 200" (a space, no "=").`);
  if (WITH_VALUE.includes(args[i])) {
    if (args[i + 1] === undefined || args[i + 1].startsWith("--")) fail(`${args[i]} needs a value.`);
    i += 1;
  }
}
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
for (const flag of ["--limit", "--em-id"]) if (valueOf(flag) !== null && !(Number.isInteger(Number(valueOf(flag))) && Number(valueOf(flag)) > 0)) fail(`${flag} must be a positive whole number.`);
const apply = args.includes("--apply");
if (apply && args.includes("--dry-run")) fail("Choose either --dry-run or --apply, not both.");
const customDir = valueOf("--dir");
const opsDir = customDir ? path.resolve(customDir) : path.join(root, "database", "ops", "hr-import");
const privateDir = path.join(opsDir, "private");
const onlyEmId = valueOf("--em-id");
const limit = valueOf("--limit") ? Number(valueOf("--limit")) : Infinity;
const campusCode = valueOf("--campus") || "TMC";
if (!customDir && spawnSync("git", ["check-ignore", "-q", "database/ops/hr-import/private/x.csv"], { cwd: root }).status !== 0) {
  fail("Refusing to run: database/ops/hr-import/private/ is not ignored by git, and the plans contain personal data.");
}

const all = (await fs.readFile(path.join(privateDir, "profile-plans.jsonl"), "utf8").catch(() => fail("profile-plans.jsonl is missing: run extract-profiles.mjs first.")))
  .split("\n").filter(Boolean).map((line) => JSON.parse(line));
const entries = onlyEmId ? all.filter((e) => String(e.emId) === String(onlyEmId)) : all;

// "merged into N" lines of the master import (e.g. blood group B -> B+): the old id means the row it was folded into.
async function mergedIds(file) {
  const merged = new Map();
  try {
    for (const r of parseCsv(await fs.readFile(path.join(opsDir, file), "utf8"))) {
      const match = /^merged into (\d+)$/.exec(String(r.reason ?? "").trim());
      if (r.result === "skipped" && match) merged.set(Number(r.legacy_id), Number(match[1]));
    }
  } catch {
    // no report: only the ids the masters hold directly are mapped
  }
  return merged;
}
const aliases = { religions: await mergedIds("religions.load-report.csv"), blood_groups: await mergedIds("blood-groups.load-report.csv"), localities: await mergedIds("localities.load-report.csv") };

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4" });
await conn.query("SET time_zone = '+00:00'");
try {
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  if (!campus) throw new Error(`No campus with code ${campusCode}.`);
  console.log(`${apply ? "APPLY" : "DRY RUN"} on database ${DB_NAME}, campus ${campusCode}`);

  const { counts, report, conflicts } = await loadProfiles(conn, entries, { apply, campusId: Number(campus.id), limit, aliases });
  await fs.mkdir(privateDir, { recursive: true });
  await fs.writeFile(path.join(privateDir, "profile-load-report.csv"), toCsv(report, ["em_ids", "person_id", "result", "reason", "issues"]), "utf8");
  await fs.writeFile(path.join(privateDir, "profile-conflicts.csv"), toCsv(conflicts, ["person_id", "field", "em_ids"]), "utf8");
  console.log(`in ${counts.total} = ${counts.loaded} ${apply ? "loaded" : "to load"} + ${counts.unchanged} unchanged + ${counts.skipped} skipped + ${counts.rejected} rejected${balanced(counts) ? "" : "  !! DOES NOT BALANCE"}`);
  console.log(`rehire conflicts to review: ${conflicts.length}`);
} finally {
  await conn.end();
}
