import "server-only";
import { db } from "@/lib/db/mysql";

const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;

// The probation of one term (there is at most one), with the facts the rules need. Locked when `forUpdate`.
export async function getProbation(employeeId, { forUpdate = false } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT employee_id, ${DAY("started_on")} AS started_on, base_days, extension_days, extension_reason, extension_note, ${DAY("mid_review_done_on")} AS mid_review_done_on,
            ${DAY("final_review_done_on")} AS final_review_done_on, ${DAY("confirmed_on")} AS confirmed_on, auto_confirmed
       FROM employee_probations WHERE employee_id = ? LIMIT 1${forUpdate ? " FOR UPDATE" : ""}`,
    [employeeId],
  );
  return rows[0] ?? null;
}

export async function setReview(employeeId, kind, doneOn, updatedBy, conn = db) {
  const column = kind === "MID" ? "mid_review_done_on" : "final_review_done_on"; // two fixed names, never request input
  await conn.execute(`UPDATE employee_probations SET ${column} = ?, updated_by = ? WHERE employee_id = ?`, [doneOn, updatedBy, employeeId]);
}

// The latest reason and note replace the earlier ones; each extension is still audited with its own reason code.
export async function addExtension(employeeId, days, reasonCode, note, updatedBy, conn = db) {
  await conn.execute("UPDATE employee_probations SET extension_days = extension_days + ?, extension_reason = ?, extension_note = ?, updated_by = ? WHERE employee_id = ?", [days, reasonCode, note ?? null, updatedBy, employeeId]);
}

export async function setConfirmed(employeeId, confirmedOn, updatedBy, conn = db) {
  await conn.execute("UPDATE employee_probations SET confirmed_on = ?, updated_by = ? WHERE employee_id = ?", [confirmedOn, updatedBy, employeeId]);
}

// The worker (not a person) confirms the probation: the same column plus auto_confirmed = 1. Only an unconfirmed row changes.
export async function setAutoConfirmed(employeeId, confirmedOn, conn = db) {
  const [result] = await conn.execute("UPDATE employee_probations SET confirmed_on = ?, auto_confirmed = 1 WHERE employee_id = ? AND confirmed_on IS NULL", [confirmedOn, employeeId]);
  return result.affectedRows === 1;
}

// Probations the worker may confirm: unconfirmed, term ACTIVE, no final review, and today is MORE than `cutoffDays` after the end date.
// endsOn = started_on + base_days + extension_days - 1 (the same formula as probationService.describe()), computed in SQL so one query
// finds them; `today > endsOn + cutoffDays` is written `endsOn + cutoffDays < today`. Bounded: the next run takes the rest.
export async function listAutoConfirmCandidates(campusId, cutoffDays, today, conn = db) {
  const [rows] = await conn.execute(
    `SELECT p.employee_id, ${DAY("DATE_ADD(p.started_on, INTERVAL (p.base_days + p.extension_days - 1) DAY)")} AS ends_on
       FROM employee_probations p
       JOIN employees e ON e.id = p.employee_id
      WHERE e.campus_id = ? AND e.status = 'ACTIVE' AND p.confirmed_on IS NULL AND p.final_review_done_on IS NULL
        AND DATE_ADD(p.started_on, INTERVAL (p.base_days + p.extension_days - 1 + ?) DAY) < ?
      ORDER BY p.employee_id
      LIMIT 500`,
    [campusId, Number(cutoffDays), today],
  );
  return rows;
}
