import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only; no rules. The one read the profile page needs to show the Leave section: the employment a term (employees row) belongs to.
// No authorization here: leaveLedgerService.getEmployee authorizes the employment (own record, or HR.LEAVE.VIEW in scope, same campus).
export async function getEmploymentIdOfTerm(employeeId, conn = db) {
  const [rows] = await conn.execute("SELECT employment_id FROM employees WHERE id = ? LIMIT 1", [employeeId]);
  return rows[0] ? Number(rows[0].employment_id) : null;
}
