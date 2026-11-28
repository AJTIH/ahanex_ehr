import "server-only";
import { db } from "@/lib/db/mysql";

// One row per ACTIVE employee of the campus inside the caller's data scope, with just the facts the completion rules read.
// Bounded: at most MAX_ROWS (the campus headcount is a few thousand; the cap protects the page if that ever changes).
// `scope` is { sql, params } from scopeSql() over { organization: "e.organization_id", department: "a.department_id" }.
const MAX_ROWS = 20000;

// `employeeId` narrows it to one employee (the verify action re-reads just that person, still inside the scope).
export async function listFacts(campusId, scope, conn = db, { employeeId = null } = {}) {
  const [rows] = await conn.execute(
    `SELECT e.id AS employee_id, e.person_id, p.full_name, em.emp_id, e.employee_no, DATE_FORMAT(COALESCE(e.joined_on, e.term_start), '%Y-%m-%d') AS joined_on, p.mobile_no, COALESCE(u.display_name, 'System') AS entered_by,
            DATE_FORMAT(pp.date_of_birth, '%Y-%m-%d') AS date_of_birth, pp.gender, pp.marital_status, pp.blood_group_id, pp.religion_id, pp.nationality_id,
            pp.grade_id, pp.phone, pp.secondary_phone, COALESCE(pp.is_doctor, 0) AS is_doctor, pp.doctor_type_id,
            (SELECT COUNT(*) FROM person_addresses x WHERE x.person_id = e.person_id AND x.kind = 'PERMANENT') AS has_permanent,
            (SELECT COUNT(*) FROM person_addresses x WHERE x.person_id = e.person_id AND x.kind = 'PRESENT') AS has_present,
            (SELECT COUNT(*) FROM person_languages x WHERE x.person_id = e.person_id) AS language_count,
            (SELECT COUNT(*) FROM person_registrations x WHERE x.person_id = e.person_id AND x.is_active = 1) AS registration_count
       FROM employees e
       JOIN persons p ON p.id = e.person_id
       JOIN employments em ON em.id = e.employment_id
       LEFT JOIN users u ON u.id = p.created_by
       LEFT JOIN person_profiles pp ON pp.person_id = e.person_id
       LEFT JOIN employment_assignments a ON a.id = (
         SELECT x.id FROM employment_assignments x WHERE x.employee_id = e.id ORDER BY (x.effective_to IS NULL) DESC, x.effective_from DESC, x.id DESC LIMIT 1)
      WHERE e.campus_id = ? AND e.status = 'ACTIVE' AND ${scope.sql}${employeeId === null ? "" : " AND e.id = ?"}
      ORDER BY e.id
      LIMIT ${MAX_ROWS}`,
    employeeId === null ? [campusId, ...scope.params] : [campusId, ...scope.params, Number(employeeId)],
  );
  return rows;
}
