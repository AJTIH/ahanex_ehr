import "server-only";
import { db } from "@/lib/db/mysql";

// Read-only counts for the approval dashboard. Every query is bounded by the campus and (where it is a history) by a date range.

export async function openCounts(campusId, conn = db) {
  const [[waiting]] = await conn.execute("SELECT COUNT(*) AS n FROM approval_requests WHERE campus_id = ? AND status = 'PENDING'", [campusId]);
  const [[held]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM approval_request_stages s JOIN approval_requests r ON r.id = s.request_id AND r.status = 'PENDING' AND r.campus_id = ? WHERE s.status = 'HELD'",
    [campusId],
  );
  const [[overdue]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM approval_request_stages s JOIN approval_requests r ON r.id = s.request_id AND r.status = 'PENDING' AND r.campus_id = ? WHERE s.status = 'ACTIVE' AND s.due_at IS NOT NULL AND s.due_at < CURRENT_TIMESTAMP(3)",
    [campusId],
  );
  const [[failed]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM approval_executions x JOIN approval_requests r ON r.id = x.request_id WHERE r.campus_id = ? AND x.status = 'FAILED'",
    [campusId],
  );
  return { waiting: Number(waiting.n), held: Number(held.n), overdue: Number(overdue.n), failedActions: Number(failed.n) };
}

// Requests sent in [from, to] (campus dates), by status.
export async function countByStatus(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(
    "SELECT status, COUNT(*) AS n FROM approval_requests WHERE campus_id = ? AND requested_at >= ? AND requested_at < DATE_ADD(?, INTERVAL 1 DAY) GROUP BY status",
    [campusId, from, to],
  );
  return rows.map((r) => ({ status: r.status, n: Number(r.n) }));
}

// Average hours from sending to approval, per workflow, for requests approved in [from, to].
export async function averageHoursByWorkflow(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT COALESCE(w.name, 'Removed workflow') AS name, r.document_type, COUNT(*) AS n, AVG(TIMESTAMPDIFF(MINUTE, r.requested_at, r.completed_at)) / 60 AS hours
     FROM approval_requests r LEFT JOIN approval_workflows w ON w.id = r.workflow_id
     WHERE r.campus_id = ? AND r.status = 'APPROVED' AND r.completed_at >= ? AND r.completed_at < DATE_ADD(?, INTERVAL 1 DAY)
     GROUP BY w.id, w.name, r.document_type ORDER BY n DESC LIMIT 20`,
    [campusId, from, to],
  );
  return rows.map((r) => ({ name: r.name, documentType: r.document_type, n: Number(r.n), hours: Number(r.hours) }));
}
