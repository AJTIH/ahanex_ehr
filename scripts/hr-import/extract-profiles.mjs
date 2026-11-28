// Read-only extraction of the personal, contact and language data of every legacy employee (medi_hrm, PRODUCTION) into per-person PLANS.
// Usage: node scripts/hr-import/extract-profiles.mjs
// Needs LEGACY_DB_* in .env (a read-only account). Safety: every statement passes assertSelectOnly(), the session is READ ONLY, the statements
// are fixed text in src/features/profile/import/profile-queries.js. The output holds PERSONAL DATA, so it goes only to
// database/ops/hr-import/private/ and the script refuses to run unless that folder is ignored by git. Console output is counts only.
//   writes:  profile-plans.jsonl       one { emId, updatedAt, profile, addresses, languages, issues } per legacy employee
//            profile-exceptions.csv    em_id, code, field   (what HR should look at; no values)
import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { assertSelectOnly } from "../../src/features/hr-master/import/sql-guard.js";
import { toCsv } from "../../src/features/hr-master/import/csv.js";
import { PROFILE_LANGUAGES_SQL, PROFILE_MASTER_SQL, SALUTATION_SQL } from "../../src/features/profile/import/profile-queries.js";
import { planLanguages, planProfile } from "../../src/features/profile/import/profile-plan.js";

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

try {
  await conn.query("SET SESSION TRANSACTION READ ONLY"); // fixed text, not a request value
  await fs.mkdir(outDir, { recursive: true });

  const master = await select(PROFILE_MASTER_SQL);
  const salutationGender = new Map((await select(SALUTATION_SQL)).map((r) => [Number(r.sa_code), r.sal_gender]));
  const languageRows = new Map();
  for (const r of await select(PROFILE_LANGUAGES_SQL)) {
    const key = String(r.em_id);
    if (!languageRows.has(key)) languageRows.set(key, []);
    languageRows.get(key).push(r);
  }

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const lines = [];
  const exceptions = [];
  const perIssue = {};
  let withLanguages = 0;
  for (const row of master) {
    const plan = planProfile(row, salutationGender, today);
    // Several legacy rows for one person (79 in the snapshot): OR-merge them into one set of flags.
    const merged = new Map();
    for (const l of (languageRows.get(String(row.em_id)) ?? []).flatMap(planLanguages)) {
      const cur = merged.get(l.language) ?? { language: l.language, canRead: false, canWrite: false, canSpeak: false };
      merged.set(l.language, { language: l.language, canRead: cur.canRead || l.canRead, canWrite: cur.canWrite || l.canWrite, canSpeak: cur.canSpeak || l.canSpeak });
    }
    const languages = [...merged.values()];
    if (languages.length) withLanguages += 1;
    for (const issue of plan.issues) {
      perIssue[issue.code] = (perIssue[issue.code] ?? 0) + 1;
      exceptions.push({ em_id: plan.emId, code: issue.code, field: issue.field ?? "" });
    }
    lines.push(JSON.stringify({ ...plan, languages }));
  }

  await fs.writeFile(path.join(outDir, "profile-plans.jsonl"), `${lines.join("\n")}\n`, "utf8");
  await fs.writeFile(path.join(outDir, "profile-exceptions.csv"), toCsv(exceptions, ["em_id", "code", "field"]), "utf8");

  // Counts only: no names, dates of birth, phone numbers or addresses are printed.
  console.log(`people in the source: ${master.length}; with at least one language: ${withLanguages}; exceptions: ${exceptions.length}`);
  console.log("issues:", perIssue);
} finally {
  await conn.end();
}
