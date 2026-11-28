// Read-only extraction of the registration lookup lists from the legacy InteliQo database (medi_hrm, PRODUCTION).
// Writes one review CSV per master plus summary.csv into database/ops/hr-import/. It never writes to any database.
// Usage: node scripts/hr-import/extract.mjs [--master <key>] [--force]
// It REFUSES to overwrite a review file that already exists (the owner may have edited it) unless --force is given.
// With --master, the parents of that list are not re-cascaded from its children: run the whole extraction for that.
// Needs LEGACY_DB_HOST / LEGACY_DB_PORT / LEGACY_DB_USER / LEGACY_DB_PASSWORD / LEGACY_DB_NAME in .env (a read-only account).
// Safety: every statement passes assertSelectOnly(), the session is READ ONLY, and identifiers come only from legacy-map.js.
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { assertSelectOnly } from "../../src/features/hr-master/import/sql-guard.js";
import { LEGACY_MAP, LOAD_ORDER, SPECIALIZATION_CANDIDATES } from "../../src/features/hr-master/import/legacy-map.js";
import { REVIEW_COLUMNS, buildReviewRows, cascadeParents, summarize } from "../../src/features/hr-master/import/review.js";
import { toCsv } from "../../src/features/hr-master/import/csv.js";

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "database", "ops", "hr-import");
const { LEGACY_DB_HOST, LEGACY_DB_PORT, LEGACY_DB_USER, LEGACY_DB_PASSWORD, LEGACY_DB_NAME } = process.env;
if (!LEGACY_DB_HOST || !LEGACY_DB_USER || !LEGACY_DB_PASSWORD) {
  console.error("Set LEGACY_DB_HOST, LEGACY_DB_USER and LEGACY_DB_PASSWORD (and LEGACY_DB_NAME) in .env first.");
  process.exit(1);
}

const wanted = process.argv.includes("--master") ? process.argv[process.argv.indexOf("--master") + 1] : null;
if (wanted && !Object.hasOwn(LEGACY_MAP, wanted)) {
  console.error(`Unknown master "${wanted}". Known: ${LOAD_ORDER.join(", ")}`);
  process.exit(1);
}

const force = process.argv.includes("--force");
{
  const keys = wanted ? [wanted] : LOAD_ORDER;
  const existing = [];
  for (const key of keys) {
    try {
      await fs.access(path.join(outDir, `${key}.review.csv`));
      existing.push(key);
    } catch {
      // not there yet: fine
    }
  }
  if (existing.length && !force) {
    console.error(`These review files already exist and may hold your edits: ${existing.join(", ")}.
Re-run with --force to overwrite them (or move them away first).`);
    process.exit(1);
  }
  if (wanted && LEGACY_MAP[wanted].parentKey) console.warn(`Note: --master ${wanted} does not re-run the parent cascade; run the whole extraction if parents must follow their kept children.`);
}

const ident = (value) => {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error(`Unsafe identifier: ${value}`);
  return `\`${value}\``;
};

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

async function usageCounts(usage) {
  const counts = new Map();
  for (const { table, column } of usage) {
    const rows = await select(`SELECT ${ident(column)} AS ref, COUNT(*) AS n FROM ${ident(table)} WHERE ${ident(column)} IS NOT NULL GROUP BY ${ident(column)}`);
    for (const row of rows) counts.set(String(row.ref), (counts.get(String(row.ref)) ?? 0) + Number(row.n));
  }
  return counts;
}

// The legacy system has two specialization lists; use the one that contains every id the employees reference.
async function chooseSpecializationSource(usage) {
  const refs = new Set((await usageCounts(usage)).keys());
  const scored = [];
  for (const candidate of SPECIALIZATION_CANDIDATES) {
    const ids = new Set((await select(`SELECT ${ident(candidate.idCol)} AS id FROM ${ident(candidate.table)}`)).map((row) => String(row.id)));
    const missing = [...refs].filter((ref) => !ids.has(ref)).length;
    scored.push({ ...candidate, rows: ids.size, missing });
  }
  console.log("specializations: referenced ids", refs.size, "|", scored.map((s) => `${s.table}: ${s.rows} rows, ${s.missing} referenced ids missing`).join(" | "));
  const complete = scored.filter((s) => s.missing === 0).sort((a, b) => a.rows - b.rows);
  return { source: complete[0] ?? null, scored };
}

try {
  await conn.query("SET SESSION TRANSACTION READ ONLY"); // fixed text, not a request value
  await fs.mkdir(outDir, { recursive: true });
  const results = {}; // key -> { reviewRows, source }
  for (const key of LOAD_ORDER) {
    if (wanted && wanted !== key) continue;
    let map = LEGACY_MAP[key];
    let note = "";
    if (key === "specializations") {
      const { source, scored } = await chooseSpecializationSource(map.usage);
      if (!source) {
        console.error("specializations: neither legacy list contains every referenced id; the owner must decide. Skipped.", scored);
        continue;
      }
      map = { ...map, table: source.table, idCol: source.idCol, nameCol: source.nameCol };
      note = source.table;
    }
    const columns = [`${ident(map.idCol)} AS id`, `${ident(map.nameCol)} AS name`];
    if (map.parentCol) columns.push(`${ident(map.parentCol)} AS parent_id`);
    if (map.extraCol) columns.push(`${ident(map.extraCol)} AS extra`);
    const legacy = (await select(`SELECT ${columns.join(", ")} FROM ${ident(map.table)} ORDER BY ${ident(map.idCol)}`)).map((row) => ({
      id: row.id,
      name: row.name,
      parentId: row.parent_id ?? null,
      extra: row.extra ?? "",
    }));
    const usage = await usageCounts(map.usage);
    results[key] = { reviewRows: buildReviewRows(legacy, usage, { hasUsage: map.usage.length > 0 }), source: note || map.table };
  }
  // A kept child needs its parent: walk from the deepest level up (localities -> districts -> states -> nationalities).
  for (const key of [...LOAD_ORDER].reverse()) {
    const parentKey = LEGACY_MAP[key].parentKey;
    if (results[key] && parentKey && results[parentKey]) results[parentKey].reviewRows = cascadeParents(results[parentKey].reviewRows, results[key].reviewRows);
  }
  const summary = [];
  for (const [key, { reviewRows, source }] of Object.entries(results)) {
    await fs.writeFile(path.join(outDir, `${key}.review.csv`), toCsv(reviewRows, REVIEW_COLUMNS), "utf8");
    summary.push(summarize(key, reviewRows, { source }));
    console.log(`${key}: ${reviewRows.length} rows -> ${key}.review.csv`);
  }
  const summaryColumns = ["master", "source", "rows", "used", "keep", "merge", "review", "drop", "with_issues"];
  await fs.writeFile(path.join(outDir, "summary.csv"), toCsv(summary, summaryColumns), "utf8");
  console.table(summary);
} finally {
  await conn.end();
}
