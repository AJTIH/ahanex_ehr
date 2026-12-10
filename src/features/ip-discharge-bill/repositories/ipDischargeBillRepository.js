import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only, and READ only: the ledger and the bills are written by the IP billing service.
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

// The patient's newest admission (standing or discharged) for an IP number or a UHID, with the header of the screen, or null.
export async function findByNumber(campusId, number, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, a.status, a.admitted_at, a.discharged_at, pt.uhid, pt.full_name, pt.gender, pt.date_of_birth, pt.dob_is_estimated,
            cd.full_name AS consultant_name,
            (SELECT CONCAT(r.name, ' / bed ', b.bed_no) FROM bed_allocations al JOIN beds b ON b.id = al.bed_id JOIN rooms r ON r.id = b.room_id
              WHERE al.admission_id = a.id ORDER BY al.id DESC LIMIT 1) AS bed_label
       FROM ip_admissions a
       JOIN patients pt ON pt.id = a.patient_id
       JOIN doctors cd ON cd.id = a.consultant_doctor_id
      WHERE a.campus_id = ? AND a.status IN ('ADMITTED', 'DISCHARGED') AND (a.ip_no = ? OR pt.uhid = ?)
      ORDER BY a.id DESC LIMIT 1`,
    [campusId, number, number],
  );
  const r = rows[0];
  return r
    ? {
        admissionId: Number(r.id),
        ipNo: r.ip_no,
        status: r.status,
        admittedAt: isoTime(r.admitted_at),
        dischargedAt: isoTime(r.discharged_at),
        uhid: r.uhid,
        patientName: r.full_name,
        gender: r.gender,
        dateOfBirth: isoDate(r.date_of_birth),
        dobIsEstimated: Boolean(Number(r.dob_is_estimated ?? 0)),
        consultantName: r.consultant_name,
        bedLabel: r.bed_label ?? null,
      }
    : null;
}

// The bill already made by a save with this request id, or null.
export async function findBillByRequest(campusId, requestId, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM ip_interim_bills WHERE campus_id = ? AND request_id = ? LIMIT 1", [campusId, requestId]);
  return rows[0] ? Number(rows[0].id) : null;
}
