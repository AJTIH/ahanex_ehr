// Builds the REVIEW file of well-known Indian education / registration reference data that the HR masters do not hold yet.
// Usage: node scripts/hr-import/build-indian-masters-review.mjs [--campus <code>] [--force]
// Reads the CHAMS masters (SELECT only), compares the curated lists in src/features/hr-master/import/indian-masters-data.js with them (case, spacing and
// punctuation ignored) and writes database/ops/hr-import/indian-masters.review.csv: one row per MISSING name, action `keep` (change to `skip` to drop it).
// Nothing is written to the database. The file is not personal data. Refuses to overwrite an existing review file without --force.
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { dedupeKey } from "../../src/features/hr-master/import/clean.js";
import { toCsv } from "../../src/features/hr-master/import/csv.js";
import { BOARDS, COURSES_BY_LEVEL, REGISTRATION_COUNCILS, SPECIALIZATIONS, UNIVERSITIES } from "../../src/features/hr-master/import/indian-masters-data.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const file = path.join(root, "database", "ops", "hr-import", "indian-masters.review.csv");
const args = process.argv.slice(2);
const campusCode = args.includes("--campus") ? args[args.indexOf("--campus") + 1] : "TMC";
if (!args.includes("--force") && (await fs.access(file).then(() => true, () => false))) {
  console.error("indian-masters.review.csv already exists (it may hold edits). Use --force to rebuild it.");
  process.exit(1);
}

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4" });
try {
  await conn.query("SET SESSION TRANSACTION READ ONLY");
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  if (!campus) throw new Error(`No campus with code ${campusCode}.`);
  const names = async (table) => (await conn.query(`SELECT name FROM ${table} WHERE campus_id = ?`, [campus.id]))[0].map((r) => r.name);

  const rows = [];
  const summary = {};
  const consider = (kind, parent, candidates, existingKeys) => {
    const seen = new Set(existingKeys);
    for (const name of candidates) {
      const key = dedupeKey(name);
      summary[kind] ??= { curated: 0, exists: 0, added: 0 };
      summary[kind].curated += 1;
      if (seen.has(key)) {
        summary[kind].exists += 1;
        continue;
      }
      seen.add(key);
      summary[kind].added += 1;
      rows.push({ kind, parent, name, action: "keep", note: "" });
    }
  };

  // Courses are unique inside their education level.
  const [levels] = await conn.query("SELECT id, name FROM education_levels WHERE campus_id = ?", [campus.id]);
  const levelByKey = new Map(levels.map((l) => [dedupeKey(l.name), l]));
  for (const [levelName, courses] of Object.entries(COURSES_BY_LEVEL)) {
    const level = levelByKey.get(dedupeKey(levelName));
    if (!level) {
      console.error(`Education level "${levelName}" is not in CHAMS: its ${courses.length} courses are left out of the review file.`);
      continue;
    }
    const [existing] = await conn.query("SELECT name FROM courses WHERE education_level_id = ?", [level.id]);
    consider("course", level.name, courses, existing.map((c) => dedupeKey(c.name)));
  }
  consider("specialization", "", SPECIALIZATIONS, (await names("specializations")).map(dedupeKey));
  consider("university", "", UNIVERSITIES, (await names("universities")).map(dedupeKey));
  consider("board", "", BOARDS, (await names("boards")).map(dedupeKey));
  consider("registration council", "", REGISTRATION_COUNCILS, (await names("registration_councils")).map(dedupeKey));

  await fs.writeFile(file, toCsv(rows, ["kind", "parent", "name", "action", "note"]), "utf8");
  console.log(`wrote ${rows.length} rows to database/ops/hr-import/indian-masters.review.csv`);
  console.table(summary);
} finally {
  await conn.end();
}
