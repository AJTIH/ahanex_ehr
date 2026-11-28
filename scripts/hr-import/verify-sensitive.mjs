// Read-only check of the sensitive import: re-derives the expected rows from the legacy data IN MEMORY (nothing is written to disk) and compares
// them with CHAMS. Counts only: people expected / with a row / unexplained, and for a random sample of imported rows per section how many
// decrypt and hash-match (never a value). Usage: node scripts/hr-import/verify-sensitive.mjs [--section statutory|bank|all] [--sample N] [--campus <code>]
// Exit code 1 when anything is unexplained or a sampled row does not match. Needs the same production PROFILE_ENCRYPTION_KEY as the import.
import "dotenv/config";
import "./sensitive-hook.mjs";
import mysql from "mysql2/promise";

const args = process.argv.slice(2);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
if (process.env.NODE_ENV === "test") fail("Refusing to run with NODE_ENV=test.");
const { SECTIONS, assertEncryptionReady, verifySensitive } = await import("./sensitive-load-core.mjs");
const { readLegacyPlans } = await import("./sensitive-legacy.mjs");
const section = valueOf("--section") ?? "all";
if (section !== "all" && !SECTIONS.includes(section)) fail(`--section must be one of: ${SECTIONS.join(", ")}, all.`);
const sample = valueOf("--sample") ? Number(valueOf("--sample")) : 20;
if (!Number.isInteger(sample) || sample < 0) fail("--sample must be a whole number.");
const campusCode = valueOf("--campus") || "TMC";
try {
  assertEncryptionReady();
} catch (error) {
  fail(error.message);
}

let conn;
try {
  const { entries, legacyBanks } = await readLegacyPlans();
  const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4" });
  await conn.query("SET SESSION TRANSACTION READ ONLY");
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  if (!campus) throw Object.assign(new Error(`No campus with code ${campusCode}.`), { safe: true });
  const { summary, unexplained, mismatches } = await verifySensitive(conn, entries, { campusId: Number(campus.id), legacyBanks, sections: section === "all" ? SECTIONS : [section], sample });
  console.table(summary);
  console.log(`unexplained differences: ${unexplained}; sample mismatches: ${mismatches}`);
  if (unexplained > 0 || mismatches > 0) process.exitCode = 1;
} catch (error) {
  console.error(`Failed (${error?.code ?? "error"}).${error?.safe ? ` ${error.message}` : ""}`);
  process.exitCode = 1;
} finally {
  if (conn) await conn.end();
}
