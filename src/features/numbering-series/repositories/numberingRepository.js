import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. One row per (campus, document type) holds the saved prefix; the counter is document_sequences (sequenceService).

export async function listPrefixes(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT document_type, prefix FROM numbering_prefixes WHERE campus_id = ? LIMIT 100", [campusId]);
  return rows;
}

export async function getPrefix(campusId, documentType, conn = db) {
  const [rows] = await conn.execute("SELECT prefix FROM numbering_prefixes WHERE campus_id = ? AND document_type = ? LIMIT 1", [campusId, documentType]);
  return rows[0]?.prefix ?? null;
}

// The last number issued per series (document_sequences, year 0 = never restarts). Read only.
export async function listLastNumbers(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT document_type, last_number FROM document_sequences WHERE campus_id = ? AND sequence_year = 0 LIMIT 100",
    [campusId],
  );
  return rows;
}

export async function upsertPrefix({ campusId, documentType, prefix, userId }, conn = db) {
  await conn.execute(
    `INSERT INTO numbering_prefixes (campus_id, document_type, prefix, created_by, updated_by) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE prefix = VALUES(prefix), updated_by = VALUES(updated_by)`,
    [campusId, documentType, prefix, userId, userId],
  );
}
