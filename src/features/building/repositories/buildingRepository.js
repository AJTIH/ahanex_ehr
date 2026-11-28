import "server-only";
import { db } from "@/lib/db/mysql";

const LIST_LIMIT = 1000; // bounded list (rule 16)

const COLUMNS = "a.id, a.campus_id, a.organization_id, o.name AS organization_name, a.code, a.name, a.is_active";
const FROM = "FROM buildings a LEFT JOIN organizations o ON o.id = a.organization_id";
const CAMPUS = "a.campus_id";

// The list is always limited to one campus (the actor's).
export async function listBuildings(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE ${CAMPUS} = ? ORDER BY a.name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function getBuilding(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE a.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// A name is unique within the campus.
export async function findByName(campusId, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM buildings WHERE campus_id = ? AND name = ? LIMIT 1", [campusId, name]);
  return rows[0] ?? null;
}

export async function insertBuilding(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO buildings (campus_id, organization_id, code, name, created_by) VALUES (?, ?, ?, ?, ?)", [
    d.campusId,
    d.organizationId ?? null,
    d.code,
    d.name,
    d.createdBy,
  ]);
  return result.insertId;
}

export async function updateBuilding(id, d, conn = db) {
  await conn.execute("UPDATE buildings SET name = ?, organization_id = ?, is_active = ?, updated_by = ? WHERE id = ?", [
    d.name,
    d.organizationId ?? null,
    d.isActive ? 1 : 0,
    d.updatedBy,
    id,
  ]);
}

// The organization a building is given to.
export async function getOrganization(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, code, name, is_active FROM organizations WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

// The active organizations of the campus, for the form's choice list.
export async function listOrganizations(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT id, name FROM organizations WHERE campus_id = ? AND is_active = 1 ORDER BY id", [campusId]);
  return rows;
}


// How many active floors still depend on this building: used to refuse deactivating it while it is in use.
export async function countActiveChildren(id, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM floors WHERE building_id = ? AND is_active = 1", [id]);
  return Number(row.n);
}
