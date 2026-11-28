// Sensitive profile import (STATUTORY + BANK) from the legacy medi_hrm into CHAMS, in ONE process: read legacy READ ONLY, plan IN MEMORY, write CHAMS.
// No plaintext sensitive value is ever written to disk or printed: only counts, codes and em_ids. Default is a DRY RUN: nothing is written without --apply.
// Usage: node scripts/hr-import/load-sensitive.mjs [--dry-run | --apply] [--section statutory|bank|all] [--em-id N] [--limit N] [--campus <code>]
// Needs LEGACY_DB_* and DB_* in .env and the REAL PROFILE_ENCRYPTION_KEY (production key, backed up). Refuses to run with a missing, invalid or
// development key, or with NODE_ENV=test. Design: doc/plan/design-hrm-profile-import-sensitive.md; runbook: doc/plan/runbook-hrm-profile-import-sensitive.md.
// Aadhaar is NOT imported (owner decision 2026-11-22). Files written (no values): sensitive-load-report.csv, sensitive-exceptions.csv, sensitive-conflicts.csv.
import "dotenv/config";
import "./sensitive-hook.mjs";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const WITH_VALUE = ["--section", "--em-id", "--limit", "--campus"];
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
const section = valueOf("--section") ?? "all";

if (process.env.NODE_ENV === "test") fail("Refusing to run with NODE_ENV=test: the import needs the real PROFILE_ENCRYPTION_KEY.");
const { SECTIONS, assertEncryptionReady, balanced, loadSensitive } = await import("./sensitive-load-core.mjs");
const { readLegacyPlans } = await import("./sensitive-legacy.mjs");
const { toCsv } = await import("../../src/features/hr-master/import/csv.js");
if (section !== "all" && !SECTIONS.includes(section)) fail(`--section must be one of: ${SECTIONS.join(", ")}, all.`);
const sections = section === "all" ? SECTIONS : [section];
const campusCode = valueOf("--campus") || "TMC";
const limit = valueOf("--limit") ? Number(valueOf("--limit")) : Infinity;
const privateDir = path.join(root, "database", "ops", "hr-import", "private");

try {
  assertEncryptionReady(); // before anything is read
} catch (error) {
  fail(error.message);
}
if (spawnSync("git", ["check-ignore", "-q", "database/ops/hr-import/private/x.csv"], { cwd: root }).status !== 0) {
  fail("Refusing to run: database/ops/hr-import/private/ is not ignored by git.");
}

let conn;
try {
  const { entries, legacyBanks } = await readLegacyPlans(); // legacy connection is closed again before CHAMS is touched
  const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4" });
  await conn.query("SET time_zone = '+00:00'");
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  if (!campus) throw Object.assign(new Error(`No campus with code ${campusCode}.`), { safe: true });
  console.log(`${apply ? "APPLY" : "DRY RUN"} on database ${DB_NAME}, campus ${campusCode}, sections: ${sections.join(", ")}; legacy employees planned: ${entries.length}`);

  const result = await loadSensitive(conn, entries, { apply, campusId: Number(campus.id), limit, sections, emId: valueOf("--em-id"), legacyBanks });
  await fs.mkdir(privateDir, { recursive: true });
  await fs.writeFile(path.join(privateDir, "sensitive-load-report.csv"), toCsv(result.report, ["em_ids", "person_id", "section", "result", "reason", "fields", "flagged"]), "utf8");
  await fs.writeFile(path.join(privateDir, "sensitive-exceptions.csv"), toCsv(result.exceptions, ["em_id", "code", "field"]), "utf8");
  await fs.writeFile(path.join(privateDir, "sensitive-conflicts.csv"), toCsv(result.conflicts, ["group", "field", "em_id"]), "utf8");

  for (const s of sections) {
    const c = result.counts[s];
    console.log(`${s}: in ${c.total} = ${c.loaded} ${apply ? "loaded" : "to load"} + ${c.skipped} skipped + ${c.rejected} rejected`);
  }
  if (!balanced(result.counts)) console.log("!! DOES NOT BALANCE");
  const codes = {};
  for (const e of result.exceptions) codes[e.code] = (codes[e.code] ?? 0) + 1;
  console.log("exception codes:", codes);
  console.log("duplicate PAN groups (none of the group gets it):", new Set(result.conflicts.map((c) => c.group)).size);
  console.log("unmapped legacy bank ids (id: people):", result.unmappedBanks);
  console.log("field stats (counts only):");
  console.table(result.stats);
} catch (error) {
  // never the message: a database error can quote a value
  console.error(`Failed (${error?.code ?? "error"}).${error?.safe ? ` ${error.message}` : ""}`);
  process.exitCode = 1;
} finally {
  if (conn) await conn.end();
}
