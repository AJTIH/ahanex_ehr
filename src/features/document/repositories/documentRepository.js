import "server-only";
import { db } from "@/lib/db/mysql";
import { pageWindow } from "@/lib/pagination";

// The campus clock is Asia/Kolkata (UTC+05:30, no daylight saving): open-questions P3. Stored instants are UTC (rule 10).
export const CAMPUS_OFFSET = "+05:30";
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const LOCAL = (column, format) => `DATE_FORMAT(CONVERT_TZ(${column}, '+00:00', '${CAMPUS_OFFSET}'), '${format}')`;
// Today's date at the campus, for "expired" and "days to renew".
const TODAY = `DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '${CAMPUS_OFFSET}'))`;
const marks = (ids) => ids.map(() => "?").join(", ");

// The category of a document is a sub category (level 2) or a nested one (level 3); the master category is one or two
// steps up.
const FROM = `FROM documents d
       JOIN legal_entities le ON le.id = d.legal_entity_id
       JOIN document_streams s ON s.id = d.stream_id
       JOIN document_groups g ON g.id = d.group_id
       JOIN document_categories c ON c.id = d.category_id
       JOIN document_categories p ON p.id = c.parent_category_id
       LEFT JOIN document_categories gp ON gp.id = p.parent_category_id`;

const COLUMNS = `d.id, d.campus_id, d.document_no, d.title, d.description, d.status, d.is_secure, d.current_version_no,
       d.legal_entity_id, le.code AS entity_code, le.name AS entity_name,
       d.stream_id, s.name AS stream_name, d.group_id, g.name AS group_name, d.organization_id,
       d.category_id, c.level_no AS category_level,
       COALESCE(gp.id, p.id) AS master_id, COALESCE(gp.category_no, p.category_no) AS master_no, COALESCE(gp.name, p.name) AS master_name,
       CASE WHEN gp.id IS NULL THEN c.id ELSE p.id END AS sub_id, CASE WHEN gp.id IS NULL THEN c.name ELSE p.name END AS sub_name,
       CASE WHEN gp.id IS NULL THEN NULL ELSE c.name END AS nested_name,
       ${LOCAL("d.document_at", "%Y-%m-%d")} AS document_date, ${LOCAL("d.document_at", "%H:%i")} AS document_time,
       ${DAY("d.valid_from")} AS valid_from, ${DAY("d.valid_to")} AS valid_to,
       DATEDIFF(d.valid_to, ${TODAY}) AS days_left,
       d.approved_version_no, ${LOCAL("d.approved_at", "%Y-%m-%d")} AS approved_date,
       d.room_id, (d.archived_at IS NOT NULL) AS is_archived`;

function listWhere(campusId, filters) {
  const parts = ["d.campus_id = ?"];
  const params = [campusId];
  const add = (sql, ...values) => {
    parts.push(sql);
    params.push(...values);
  };
  if (filters.view === "ARCHIVED") parts.push("d.archived_at IS NOT NULL");
  else parts.push("d.archived_at IS NULL");
  if (filters.view === "EXPIRING") add(`d.valid_to BETWEEN ${TODAY} AND DATE_ADD(${TODAY}, INTERVAL 30 DAY)`);
  if (filters.view === "EXPIRED") add(`d.valid_to < ${TODAY}`);
  if (filters.view === "DRAFT") parts.push("d.status = 'DRAFT'");
  if (filters.entityId) add("d.legal_entity_id = ?", filters.entityId);
  if (filters.masterId) add("COALESCE(gp.id, p.id) = ?", filters.masterId);
  if (filters.groupId) add("d.group_id = ?", filters.groupId);
  if (filters.q) {
    const like = `%${filters.q.replace(/[\\%_]/g, "\\$&")}%`;
    add("(d.document_no LIKE ? OR d.title LIKE ?)", like, like);
  }
  return { sql: parts.join(" AND "), params };
}

export async function listDocuments(campusId, filters, page, conn = db) {
  const where = listWhere(campusId, filters);
  const { limit, offset } = pageWindow(page);
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE ${where.sql} ORDER BY d.id DESC LIMIT ${limit} OFFSET ${offset}`, where.params);
  return rows;
}

export async function countDocuments(campusId, filters, conn = db) {
  const where = listWhere(campusId, filters);
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n ${FROM} WHERE ${where.sql}`, where.params);
  return Number(row.n);
}

