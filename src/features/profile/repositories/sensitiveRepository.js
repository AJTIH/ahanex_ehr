import "server-only";
import { db } from "@/lib/db/mysql";

// person_statutory / person_bank (migration 0050). SQL only, named columns, `conn` last; who may read or write is decided by
// statutoryService / bankService. The encrypted columns (*_enc) are read ONLY by the one-column reads a Reveal uses; the
// section reads return flags and last-four characters, never a ciphertext or a hash. Column names in SQL come from the
// whitelists below, never from a caller: an unknown name is a programming error and throws before any SQL runs.

const STATUTORY_WRITABLE = new Set([
  "pan_enc", "pan_last4", "pan_hash",
  "aadhaar_enc", "aadhaar_last4", "aadhaar_hash",
  "passport_enc", "passport_last4",
  "licence_enc", "licence_last4",
  "pf_status", "pf_no_enc", "pf_no_last4",
  "uan_enc", "uan_last4",
  "esi_status", "esi_no_enc", "esi_no_last4",
  "nps_status", "nps_no_enc", "nps_no_last4",
  "lwf_status", "lwf_no_enc", "lwf_no_last4",
]);
const STATUTORY_ENCRYPTED = new Set(["pan_enc", "aadhaar_enc", "passport_enc", "licence_enc", "pf_no_enc", "uan_enc", "esi_no_enc", "nps_no_enc", "lwf_no_enc"]);
const HASH_COLUMN = { pan: "pan_hash", aadhaar: "aadhaar_hash" };
const BANK_WRITABLE = new Set(["bank_id", "branch", "account_no_enc", "account_no_last4", "ifsc", "salary_type"]);

function known(allowed, columns) {
  const names = Object.keys(columns);
  for (const name of names) if (!allowed.has(name)) throw new Error(`Unknown sensitive column: ${name}`);
  if (!names.length) throw new Error("No sensitive column to write.");
  return names;
}

// One row per person (PRIMARY KEY person_id): insert it with the given columns, or change only those columns of the existing row.
// Only for a table whose ONLY unique key is the primary key (person_bank): see insertStatutory for why person_statutory is not upserted.
async function upsert(table, allowed, personId, columns, userId, conn) {
  const names = known(allowed, columns);
  const values = names.map((name) => columns[name] ?? null);
  const placeholders = names.map(() => "?").join(", ");
  const updates = names.map((name) => `${name} = VALUES(${name})`).join(", ");
  await conn.execute(
    `INSERT INTO ${table} (person_id, ${names.join(", ")}, created_by, updated_by) VALUES (?, ${placeholders}, ?, ?)
     ON DUPLICATE KEY UPDATE ${updates}, updated_by = VALUES(updated_by)`,
    [personId, ...values, userId ?? null, userId ?? null],
  );
}

// ---- Statutory ----

// The section as the page and the save diff see it: status flags and last-four characters only (no *_enc, no *_hash).
export async function getStatutory(personId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT person_id, pan_last4, aadhaar_last4, passport_last4, licence_last4,
            pf_status, pf_no_last4, uan_last4, esi_status, esi_no_last4, nps_status, nps_no_last4, lwf_status, lwf_no_last4
       FROM person_statutory WHERE person_id = ? LIMIT 1`,
    [personId],
  );
  return rows[0] ?? null;
}

// The one encrypted column a Reveal needs (null when nothing is stored).
export async function getStatutoryField(personId, column, conn = db) {
  if (!STATUTORY_ENCRYPTED.has(column)) throw new Error(`Unknown sensitive column: ${column}`);
  const [rows] = await conn.execute(`SELECT ${column} AS value FROM person_statutory WHERE person_id = ? LIMIT 1`, [personId]);
  return rows[0]?.value ?? null;
}

// The person (other than `personId`) who already holds this PAN / Aadhaar hash, or null. Every row counts, whatever the
// person's status: a deactivated person's number still blocks. Used only for duplicate detection, never as a search.
export async function findStatutoryHashOwner(kind, hash, personId, conn = db) {
  const column = HASH_COLUMN[kind];
  if (!column) throw new Error(`Unknown hash kind: ${kind}`);
  const [rows] = await conn.execute(`SELECT person_id FROM person_statutory WHERE ${column} = ? AND person_id <> ? LIMIT 1`, [hash, personId]);
  return rows[0] ? Number(rows[0].person_id) : null;
}

// person_statutory has UNIQUE pan_hash / aadhaar_hash besides its primary key, so it is NEVER written with
// INSERT ... ON DUPLICATE KEY UPDATE: a new row colliding on a hash would silently UPDATE the OTHER person's row that holds it.
// A plain INSERT (no row yet) or a plain UPDATE of this person's row raises ER_DUP_ENTRY on a hash collision instead.
export async function insertStatutory(personId, columns, userId, conn = db) {
  const names = known(STATUTORY_WRITABLE, columns);
  await conn.execute(
    `INSERT INTO person_statutory (person_id, ${names.join(", ")}, created_by, updated_by) VALUES (?, ${names.map(() => "?").join(", ")}, ?, ?)`,
    [personId, ...names.map((name) => columns[name] ?? null), userId ?? null, userId ?? null],
  );
}

// Changes only the given columns of this person's existing row. Returns the number of rows matched (1, or 0 if there is no row).
export async function updateStatutory(personId, columns, userId, conn = db) {
  const names = known(STATUTORY_WRITABLE, columns);
  const [result] = await conn.execute(
    `UPDATE person_statutory SET ${names.map((name) => `${name} = ?`).join(", ")}, updated_by = ? WHERE person_id = ?`,
    [...names.map((name) => columns[name] ?? null), userId ?? null, personId],
  );
  return result?.affectedRows ?? 0;
}

// ---- Bank ----

// The section without the encrypted account number.
export async function getBank(personId, conn = db) {
  const [rows] = await conn.execute("SELECT person_id, bank_id, branch, account_no_last4, ifsc, salary_type FROM person_bank WHERE person_id = ? LIMIT 1", [personId]);
  return rows[0] ?? null;
}

export async function getBankAccountNo(personId, conn = db) {
  const [rows] = await conn.execute("SELECT account_no_enc AS value FROM person_bank WHERE person_id = ? LIMIT 1", [personId]);
  return rows[0]?.value ?? null;
}

export async function upsertBank(personId, columns, userId, conn = db) {
  await upsert("person_bank", BANK_WRITABLE, personId, columns, userId, conn);
}
