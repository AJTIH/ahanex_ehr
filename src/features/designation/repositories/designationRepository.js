import "server-only";
import { db } from "@/lib/db/mysql";

const LIST_LIMIT = 1000; // bounded list (rule 16)

const COLUMNS = "g.id, g.organization_id, o.campus_id, o.name AS organization_name, g.code, g.name, g.is_active, g.seniority_level_id, sl.name AS seniority_level_name, sl.level_rank AS seniority_level_rank";
const FROM = "FROM designations g JOIN organizations o ON o.id = g.organization_id LEFT JOIN seniority_levels sl ON sl.id = g.seniority_level_id";

// `where` is { sql, params } from scopeSql(); the list is always limited to one campus (the actor's).
export async function listDesignations(where, campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} ${FROM} WHERE o.campus_id = ? AND ${where.sql} ORDER BY o.id, g.name LIMIT ${LIST_LIMIT}`,
    [campusId, ...where.params],
  );
  return rows;
}

export async function getDesignation(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE g.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function findByName(organizationId, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM designations WHERE organization_id = ? AND name = ? LIMIT 1", [organizationId, name]);
  return rows[0] ?? null;
}

export async function insertDesignation(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO designations (organization_id, code, name, seniority_level_id, created_by) VALUES (?, ?, ?, ?, ?)",
    [d.organizationId, d.code, d.name, d.seniorityLevelId ?? null, d.createdBy],
  );
  return result.insertId;
}

export async function updateDesignation(id, d, conn = db) {
  await conn.execute("UPDATE designations SET name = ?, is_active = ?, seniority_level_id = ?, updated_by = ? WHERE id = ?", [d.name, d.isActive ? 1 : 0, d.seniorityLevelId ?? null, d.updatedBy, id]);
}

// Ids of the ACTIVE designations of the campus whose seniority level has a rank of at least `minRank` ("Assistant Manager or above").
// A designation with no level never matches: no level means not senior. Bounded (rule 16).
export async function listAtOrAboveRank(campusId, minRank, conn = db) {
  const [rows] = await conn.execute(
    `SELECT g.id FROM designations g
       JOIN organizations o ON o.id = g.organization_id
       JOIN seniority_levels sl ON sl.id = g.seniority_level_id
      WHERE o.campus_id = ? AND g.is_active = 1 AND sl.level_rank >= ?
      ORDER BY g.id LIMIT 5000`,
    [campusId, minRank],
  );
  return rows.map((row) => Number(row.id));
}

export async function getOrganization(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, code, name, is_active FROM organizations WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function listOrganizations(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, campus_id, code, name FROM organizations WHERE campus_id = ? AND is_active = 1 ORDER BY id",
    [campusId],
  );
  return rows;
}
