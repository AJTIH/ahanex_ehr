import "server-only";
import { db } from "@/lib/db/mysql";

// DATE is read as 'YYYY-MM-DD' text, so no time zone can move the day.
const COLUMNS = "id, campus_id, DATE_FORMAT(holiday_date, '%Y-%m-%d') AS holiday_date, name, holiday_type, is_active";
// The row's change time as a text token ('2026-11-22T10:15:30.123Z'): what a screen loads is exactly what the next save compares.
const TOKEN = "CONCAT(DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%s.'), LPAD(FLOOR(MICROSECOND(updated_at) / 1000), 3, '0'), 'Z')";
const MATRIX_LIMIT = 1000; // a campus has a few dozen institutions at most
const flag = (value) => (value ? 1 : 0);
const bounds = (year) => [`${year}-01-01`, `${year}-12-31`];

// The institution filter: a holiday matches when it has no institution rows (every institution) or a row for the chosen one.
function filterSql(campusId, { year, organizationId = null }) {
  const [from, to] = bounds(year);
  const params = [campusId, from, to];
  let sql = "campus_id = ? AND holiday_date BETWEEN ? AND ?";
  if (organizationId) {
    sql += ` AND (NOT EXISTS (SELECT 1 FROM holiday_organizations ho WHERE ho.holiday_id = holidays.id)
      OR EXISTS (SELECT 1 FROM holiday_organizations ho WHERE ho.holiday_id = holidays.id AND ho.organization_id = ?))`;
    params.push(organizationId);
  }
  return { sql, params };
}

// A page of the campus's holidays of one year (date order), optionally for one institution. limit/offset are integers the service has clamped
// (rule 16: bounded by date and by page).
export async function listRows(campusId, { year, organizationId = null, limit = 100, offset = 0 }, conn = db) {
  const where = filterSql(campusId, { year, organizationId });
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM holidays WHERE ${where.sql} ORDER BY holiday_date, name, id LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    where.params,
  );
  return rows;
}

export async function countRows(campusId, { year, organizationId = null }, conn = db) {
  const where = filterSql(campusId, { year, organizationId });
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM holidays WHERE ${where.sql}`, where.params);
  return Number(row.n);
}

export async function getRow(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS}, ${TOKEN} AS updated_token FROM holidays WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// Locks the row until the caller's transaction ends, so the checks that follow (and the stale-save guard) cannot go stale.
export async function getRowForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS}, ${TOKEN} AS updated_token FROM holidays WHERE id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

// The same day and name in the campus (the column collation decides what "same" is, exactly as the UNIQUE does), optionally leaving one row out.
export async function findDuplicate(campusId, holidayDate, name, excludeId = null, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM holidays WHERE campus_id = ? AND holiday_date = ? AND name = ? AND id <> ? LIMIT 1", [campusId, holidayDate, name, excludeId ?? 0]);
  return rows[0] ?? null;
}

export async function insertRow(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO holidays (campus_id, holiday_date, name, holiday_type, created_by) VALUES (?, ?, ?, ?, ?)", [
    d.campusId,
    d.holidayDate,
    d.name,
    d.holidayType,
    d.createdBy,
  ]);
  return result.insertId;
}

export async function updateRow(id, d, conn = db) {
  await conn.execute("UPDATE holidays SET holiday_date = ?, name = ?, holiday_type = ?, is_active = ?, updated_by = ? WHERE id = ?", [
    d.holidayDate,
    d.name,
    d.holidayType,
    flag(d.isActive),
    d.updatedBy,
    id,
  ]);
}

export async function setActive(id, isActive, updatedBy, conn = db) {
  await conn.execute("UPDATE holidays SET is_active = ?, updated_by = ? WHERE id = ?", [flag(isActive), updatedBy, id]);
}

// Moves the row's change time strictly forward (NOW(3) is UTC: the pool pins every connection to UTC) and returns the new token.
// Used when the institution set changes, because it lives in another table: a dialog opened before the change is then refused as stale.
export async function bumpToken(id, updatedBy, conn) {
  await conn.execute("UPDATE holidays SET updated_at = GREATEST(NOW(3), updated_at + INTERVAL 1000 MICROSECOND), updated_by = ? WHERE id = ?", [updatedBy, id]);
  const [[row]] = await conn.execute(`SELECT ${TOKEN} AS updated_token FROM holidays WHERE id = ?`, [id]);
  return row.updated_token;
}

export async function listOrganizationIds(holidayId, conn = db) {
  const [rows] = await conn.execute(`SELECT organization_id FROM holiday_organizations WHERE holiday_id = ? ORDER BY organization_id LIMIT ${MATRIX_LIMIT}`, [holidayId]);
  return rows.map((row) => Number(row.organization_id));
}

// One statement for the added set; the primary key (holiday, organization) makes a repeat impossible.
export async function insertOrganizations(holidayId, organizationIds, createdBy, conn = db) {
  if (organizationIds.length === 0) return;
  const marks = organizationIds.map(() => "(?, ?, ?)").join(", ");
  await conn.execute(`INSERT INTO holiday_organizations (holiday_id, organization_id, created_by) VALUES ${marks}`, organizationIds.flatMap((id) => [holidayId, id, createdBy]));
}

export async function deleteOrganizations(holidayId, organizationIds, conn = db) {
  if (organizationIds.length === 0) return;
  const marks = organizationIds.map(() => "?").join(", ");
  await conn.execute(`DELETE FROM holiday_organizations WHERE holiday_id = ? AND organization_id IN (${marks})`, [holidayId, ...organizationIds]);
}

// The institution names of a page's holidays in ONE query (no N+1): rows { holiday_id, organization_id, name } in name order.
// The ids are the page's holidays (at most 200, each with at most 50 institutions), so the result is bounded.
export async function listInstitutionNames(holidayIds, conn = db) {
  if (holidayIds.length === 0) return [];
  const marks = holidayIds.map(() => "?").join(", ");
  const [rows] = await conn.execute(
    `SELECT ho.holiday_id, ho.organization_id, o.name
       FROM holiday_organizations ho JOIN organizations o ON o.id = ho.organization_id
      WHERE ho.holiday_id IN (${marks}) ORDER BY o.name, o.id LIMIT 10000`,
    holidayIds,
  );
  return rows;
}
