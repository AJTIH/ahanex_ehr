import "server-only";
import { db } from "@/lib/db/mysql";

// patient_documents (migration 0104). SQL only: who may see or change a row, the bound on active documents and the audit are the service's job.
// Every read and write is bound to the patient: a row of another patient is simply "not found". The file's bytes, name and size live in the
// file engine (stored_files); this table only says which file belongs to which patient and what kind of document it is.

const ISO = (column) => `CONCAT(DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%s.'), LPAD(FLOOR(MICROSECOND(${column}) / 1000), 3, '0'), 'Z')`;
const COLUMNS = `id, campus_id, patient_id, visit_id, (SELECT v.visit_no FROM op_visits v WHERE v.id = patient_documents.visit_id) AS visit_no, doc_type, file_id, title, is_active, ${ISO("created_at")} AS created_at`;

const rowOf = (row) => ({
  id: Number(row.id),
  campusId: Number(row.campus_id),
  patientId: Number(row.patient_id),
  visitId: row.visit_id == null ? null : Number(row.visit_id), // set for a reference document: the visit it was saved with
  visitNo: row.visit_no ?? null,
  docType: row.doc_type,
  fileId: Number(row.file_id),
  title: row.title ?? null,
  isActive: Boolean(Number(row.is_active)),
  createdAt: row.created_at,
});

// Active first, newest first. Bounded: 20 active ones at most (the service's rule) and as many removed ones.
export async function listDocuments(patientId, { includeInactive = false } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM patient_documents WHERE patient_id = ?${includeInactive ? "" : " AND is_active = 1"} ORDER BY is_active DESC, id DESC LIMIT 100`,
    [patientId],
  );
  return rows.map(rowOf);
}

// One row of THIS patient, locked for the rest of the transaction; null when it is not theirs.
export async function getForUpdate(patientId, id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM patient_documents WHERE id = ? AND patient_id = ? LIMIT 1 FOR UPDATE`, [id, patientId]);
  return rows[0] ? rowOf(rows[0]) : null;
}

export async function getDocument(patientId, id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM patient_documents WHERE id = ? AND patient_id = ? LIMIT 1`, [id, patientId]);
  return rows[0] ? rowOf(rows[0]) : null;
}

export async function countActive(patientId, conn = db) {
  const [rows] = await conn.execute("SELECT COUNT(*) AS n FROM patient_documents WHERE patient_id = ? AND is_active = 1", [patientId]);
  return Number(rows[0].n);
}

// Returns the new row's id. The file must already have been claimed for this patient by the file engine.
export async function insertDocument(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO patient_documents (campus_id, patient_id, visit_id, doc_type, file_id, title, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.patientId, d.visitId ?? null, d.docType, d.fileId, d.title ?? null, d.createdBy, d.createdBy],
  );
  return Number(result.insertId);
}

// Remove (false) or bring back (true) one row of this patient. Returns the number of rows changed.
export async function setActive(patientId, id, active, userId, conn = db) {
  const [result] = await conn.execute("UPDATE patient_documents SET is_active = ?, updated_by = ? WHERE id = ? AND patient_id = ?", [active ? 1 : 0, userId ?? null, id, patientId]);
  return result.affectedRows;
}
