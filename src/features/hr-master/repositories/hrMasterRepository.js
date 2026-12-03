import "server-only";
import { db } from "@/lib/db/mysql";
import { HR_MASTERS, HR_MASTER_LIST_LIMIT, childMastersOf } from "@/features/hr-master/constants/hr-masters";
import { dedupeKey } from "@/features/hr-master/import/clean";

export const LIST_LIMIT = HR_MASTER_LIST_LIMIT; // bounded list (rule 16)

// `master` is an entry of HR_MASTERS: its table and column names are fixed constants, never request input.
const parentOf = (master) => (master.parent ? HR_MASTERS[master.parent.key] : null);

function selectSql(master) {
  const parent = parentOf(master);
  const parentColumns = parent ? `m.${master.parent.column} AS parent_id, p.name AS parent_name` : "NULL AS parent_id, NULL AS parent_name";
  const extraColumn = master.extra ? `m.${master.extra.column} AS extra` : "NULL AS extra";
  const join = parent ? `JOIN ${parent.table} p ON p.id = m.${master.parent.column}` : "";
  return `SELECT m.id, m.campus_id, m.name, ${parentColumns}, ${extraColumn}, m.is_active FROM ${master.table} m ${join}`;
}

// The list is always limited to one campus (the actor's).
export async function listRows(master, campusId, conn = db) {
  const [rows] = await conn.execute(`${selectSql(master)} WHERE m.campus_id = ? ORDER BY m.name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

// Active rows of one campus only, for the option lists of other screens (bounded). `includeIds` adds the rows of those ids (same campus),
// active or not: a value saved earlier and deactivated since must still be shown by the screen that holds it.
export async function listActiveRows(master, campusId, includeIds = [], conn = db) {
  const ids = [...new Set(includeIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))].slice(0, 50);
  const include = ids.length ? ` OR m.id IN (${ids.map(() => "?").join(", ")})` : "";
  const [rows] = await conn.execute(`${selectSql(master)} WHERE m.campus_id = ? AND (m.is_active = 1${include}) ORDER BY m.name LIMIT ${LIST_LIMIT}`, [campusId, ...ids]);
  return rows;
}

export async function getRow(master, id, conn = db) {
  const [rows] = await conn.execute(`${selectSql(master)} WHERE m.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// The name is unique inside its parent (inside the campus for a flat list), ignoring case, spaces, punctuation and Latin accents
// ("B.A" = "BA"). The unique key only covers case and accents, so the rest is compared here on the siblings (bounded: one parent
// or one flat list).
export async function findByName(master, campusId, name, parentId, conn = db) {
  const key = dedupeKey(name);
  const [rows] = master.parent
    ? await conn.execute(`SELECT id, name FROM ${master.table} WHERE ${master.parent.column} = ? LIMIT ${LIST_LIMIT}`, [parentId])
    : await conn.execute(`SELECT id, name FROM ${master.table} WHERE campus_id = ? LIMIT ${LIST_LIMIT}`, [campusId]);
  const match = rows.find((row) => dedupeKey(row.name) === key);
  return match ? { id: match.id } : null;
}

// The rows a parent can be chosen from (active ones are offered for a new row; the service refuses an inactive parent).
export async function listParentOptions(master, campusId, conn = db) {
  const parent = parentOf(master);
  if (!parent) return [];
  const [rows] = await conn.execute(`SELECT id, name, is_active FROM ${parent.table} WHERE campus_id = ? ORDER BY name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

// Active rows of every list that has `master` as its parent (a state still has active districts, ...).
export async function countActiveChildren(master, id, conn = db) {
  let total = 0;
  for (const child of childMastersOf(master)) {
    const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM ${child.table} WHERE ${child.parent.column} = ? AND is_active = 1`, [id]);
    total += Number(row.n);
  }
  return total;
}

export async function insertRow(master, d, conn = db) {
  const columns = ["campus_id", "name", "created_by"];
  const values = [d.campusId, d.name, d.createdBy];
  if (master.parent) {
    columns.push(master.parent.column);
    values.push(d.parentId);
  }
  if (master.extra) {
    columns.push(master.extra.column);
    values.push(d.extra ?? null);
  }
  const [result] = await conn.execute(`INSERT INTO ${master.table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`, values);
  return result.insertId;
}

export async function updateRow(master, id, d, conn = db) {
  const sets = ["name = ?", "is_active = ?", "updated_by = ?"];
  const values = [d.name, d.isActive ? 1 : 0, d.updatedBy];
  if (master.parent) {
    sets.push(`${master.parent.column} = ?`);
    values.push(d.parentId);
  }
  if (master.extra) {
    sets.push(`${master.extra.column} = ?`);
    values.push(d.extra ?? null);
  }
  await conn.execute(`UPDATE ${master.table} SET ${sets.join(", ")} WHERE id = ?`, [...values, id]);
}

// The active localities of one district, found by the state's and the district's names (the patient form holds names, not ids), for the
// registration address. Bounded; a district holds a few hundred.
export async function listActiveLocalitiesOf(campusId, stateName, districtName, conn = db) {
  const [rows] = await conn.execute(
    `SELECT l.name, l.pincode FROM localities l
     JOIN districts d ON d.id = l.district_id
     JOIN states s ON s.id = d.state_id
     WHERE l.campus_id = ? AND l.is_active = 1 AND d.is_active = 1 AND s.is_active = 1 AND s.name = ? AND d.name = ?
     ORDER BY l.name LIMIT 2000`,
    [campusId, stateName, districtName],
  );
  return rows;
}

// Active localities whose name starts with / contains the typed text, with district and state: typing a city / town on the registration form
// offers these and a pick fills the pincode, district and state. Names starting with the text come first. Bounded.
export async function searchActiveLocalities(campusId, text, conn = db) {
  const like = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
  const prefix = `${text.replace(/[\\%_]/g, "\\$&")}%`;
  const [rows] = await conn.execute(
    `SELECT l.name, l.pincode, d.name AS district, s.name AS state FROM localities l
     JOIN districts d ON d.id = l.district_id
     JOIN states s ON s.id = d.state_id
     WHERE l.campus_id = ? AND l.is_active = 1 AND d.is_active = 1 AND s.is_active = 1 AND l.name LIKE ?
     ORDER BY (l.name LIKE ?) DESC, l.name LIMIT 30`,
    [campusId, like, prefix],
  );
  return rows;
}

// Every active locality that has this pincode, with its district and state: typing a pincode on the registration form fills the rest of the
// address from these. A pincode belongs to one district, but the rows are returned as they are (nothing is guessed). Bounded.
export async function listActiveLocalitiesByPincode(campusId, pincode, conn = db) {
  const [rows] = await conn.execute(
    `SELECT l.name, l.pincode, d.name AS district, s.name AS state FROM localities l
     JOIN districts d ON d.id = l.district_id
     JOIN states s ON s.id = d.state_id
     WHERE l.campus_id = ? AND l.is_active = 1 AND d.is_active = 1 AND s.is_active = 1 AND l.pincode = ?
     ORDER BY l.name LIMIT 200`,
    [campusId, pincode],
  );
  return rows;
}
