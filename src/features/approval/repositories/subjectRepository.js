import "server-only";
import { db } from "@/lib/db/mysql";

// Read-only look at the employee term a document is about (employee tables belong to the employee module; this only reads).
// Department and organization come from the current assignment (effective_to IS NULL); the user is the login linked to the person, if any.
export async function getEmployeeSubject(employeeId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT e.id, e.campus_id, e.employee_no, e.organization_id AS term_organization_id, e.employment_category_id, e.status, p.full_name,
            a.department_id, a.organization_id AS assignment_organization_id, u.id AS user_id
     FROM employees e
     JOIN persons p ON p.id = e.person_id
     LEFT JOIN employment_assignments a ON a.id = (SELECT MAX(x.id) FROM employment_assignments x WHERE x.employee_id = e.id AND x.effective_to IS NULL)
     LEFT JOIN users u ON u.person_id = e.person_id
     WHERE e.id = ? LIMIT 1`,
    [employeeId],
  );
  return rows[0] ?? null;
}