// The four figures above the list, in one pass over the campus's documents that are not archived.
export async function countViews(campusId, conn = db) {
  const [[row]] = await conn.execute(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(valid_to BETWEEN ${TODAY} AND DATE_ADD(${TODAY}, INTERVAL 30 DAY)), 0) AS expiring,
            COALESCE(SUM(valid_to < ${TODAY}), 0) AS expired,
            COALESCE(SUM(status = 'DRAFT'), 0) AS drafts
       FROM documents WHERE campus_id = ? AND archived_at IS NULL`,
    [campusId],
  );
  return { total: Number(row.total), expiring: Number(row.expiring), expired: Number(row.expired), drafts: Number(row.drafts) };
}

export async function getDocument(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE d.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// The secure documents among the given ids (the approval lists hide their title and number from people without the secure right).
export async function listSecureIds(ids, conn = db) {
  const list = [...new Set(ids.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (list.length === 0) return [];
  const [rows] = await conn.execute(`SELECT id FROM documents WHERE is_secure = 1 AND id IN (${list.map(() => "?").join(", ")})`, list);
  return rows.map((row) => Number(row.id));
}

// Locks the document row, so two people adding a version at once get different version numbers.
export async function lockDocument(id, conn) {
  const [rows] = await conn.execute("SELECT id, current_version_no, status FROM documents WHERE id = ? FOR UPDATE", [id]);
  return rows[0] ?? null;
}

export async function insertDocument(d, conn) {
  const [result] = await conn.execute(
    `INSERT INTO documents (campus_id, document_no, title, description, legal_entity_id, stream_id, organization_id, category_id, group_id,
                            document_at, valid_from, valid_to, is_secure, room_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.documentNo, d.title, d.description ?? null, d.legalEntityId, d.streamId, d.organizationId ?? null, d.categoryId, d.groupId,
     d.documentAt, d.validFrom ?? null, d.validTo ?? null, d.isSecure ? 1 : 0, d.roomId ?? null, d.createdBy],
  );
  return Number(result.insertId);
}

export async function updateDocument(id, d, conn) {
  await conn.execute(
    `UPDATE documents SET title = ?, description = ?, legal_entity_id = ?, stream_id = ?, organization_id = ?, category_id = ?, group_id = ?,
            document_at = ?, valid_from = ?, valid_to = ?, is_secure = ?, room_id = ?, updated_by = ?
      WHERE id = ?`,
    [d.title, d.description ?? null, d.legalEntityId, d.streamId, d.organizationId ?? null, d.categoryId, d.groupId,
     d.documentAt, d.validFrom ?? null, d.validTo ?? null, d.isSecure ? 1 : 0, d.roomId ?? null, d.updatedBy, id],
  );
}

export async function setCurrentVersion(id, versionNo, updatedBy, conn) {
  await conn.execute("UPDATE documents SET current_version_no = ?, updated_by = ? WHERE id = ?", [versionNo, updatedBy, id]);
}

// A draft is approved directly (there is no review step): the current version becomes the approved one. Returns how many rows changed,
// so the caller can refuse when the document was no longer a draft.
export async function approveDraft(id, userId, conn) {
  const [result] = await conn.execute(
    "UPDATE documents SET status = 'APPROVED', approved_version_no = current_version_no, approved_at = UTC_TIMESTAMP(3), approved_by = ?, updated_by = ? WHERE id = ? AND status = 'DRAFT'",
    [userId, userId, id],
  );
  return result.affectedRows;
}

// A new version of an approved or rejected document makes it a draft again; the last approval stays on record.
export async function reopenAsDraft(id, userId, conn) {
  await conn.execute("UPDATE documents SET status = 'DRAFT', updated_by = ? WHERE id = ? AND status IN ('APPROVED', 'REJECTED')", [userId, id]);
}

export async function setArchived(id, archived, userId, conn) {
  if (archived) await conn.execute("UPDATE documents SET archived_at = UTC_TIMESTAMP(3), archived_by = ?, updated_by = ? WHERE id = ?", [userId, userId, id]);
  else await conn.execute("UPDATE documents SET archived_at = NULL, archived_by = NULL, updated_by = ? WHERE id = ?", [userId, id]);
}

export async function insertVersion(v, conn) {
  const [result] = await conn.execute("INSERT INTO document_versions (document_id, version_no, version_date, change_note, uploaded_by) VALUES (?, ?, ?, ?, ?)", [
    v.documentId,
    v.versionNo,
    v.versionDate,
    v.changeNote ?? null,
    v.uploadedBy,
  ]);
  return Number(result.insertId);
}

export async function insertVersionFiles(versionId, fileIds, conn) {
  for (const [index, fileId] of fileIds.entries()) {
    await conn.execute("INSERT INTO document_version_files (document_version_id, stored_file_id, sort_order) VALUES (?, ?, ?)", [versionId, fileId, index + 1]);
  }
}

