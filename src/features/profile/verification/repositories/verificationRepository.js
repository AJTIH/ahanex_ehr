import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only (migration 0066). One append-only row per employee and level; a verification is never updated or deleted.

// The verifications of a campus, as { employee_id, level_no, verified_at, verified_by_name }. Bounded by the active employees.
export async function listByCampus(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT v.employee_id, v.level_no, v.verified_at, u.display_name AS verified_by_name
       FROM employee_profile_verifications v JOIN users u ON u.id = v.verified_by
      WHERE v.campus_id = ? LIMIT 40000`,
    [campusId],
  );
  return rows;
}

export async function listForEmployee(employeeId, conn = db) {
  const [rows] = await conn.execute("SELECT level_no FROM employee_profile_verifications WHERE employee_id = ?", [employeeId]);
  return rows;
}

export async function insert({ campusId, employeeId, level, percent, verifiedBy }, conn) {
  const [result] = await conn.execute(
    "INSERT INTO employee_profile_verifications (campus_id, employee_id, level_no, percent_at, verified_by) VALUES (?, ?, ?, ?, ?)",
    [campusId, employeeId, level, percent, verifiedBy],
  );
  return result.insertId;
}
