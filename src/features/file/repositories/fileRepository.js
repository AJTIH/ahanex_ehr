import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Rows are never hard-deleted: a deleted file keeps its row (status DELETED) so audit entries still resolve.

const COLUMNS = `id, campus_id, purpose, storage_key, original_name, mime_type, size_bytes, sha256,
  enc_key_wrapped, enc_nonce, scan_status, scanner, scanned_at, sensitivity, source_module, source_id,
  status, uploaded_by, created_at`;

export async function insertFile(f, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO stored_files
       (campus_id, purpose, storage_key, original_name, mime_type, size_bytes, sha256, enc_key_wrapped, enc_nonce,
        scan_status, scanner, scanned_at, sensitivity, source_module, source_id, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(3), ?, ?, ?, ?)`,
    [
      f.campusId, f.purpose, f.storageKey, f.originalName, f.mimeType, f.sizeBytes, f.sha256, f.encKeyWrapped,
      f.encNonce, f.scanStatus, f.scanner, f.sensitivity, f.sourceModule ?? null, f.sourceId ?? null, f.uploadedBy,
    ],
  );
  return Number(result.insertId);
}

export async function getFile(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM stored_files WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// Newest first, bounded (CLAUDE.md rule 16). Never returns the key material.
export async function listFiles({ campusId, purpose, limit = 20 }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT f.id, f.original_name, f.mime_type, f.size_bytes, f.scan_status, f.scanner, f.sensitivity, f.created_at,
            u.display_name AS uploaded_by_name
       FROM stored_files f JOIN users u ON u.id = f.uploaded_by
      WHERE f.campus_id = ? AND f.purpose = ? AND f.status = 'ACTIVE'
      ORDER BY f.id DESC
      LIMIT ${Math.min(Math.max(Number(limit) || 20, 1), 100)}`,
    [campusId, purpose],
  );
  return rows;
}

const marks = (ids) => ids.map(() => "?").join(", ");

// The rows are locked until the caller's transaction ends, so two saves cannot claim the same file.
export async function listByIdsForUpdate(ids, conn) {
  const [rows] = await conn.execute(
    `SELECT id, campus_id, purpose, scan_status, source_module, source_id, status, uploaded_by FROM stored_files WHERE id IN (${marks(ids)}) FOR UPDATE`,
    ids,
  );
  return rows;
}

export async function assignFiles(ids, f, conn) {
  await conn.execute(`UPDATE stored_files SET purpose = ?, sensitivity = ?, source_module = ?, source_id = ? WHERE id IN (${marks(ids)})`, [
    f.purpose,
    f.sensitivity,
    f.sourceModule,
    f.sourceId,
    ...ids,
  ]);
}

export async function reclassifyFiles(ids, f, conn) {
  await conn.execute(`UPDATE stored_files SET purpose = ?, sensitivity = ? WHERE id IN (${marks(ids)}) AND purpose IN (${marks(f.among)})`, [
    f.purpose,
    f.sensitivity,
    ...ids,
    ...f.among,
  ]);
}

// Display details only: never the storage key or the key material.
export async function listPublicByIds(ids, conn = db) {
  const [rows] = await conn.execute(`SELECT id, original_name, mime_type, size_bytes, sensitivity FROM stored_files WHERE id IN (${marks(ids)}) AND status = 'ACTIVE'`, ids);
  return rows;
}

export async function markDeleted(id, deletedBy, conn = db) {
  await conn.execute(
    "UPDATE stored_files SET status = 'DELETED', deleted_at = NOW(3), deleted_by = ? WHERE id = ? AND status = 'ACTIVE'",
    [deletedBy, id],
  );
}

// How many files are currently stored. Changing the storage location is refused while any exist, because their
// bytes live at the old location.
export async function countActiveFiles(conn = db) {
  const [rows] = await conn.execute("SELECT COUNT(*) AS n FROM stored_files WHERE status = 'ACTIVE'");
  return Number(rows[0].n);
}
