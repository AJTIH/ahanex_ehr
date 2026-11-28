// Read-only check of the list import: what the plans (extract-lists.mjs) say should exist against what CHAMS holds. Counts only.
// Usage: node scripts/hr-import/verify-lists.mjs [--campus <code>] [--dir <folder>]
// Exit code 1 when anything is unexplained: a person the plans say should have rows in a section, with no CHAMS row, and no skipped / rejected
// line for that section in list-load-report.csv (rows dropped by an exception are explained by list-exceptions.csv).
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
const TABLE = { qualifications: "person_qualifications", registrations: "person_registrations", experience: "person_experience", relatives: "person_relatives" };

const plans = (await fs.readFile(path.join(privateDir, "list-plans.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
const explained = new Set(); // `${section}|${emId}`
try {
  for (const r of parseCsv(await fs.readFile(path.join(privateDir, "list-load-report.csv"), "utf8"))) {
    if (r.result === "skipped" || r.result === "rejected") for (const id of String(r.em_ids).split(" ")) explained.add(`${r.section}|${id}`);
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
  for (const r of (await conn.query("SELECT emp_id, person_id FROM employments WHERE campus_id = ?", [campus.id]))[0]) personByEmId.set(Number(r.emp_id), Number(r.person_id));

  const summary = {};
  let unexplained = 0;
  for (const [section, table] of Object.entries(TABLE)) {
    const have = new Set((await conn.query(`SELECT DISTINCT t.person_id FROM ${table} t JOIN persons p ON p.id = t.person_id WHERE p.campus_id = ?`, [campus.id]))[0].map((r) => Number(r.person_id)));
    const wanted = new Set();
    let noPerson = 0;
    for (const plan of plans) {
      if (!(plan[section] ?? []).length) continue;
      const personId = personByEmId.get(Number(plan.emId));
      if (!personId) {
        noPerson += 1;
        continue;
      }
      wanted.add(personId);
      if (!have.has(personId) && !explained.has(`${section}|${plan.emId}`)) unexplained += 1;
    }
    summary[section] = { "people expected": wanted.size, "people with rows": [...wanted].filter((id) => have.has(id)).length, "no CHAMS person": noPerson };
  }
  console.table(summary);
  console.log(`unexplained differences: ${unexplained}`);
  if (unexplained > 0) process.exitCode = 1;
} finally {
  await conn.end();
}
