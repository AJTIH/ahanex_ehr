import "server-only";
import { db } from "@/lib/db/mysql";

// Issues the next number with ONE atomic upsert: it creates the counter at 1, or takes the row's exclusive lock and
// bumps it. (An INSERT IGNORE followed by SELECT ... FOR UPDATE deadlocks when several people issue the first numbers
// at once: both hold a shared lock on the new row and then both ask to upgrade it.) Must run on the caller's
// transaction connection: the row lock is held until that transaction commits, so concurrent callers queue up.
export async function issueNumber({ campusId, documentType, year }, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO document_sequences (campus_id, document_type, sequence_year, last_number) VALUES (?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE last_number = LAST_INSERT_ID(last_number + 1)`,
    [campusId, documentType, year],
  );
  // affectedRows is 1 for a new counter (its first number is 1), 2 for an existing one (insertId is the new number).
  return result.affectedRows === 1 ? 1 : Number(result.insertId);
}
