import "server-only";
import { db } from "@/lib/db/mysql";

// person_documents (migration 0051). SQL only: who may see or change a row, the 50-document bound and the audit are the service's job.
// Every read and write is bound to the person: a row of another person is simply "not found". The file's bytes, name and size live in
// the file engine (stored_files); this table only says which file belongs to which person and what kind of document it is.

const ISO = (column) => `CONCAT(DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%s.'), LPAD(FLOOR(MICROSECOND(${column}) / 1000), 3, '0'), 'Z')`;
const COLUMNS = `id, person_id, kind, file_id, title, note, is_photo, is_active, ${ISO("created_at")} AS created_at`;

const rowOf = (row) => ({
  id: Number(row.id),
  personId: Number(row.person_id),
  kind: row.kind,
  fileId: Number(row.file_id),
  title: row.title ?? null,
  note: row.note ?? null,
  isPhoto: Boolean(Number(row.is_photo)),
  isActive: Boolean(Number(row.is_active)),
  createdAt: row.created_at,
});

// Documents (never the photo): active first, newest first. Bounded: 50 active ones at most, and as many removed ones.
export async function listDocuments(personId, { includeInactive = false } = {}, conn = db) {
  const limit = includeInactive ? 100 : 50;
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM person_documents WHERE person_id = ? AND is_photo = 0${includeInactive ? "" : " AND is_active = 1"} ORDER BY is_active DESC, id DESC LIMIT ${limit}`,
    [personId],
  );
  return rows.map(rowOf);
}

// One row of THIS person (a document or the photo), locked for the rest of the transaction; null when it is not theirs.
export async function getForUpdate(personId, id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM person_documents WHERE id = ? AND person_id = ? LIMIT 1 FOR UPDATE`, [id, personId]);
  return rows[0] ? rowOf(rows[0]) : null;
}

export async function getDocument(personId, id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM person_documents WHERE id = ? AND person_id = ? AND is_photo = 0 LIMIT 1`, [id, personId]);
  return rows[0] ? rowOf(rows[0]) : null;
}

export async function countActiveDocuments(personId, conn = db) {
  const [rows] = await conn.execute("SELECT COUNT(*) AS n FROM person_documents WHERE person_id = ? AND is_photo = 0 AND is_active = 1", [personId]);
  return Number(rows[0].n);
}

// Returns the new row's id. The file must already have been claimed for this person by the file engine.
export async function insertDocument(personId, d, userId, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO person_documents (person_id, kind, file_id, title, note, is_photo, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [personId, d.kind, d.fileId, d.title ?? null, d.note ?? null, d.isPhoto ? 1 : 0, userId ?? null, userId ?? null],
  );
  return Number(result.insertId);
}

// Remove (false) or bring back (true) one row of this person. Returns the number of rows changed.
export async function setActive(personId, id, active, userId, conn = db) {
  const [result] = await conn.execute("UPDATE person_documents SET is_active = ?, updated_by = ? WHERE id = ? AND person_id = ?", [active ? 1 : 0, userId ?? null, id, personId]);
  return result.affectedRows;
}

// The previous photo(s) stay in the table and in the file engine, inactive.
export async function deactivatePhotos(personId, userId, conn = db) {
  const [result] = await conn.execute("UPDATE person_documents SET is_active = 0, updated_by = ? WHERE person_id = ? AND is_photo = 1 AND is_active = 1", [userId ?? null, personId]);
  return result.affectedRows;
}

export async function getCurrentPhoto(personId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM person_documents WHERE person_id = ? AND is_photo = 1 AND is_active = 1 ORDER BY id DESC LIMIT 1`, [personId]);
  return rows[0] ? rowOf(rows[0]) : null;
}