// Every version of a document, newest first, with the time it was uploaded at the campus.
export async function listVersions(documentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT v.id, v.version_no, ${DAY("v.version_date")} AS version_date, v.change_note, u.display_name AS uploaded_by_name,
            ${LOCAL("v.created_at", "%Y-%m-%d %H:%i")} AS uploaded_at
       FROM document_versions v JOIN users u ON u.id = v.uploaded_by
      WHERE v.document_id = ? ORDER BY v.version_no DESC LIMIT 500`,
    [documentId],
  );
  return rows;
}

// Which stored file belongs to which version of one document.
export async function listVersionFiles(documentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT f.document_version_id, f.stored_file_id
       FROM document_version_files f JOIN document_versions v ON v.id = f.document_version_id
      WHERE v.document_id = ? ORDER BY f.document_version_id, f.sort_order LIMIT 5000`,
    [documentId],
  );
  return rows;
}

// The current custodians of the given documents (one row per document and type).
export async function listCurrentCustodians(documentIds, conn = db) {
  if (documentIds.length === 0) return [];
  const [rows] = await conn.execute(
    `SELECT document_id, custodian_type, employee_id, ${DAY("effective_from")} AS effective_from
       FROM document_custodians WHERE effective_to IS NULL AND document_id IN (${marks(documentIds)})`,
    documentIds,
  );
  return rows;
}

export async function closeCustodian(documentId, custodianType, day, conn) {
  await conn.execute("UPDATE document_custodians SET effective_to = ? WHERE document_id = ? AND custodian_type = ? AND effective_to IS NULL", [day, documentId, custodianType]);
}

export async function insertCustodian(c, conn) {
  await conn.execute("INSERT INTO document_custodians (document_id, custodian_type, employee_id, effective_from, created_by) VALUES (?, ?, ?, ?, ?)", [
    c.documentId,
    c.custodianType,
    c.employeeId,
    c.effectiveFrom,
    c.createdBy,
  ]);
}

// ---- what a document points at: read to check the choice is real, active and of this campus ----

export async function getEntity(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, code, is_active FROM legal_entities WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function getStream(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, is_institution_required, is_active FROM document_streams WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function getGroup(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, is_validity_required, is_active FROM document_groups WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function getCategory(id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT c.id, c.campus_id, c.level_no, c.is_active,
            (SELECT COUNT(*) FROM document_categories x WHERE x.parent_category_id = c.id AND x.is_active = 1) AS active_children
       FROM document_categories c WHERE c.id = ? LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function getOrganization(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, is_active FROM organizations WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function getRoom(id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT r.id, r.name AS room_name, (r.is_active AND f.is_active AND b.is_active) AS is_active, f.id AS floor_id, f.name AS floor_name, b.id AS building_id, b.name AS building_name, b.campus_id
       FROM rooms r JOIN floors f ON f.id = r.floor_id JOIN buildings b ON b.id = f.building_id WHERE r.id = ? LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

// ---- choice lists for the form and the filters: the active rows of the campus ----

export async function listFormOptions(campusId, conn = db) {
  const run = async (sql) => (await conn.execute(sql, [campusId]))[0];
  const [entities, streams, groups, categories, organizations, buildings, floors, rooms] = await Promise.all([
    run("SELECT id, code, name FROM legal_entities WHERE campus_id = ? AND is_active = 1 ORDER BY id LIMIT 200"),
    run("SELECT id, name, is_institution_required FROM document_streams WHERE campus_id = ? AND is_active = 1 ORDER BY id LIMIT 200"),
    run("SELECT id, name, is_validity_required FROM document_groups WHERE campus_id = ? AND is_active = 1 ORDER BY id LIMIT 200"),
    run("SELECT id, parent_category_id, level_no, category_no, name FROM document_categories WHERE campus_id = ? AND is_active = 1 ORDER BY level_no, sort_order, name LIMIT 5000"),
    run("SELECT id, name FROM organizations WHERE campus_id = ? AND is_active = 1 ORDER BY id LIMIT 200"),
    run("SELECT id, name FROM buildings WHERE campus_id = ? AND is_active = 1 ORDER BY name LIMIT 500"),
    run("SELECT f.id, f.building_id, f.name FROM floors f JOIN buildings b ON b.id = f.building_id WHERE b.campus_id = ? AND f.is_active = 1 AND b.is_active = 1 ORDER BY f.level_number, f.name LIMIT 2000"),
    run("SELECT r.id, r.floor_id, r.name FROM rooms r JOIN floors f ON f.id = r.floor_id JOIN buildings b ON b.id = f.building_id WHERE b.campus_id = ? AND r.is_active = 1 AND f.is_active = 1 AND b.is_active = 1 ORDER BY r.name LIMIT 5000"),
  ]);
  return { entities, streams, groups, categories, organizations, buildings, floors, rooms };
}
