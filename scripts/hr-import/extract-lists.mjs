// Read-only extraction of the qualifications, registrations, experience and relatives of every legacy employee (medi_hrm, PRODUCTION) into per-person PLANS.
// Usage: node scripts/hr-import/extract-lists.mjs
// Needs LEGACY_DB_* in .env (a read-only account). Safety: every statement passes assertSelectOnly(), the session is READ ONLY, the statements are fixed text in
// src/features/profile/import/list-queries.js (the salary column is never selected). The output holds PERSONAL DATA, so it goes only to
// database/ops/hr-import/private/ and the script refuses to run unless that folder is ignored by git. Console output is counts only.
//   writes:  list-plans.jsonl       one { emId, qualifications, registrations, experience, relatives, issues } per legacy employee that has at least one row
//            list-exceptions.csv    em_id, section, code   (what HR should look at; no values)
import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { assertSelectOnly } from "../../src/features/hr-master/import/sql-guard.js";
import { toCsv } from "../../src/features/hr-master/import/csv.js";
import { EXPERIENCE_SQL, QUALIFICATION_SQL, RELATIVE_SQL } from "../../src/features/profile/import/list-queries.js";
import { planExperience, planQualifications, planRegistrations, planRelatives } from "../../src/features/profile/import/list-plan.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = path.join(root, "database", "ops", "hr-import", "private");
const { LEGACY_DB_HOST, LEGACY_DB_PORT, LEGACY_DB_USER, LEGACY_DB_PASSWORD, LEGACY_DB_NAME } = process.env;
if (!LEGACY_DB_HOST || !LEGACY_DB_USER || !LEGACY_DB_PASSWORD) {
  console.error("Set LEGACY_DB_HOST, LEGACY_DB_USER and LEGACY_DB_PASSWORD (and LEGACY_DB_NAME) in .env first.");
  process.exit(1);
}
if (spawnSync("git", ["check-ignore", "-q", "database/ops/hr-import/private/x.csv"], { cwd: root }).status !== 0) {
  console.error("Refusing to run: database/ops/hr-import/private/ is not ignored by git, and the output contains personal data.");
  process.exit(1);
}

const conn = await mysql.createConnection({
  host: LEGACY_DB_HOST,
  port: Number(LEGACY_DB_PORT || 3306),
  user: LEGACY_DB_USER,
  password: LEGACY_DB_PASSWORD,
  database: LEGACY_DB_NAME || "medi_hrm",
  charset: "utf8mb4",
});
async function select(sql) {
  assertSelectOnly(sql);
  const [rows] = await conn.query(sql);
  return rows;
}
const groupByEmId = (rows) => {
  const out = new Map();
  for (const row of rows) {
    const key = Number(row.em_id);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(row);
  }
  return out;
};

try {
  await conn.query("SET SESSION TRANSACTION READ ONLY"); // fixed text, not a request value
  await fs.mkdir(outDir, { recursive: true });

  const qual = groupByEmId(await select(QUALIFICATION_SQL));
  const exp = groupByEmId(await select(EXPERIENCE_SQL));
  const rel = groupByEmId(await select(RELATIVE_SQL));
  const thisYear = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric" }).format(new Date()));

  const lines = [];
  const exceptions = [];
  const perIssue = {};
  const rowTotals = { qualifications: 0, registrations: 0, experience: 0, relatives: 0 };
  for (const emId of [...new Set([...qual.keys(), ...exp.keys(), ...rel.keys()])].sort((a, b) => a - b)) {
    const q = planQualifications(qual.get(emId) ?? [], thisYear);
    const r = planRegistrations(qual.get(emId) ?? []);
    const x = planExperience(exp.get(emId) ?? []);
    const l = planRelatives(rel.get(emId) ?? []);
    const issues = [...q.issues, ...r.issues, ...x.issues, ...l.issues];
    for (const i of issues) {
      perIssue[i.code] = (perIssue[i.code] ?? 0) + 1;
      exceptions.push({ em_id: emId, section: i.field, code: i.code });
    }
    rowTotals.qualifications += q.qualifications.length;
    rowTotals.registrations += r.registrations.length;
    rowTotals.experience += x.experience.length;
    rowTotals.relatives += l.relatives.length;
    lines.push(JSON.stringify({ emId, qualifications: q.qualifications, registrations: r.registrations, experience: x.experience, relatives: l.relatives, issues }));
  }

  await fs.writeFile(path.join(outDir, "list-plans.jsonl"), `${lines.join("\n")}\n`, "utf8");
  await fs.writeFile(path.join(outDir, "list-exceptions.csv"), toCsv(exceptions, ["em_id", "section", "code"]), "utf8");

  // Counts only: no names, numbers, MRDs or institutions are printed.
  console.log(`legacy employees with at least one row: ${lines.length}; exceptions: ${exceptions.length}`);
  console.log("planned rows:", rowTotals);
  console.log("issues:", perIssue);
} finally {
  await conn.end();
}
