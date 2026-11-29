import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Fee rows are append-only: there is an insert and reads, no update and no delete (a change is a new row from a later date).

const LIST_LIMIT = 500;
const COLUMNS = `f.id, f.fee_type, f.doctor_id, d.full_name AS doctor_name, f.category_id, c.name AS category_name, f.amount, f.effective_from, f.created_at`;
const FROM = `FROM consultation_fees f
       LEFT JOIN doctors d ON d.id = f.doctor_id
       LEFT JOIN patient_categories c ON c.id = f.category_id`;

const isoDate = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10));

export function mapFee(r) {
  return {
    id: Number(r.id),
    feeType: r.fee_type,
    doctorId: r.doctor_id == null ? null : Number(r.doctor_id),
    doctorName: r.doctor_name ?? null,
    categoryId: r.category_id == null ? null : Number(r.category_id),
    categoryName: r.category_name ?? null,
    amount: String(r.amount),
    effectiveFrom: isoDate(r.effective_from),
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  };
}

// The fee list, newest first inside each fee type. `feeType` null = every type. Bounded.
export async function listFees(campusId, { feeType = null } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} ${FROM} WHERE f.campus_id = ? ${feeType ? "AND f.fee_type = ?" : ""}
      ORDER BY f.fee_type, f.effective_from DESC, f.id DESC LIMIT ${LIST_LIMIT}`,
    feeType ? [campusId, feeType] : [campusId],
  );
  return rows.map(mapFee);
}

// Every row that could apply to this doctor and category on this date: all doctors or this doctor, all categories or this category,
// already in force. fee-rules.js picks the most specific. Small and bounded (the rows of one fee type).
export async function listCandidates(campusId, { feeType, doctorId, categoryId, onDate }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} ${FROM}
      WHERE f.campus_id = ? AND f.fee_type = ? AND f.effective_from <= ?
        AND (f.doctor_id IS NULL OR f.doctor_id = ?) AND (f.category_id IS NULL OR f.category_id = ?)
      ORDER BY f.effective_from DESC LIMIT 200`,
    [campusId, feeType, onDate, doctorId ?? 0, categoryId ?? 0],
  );
  return rows.map(mapFee);
}

export async function findSameScopeAndDate(campusId, { feeType, doctorId, categoryId, effectiveFrom }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id FROM consultation_fees WHERE campus_id = ? AND fee_type = ? AND doctor_key = ? AND category_key = ? AND effective_from = ? LIMIT 1`,
    [campusId, feeType, doctorId ?? 0, categoryId ?? 0, effectiveFrom],
  );
  return rows[0] ? Number(rows[0].id) : null;
}

export async function insertFee(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO consultation_fees (campus_id, fee_type, doctor_id, category_id, amount, effective_from, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.feeType, d.doctorId ?? null, d.categoryId ?? null, d.amount, d.effectiveFrom, d.createdBy],
  );
  return Number(result.insertId);
}
