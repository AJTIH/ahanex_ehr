import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only, and READ only: beds, stays and rent lines are written by their own services.
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

// The patient's newest admission that stands for an IP number or a UHID, with the header of the screen, or null.
export async function findByNumber(campusId, number, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, a.admitted_at, a.insurance_type, pt.uhid, pt.full_name, pt.gender, pt.date_of_birth, pt.dob_is_estimated, cd.full_name AS consultant_name
       FROM ip_admissions a
       JOIN patients pt ON pt.id = a.patient_id
       JOIN doctors cd ON cd.id = a.consultant_doctor_id
      WHERE a.campus_id = ? AND a.status = 'ADMITTED' AND (a.ip_no = ? OR pt.uhid = ?)
      ORDER BY a.id DESC LIMIT 1`,
    [campusId, number, number],
  );
  const r = rows[0];
  return r
    ? { admissionId: Number(r.id), ipNo: r.ip_no, admittedAt: isoTime(r.admitted_at), insuranceType: r.insurance_type, uhid: r.uhid, patientName: r.full_name, gender: r.gender, dateOfBirth: isoDate(r.date_of_birth), dobIsEstimated: Boolean(Number(r.dob_is_estimated ?? 0)), consultantName: r.consultant_name }
    : null;
}
