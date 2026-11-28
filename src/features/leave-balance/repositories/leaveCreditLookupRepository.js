import "server-only";
import { db } from "@/lib/db/mysql";
import { scopeSql } from "@/lib/auth/scope";

// SQL only. Finds the employment whose CURRENT Emp No (the one of its latest term, the number Process credits shows) is the given one,
// inside the caller's data scope. Same row shape and scope columns as leaveCreditRepository.listEmploymentsForRun, so "Process credits
// for one employee" resolves exactly the employments a run could list. The internal employments.emp_id is never selected.
const FROM = `FROM employments m
       JOIN persons p ON p.id = m.person_id
       JOIN employees e ON e.id = (SELECT x.id FROM employees x WHERE x.employment_id = m.id ORDER BY x.term_start DESC, x.id DESC LIMIT 1)
       LEFT JOIN employment_assignments a ON a.id = (SELECT MAX(y.id) FROM employment_assignments y WHERE y.employee_id = e.id AND y.effective_to IS NULL)`;
const SCOPE_COLUMNS = { organization: "e.organization_id", department: "a.department_id" };

// `scope` / `user` come from the service (requireScope); `empNo` is a validated positive integer.
export async function findEmploymentByEmpNo(campusId, empNo, { scope, user } = {}, conn = db) {
  const scoped = scopeSql(scope, SCOPE_COLUMNS, user);
  const [rows] = await conn.execute(
    `SELECT m.id AS employment_id, e.employee_no, p.full_name
       ${FROM}
      WHERE m.campus_id = ? AND e.employee_no = ? AND ${scoped.sql}
      ORDER BY m.id
      LIMIT 1`,
    [campusId, empNo, ...scoped.params],
  );
  const r = rows[0];
  if (!r) return null;
  return { employmentId: Number(r.employment_id), empNo: Number(r.employee_no), fullName: r.full_name };
}
