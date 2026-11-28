// Read-only check of the profile import: what the plans (extract-profiles.mjs) say should exist against what CHAMS holds. Counts only.
// Usage: node scripts/hr-import/verify-profiles.mjs [--campus <code>] [--dir <folder>]
// Exit code 1 when anything is unexplained: a person the plans say should have data, with no CHAMS row, and no line in
// profile-load-report.csv (skipped / rejected) that explains it.
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { parseCsv } from "../../src/features/hr-master/import/csv.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const privateDir = path.join(valueOf("--dir") ? path.resolve(valueOf("--dir")) : path.join(root, "database", "ops", "hr-import"), "private");
const campusCode = valueOf("--campus") || "TMC";

const plans = (await fs.readFile(path.join(privateDir, "profile-plans.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
const explained = new Set();
try {
  for (const r of parseCsv(await fs.readFile(path.join(privateDir, "profile-load-report.csv"), "utf8"))) {
    if (r.result === "skipped" || r.result === "rejected") for (const id of String(r.em_ids).split(" ")) explained.add(id);
  }
} catch {
  // no report yet: nothing is explained
}

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4" });
await conn.query("SET SESSION TRANSACTION READ ONLY");
try {
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  if (!campus) throw new Error(`No campus with code ${campusCode}.`);
  const personByEmId = new Map();
  const [employments] = await conn.query("SELECT emp_id, person_id FROM employments WHERE campus_id = ?", [campus.id]);
  for (const r of employments) personByEmId.set(Number(r.emp_id), Number(r.person_id));

  const have = async (sql) => new Set((await conn.query(sql, [campus.id]))[0].map((r) => `${r.person_id}${r.k ? `|${r.k}` : ""}`));
  const profiles = await have("SELECT pp.person_id, '' AS k FROM person_profiles pp JOIN persons p ON p.id = pp.person_id WHERE p.campus_id = ?");
  const addresses = await have("SELECT pa.person_id, pa.kind AS k FROM person_addresses pa JOIN persons p ON p.id = pa.person_id WHERE p.campus_id = ?");
  const languages = await have("SELECT pl.person_id, pl.language_code AS k FROM person_languages pl JOIN persons p ON p.id = pl.person_id WHERE p.campus_id = ?");

  const sections = { profile: { expected: 0, found: 0 }, addresses: { expected: 0, found: 0 }, languages: { expected: 0, found: 0 } };
  let noPerson = 0;
  let unexplained = 0;
  const seen = new Set(); // one person (several legacy ids) is counted once per row kind
  for (const plan of plans) {
    const personId = personByEmId.get(Number(plan.emId));
    if (!personId) {
      noPerson += 1;
      continue;
    }
    const wanted = [];
    if (Object.values(plan.profile).some((v) => v !== null)) wanted.push(["profile", `${personId}`, profiles]);
    for (const a of plan.addresses) wanted.push(["addresses", `${personId}|${a.kind}`, addresses]);
    for (const l of plan.languages) wanted.push(["languages", `${personId}|${l.language}`, languages]);
    for (const [section, key, found] of wanted) {
      if (seen.has(`${section}${key}`)) continue;
      seen.add(`${section}${key}`);
      sections[section].expected += 1;
      if (found.has(key)) sections[section].found += 1;
      else if (!explained.has(String(plan.emId))) unexplained += 1;
    }
  }

  console.log(`plans: ${plans.length}; legacy employees with no CHAMS person: ${noPerson}`);
  console.table(sections);
  console.log(`unexplained differences: ${unexplained}`);
  if (unexplained > 0) process.exitCode = 1;
} finally {
  await conn.end();
}
