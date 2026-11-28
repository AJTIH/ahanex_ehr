// Read-only reader of the legacy medi_hrm (PRODUCTION) for the sensitive import: returns plans IN MEMORY. Every statement passes assertSelectOnly(),
// the session is READ ONLY, the statements are fixed text (src/features/profile/import/sensitive-queries.js). Aadhaar, NPS, LWF, licence and
// the bank branch are never selected. Nothing read here is printed or written to disk by this module.
import mysql from "mysql2/promise";
import { assertSelectOnly } from "../../src/features/hr-master/import/sql-guard.js";
import { BANK_SQL, PERSONAL_COLUMNS_SQL, PFESI_COLUMNS_SQL, personalQuery, pfesiQuery } from "../../src/features/profile/import/sensitive-queries.js";
import { planSensitive } from "../../src/features/profile/import/sensitive-plan.js";

// -> { entries: planSensitive output per legacy employee, legacyBanks: hrm_bank rows }
export async function readLegacyPlans(env = process.env) {
  const { LEGACY_DB_HOST, LEGACY_DB_PORT, LEGACY_DB_USER, LEGACY_DB_PASSWORD, LEGACY_DB_NAME } = env;
  if (!LEGACY_DB_HOST || !LEGACY_DB_USER || !LEGACY_DB_PASSWORD) throw Object.assign(new Error("Set LEGACY_DB_HOST, LEGACY_DB_USER and LEGACY_DB_PASSWORD (and LEGACY_DB_NAME) in .env first."), { safe: true });
  const conn = await mysql.createConnection({ host: LEGACY_DB_HOST, port: Number(LEGACY_DB_PORT || 3306), user: LEGACY_DB_USER, password: LEGACY_DB_PASSWORD, database: LEGACY_DB_NAME || "medi_hrm", charset: "utf8mb4" });
  const select = async (sql) => {
    assertSelectOnly(sql);
    const [rows] = await conn.query(sql);
    return rows;
  };
  try {
    await conn.query("SET SESSION TRANSACTION READ ONLY"); // fixed text, not a request value
    const personalCols = (await select(PERSONAL_COLUMNS_SQL)).map((r) => r.Field);
    const pfesiCols = (await select(PFESI_COLUMNS_SQL)).map((r) => r.Field);
    const personalRows = await select(personalQuery(personalCols).sql);
    const pfesiRows = await select(pfesiQuery(pfesiCols).sql);
    const legacyBanks = await select(BANK_SQL);

    const personalByEm = new Map();
    for (const r of personalRows) personalByEm.set(Number(r.em_id), r);
    const pfesiByEm = new Map();
    for (const r of pfesiRows) (pfesiByEm.get(Number(r.em_id)) ?? pfesiByEm.set(Number(r.em_id), []).get(Number(r.em_id))).push(r);
    const emIds = [...new Set([...personalByEm.keys(), ...pfesiByEm.keys()])].filter((id) => Number.isInteger(id) && id > 0).sort((a, b) => a - b);
    const entries = emIds.map((emId) => planSensitive(emId, personalByEm.get(emId), pfesiByEm.get(emId) ?? []));
    return { entries, legacyBanks };
  } finally {
    await conn.end();
  }
}
