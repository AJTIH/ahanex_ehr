import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. The visit-category setting is this feature's table; the visit lines are only read (ipServiceService writes them).
const LIST_LIMIT = 500;
const isoTime = (v) => (v instanceof Date ? v.toISOString() : v);

export async function listActiveCategoryIds(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT procedure_category_id FROM ip_visit_categories WHERE campus_id = ? AND is_active = 1 LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows.map((r) => Number(r.procedure_category_id));
}

export async function upsertCategory({ campusId, categoryId, isActive, userId }, conn = db) {
  await conn.execute(
    `INSERT INTO ip_visit_categories (campus_id, procedure_category_id, is_active, created_by) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE is_active = VALUES(is_active), updated_by = VALUES(created_by)`,
    [campusId, categoryId, isActive ? 1 : 0, userId],
  );
}

// The admission's visit lines, newest first: direct consultation fees (no procedure) and procedures of a visit category. Cancelled ones included.
export async function listVisitLines(campusId, admissionId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT e.id, e.batch_id, e.performed_at, e.procedure_id, e.procedure_name, e.doctor_id, dc.full_name AS doctor_name, e.amount, e.discount_amount, e.net_amount,
            e.status, e.cancel_reason, b.service_no, u.display_name AS entered_by
       FROM ip_service_entries e
       LEFT JOIN doctors dc ON dc.id = e.doctor_id
       LEFT JOIN ip_service_batches b ON b.id = e.batch_id
       JOIN users u ON u.id = e.created_by
       LEFT JOIN procedures p ON p.id = e.procedure_id
       LEFT JOIN ip_visit_categories v ON v.procedure_category_id = p.category_id AND v.campus_id = ? AND v.is_active = 1
      WHERE e.admission_id = ? AND ((e.procedure_id IS NULL AND e.surgery_id IS NULL) OR v.id IS NOT NULL)
      ORDER BY e.performed_at DESC, e.id DESC LIMIT ${LIST_LIMIT}`,
    [campusId, admissionId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    batchId: r.batch_id === null ? null : Number(r.batch_id),
    serviceNo: r.service_no ?? null,
    performedAt: isoTime(r.performed_at),
    procedureId: r.procedure_id === null ? null : Number(r.procedure_id),
    procedureName: r.procedure_name,
    doctorId: r.doctor_id === null ? null : Number(r.doctor_id),
    doctorName: r.doctor_name ?? null,
    amount: String(r.amount),
    discountAmount: String(r.discount_amount),
    netAmount: String(r.net_amount),
    status: r.status,
    cancelReason: r.cancel_reason ?? null,
    enteredBy: r.entered_by,
  }));
}
