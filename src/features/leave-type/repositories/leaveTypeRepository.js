import "server-only";
import { db } from "@/lib/db/mysql";
import { dedupeKey } from "@/features/hr-master/import/clean";

const LIST_LIMIT = 500; // bounded list (rule 16); a campus has a few dozen leave types at most
const COLUMNS = "id, campus_id, code, name, is_paid, half_day_allowed, counts_for_weekly_off, gender_restriction, doctors_only, year_basis, exempt_from_day_limits, requires_director, attendance_code, half_day_code, half_day_no_punch_code, is_active";
// The row's change time as a text token ('2026-11-22T10:15:30.123Z'): what a screen loads is exactly what the next save compares.
const TOKEN = "CONCAT(DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%s.'), LPAD(FLOOR(MICROSECOND(updated_at) / 1000), 3, '0'), 'Z')";
const ENTITLEMENT_COLUMNS = "employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi, note";

const like = (search) => `%${String(search).replace(/[\\%_]/g, "\\$&")}%`;

// A page of the campus's leave types (code order). limit/offset are integers the service has already clamped.
export async function listRows(campusId, { search = "", limit = 100, offset = 0 } = {}, conn = db) {
  const where = search ? "AND (code LIKE ? OR name LIKE ?)" : "";
  const params = search ? [campusId, like(search), like(search)] : [campusId];
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM leave_types WHERE campus_id = ? ${where} ORDER BY code LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
  return rows;
}

export async function countRows(campusId, { search = "" } = {}, conn = db) {
  const where = search ? "AND (code LIKE ? OR name LIKE ?)" : "";
  const params = search ? [campusId, like(search), like(search)] : [campusId];
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM leave_types WHERE campus_id = ? ${where}`, params);
  return Number(row.n);
}

export async function getRow(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS}, ${TOKEN} AS updated_token FROM leave_types WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// Locks the row until the caller's transaction ends, so the checks that follow (and the stale-save guard) cannot go stale.
export async function getRowForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS}, ${TOKEN} AS updated_token FROM leave_types WHERE id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

export async function listActive(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM leave_types WHERE campus_id = ? AND is_active = 1 ORDER BY code LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

// The active leave types with their stale-save token, in one query (the category screen reads every type at once).
export async function listActiveWithTokens(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS}, ${TOKEN} AS updated_token FROM leave_types WHERE campus_id = ? AND is_active = 1 ORDER BY code LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function findByCode(campusId, code, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM leave_types WHERE campus_id = ? AND code = ? LIMIT 1", [campusId, code]);
  return rows[0] ?? null;
}

// A name is a duplicate when it differs only by case, spaces or punctuation.
export async function findByName(campusId, name, conn = db) {
  const key = dedupeKey(name);
  const [rows] = await conn.execute(`SELECT id, name FROM leave_types WHERE campus_id = ? LIMIT ${LIST_LIMIT}`, [campusId]);
  const match = rows.find((row) => dedupeKey(row.name) === key);
  return match ? { id: match.id } : null;
}

export async function insertRow(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO leave_types (campus_id, code, name, is_paid, half_day_allowed, counts_for_weekly_off, gender_restriction, doctors_only, year_basis, exempt_from_day_limits, requires_director, attendance_code, half_day_code, half_day_no_punch_code, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.code, d.name, d.isPaid ? 1 : 0, d.halfDayAllowed ? 1 : 0, d.countsForWeeklyOff ? 1 : 0, d.genderRestriction, d.doctorsOnly ? 1 : 0, d.yearBasis ?? "COMMON_DATE", d.exemptFromDayLimits ? 1 : 0, d.requiresDirector ? 1 : 0, d.attendanceCode ?? null, d.halfDayCode ?? null, d.halfDayNoPunchCode ?? null, d.createdBy],
  );
  return result.insertId;
}

export async function updateRow(id, d, conn = db) {
  await conn.execute(
    "UPDATE leave_types SET name = ?, is_paid = ?, half_day_allowed = ?, counts_for_weekly_off = ?, gender_restriction = ?, doctors_only = ?, year_basis = COALESCE(?, year_basis), exempt_from_day_limits = ?, requires_director = ?, attendance_code = ?, half_day_code = ?, half_day_no_punch_code = ?, is_active = ?, updated_by = ? WHERE id = ?",
    [d.name, d.isPaid ? 1 : 0, d.halfDayAllowed ? 1 : 0, d.countsForWeeklyOff ? 1 : 0, d.genderRestriction, d.doctorsOnly ? 1 : 0, d.yearBasis ?? null, d.exemptFromDayLimits ? 1 : 0, d.requiresDirector ? 1 : 0, d.attendanceCode ?? null, d.halfDayCode ?? null, d.halfDayNoPunchCode ?? null, d.isActive ? 1 : 0, d.updatedBy, id],
  );
}

export async function setActive(id, isActive, updatedBy, conn = db) {
  await conn.execute("UPDATE leave_types SET is_active = ?, updated_by = ? WHERE id = ?", [isActive ? 1 : 0, updatedBy, id]);
}

// Moves the row's change time strictly forward (NOW(3) is UTC: the pool pins every connection to UTC) and returns the new token.
// Used when the entitlements change, because they live in another table: a dialog opened before the change is then refused as stale.
export async function bumpToken(id, updatedBy, conn) {
  await conn.execute("UPDATE leave_types SET updated_at = GREATEST(NOW(3), updated_at + INTERVAL 1000 MICROSECOND), updated_by = ? WHERE id = ?", [updatedBy, id]);
  const [[row]] = await conn.execute(`SELECT ${TOKEN} AS updated_token FROM leave_types WHERE id = ?`, [id]);
  return row.updated_token;
}

export async function listEntitlements(leaveTypeId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${ENTITLEMENT_COLUMNS} FROM leave_entitlements WHERE leave_type_id = ? LIMIT ${LIST_LIMIT}`, [leaveTypeId]);
  return rows;
}

// Every stored rule of ONE employment category across the campus's leave types, in one query (leave_type_id says which type).
export async function listEntitlementsOfCategory(campusId, employmentCategoryId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT e.leave_type_id, ${ENTITLEMENT_COLUMNS.split(", ").map((column) => `e.${column}`).join(", ")}
       FROM leave_entitlements e
       JOIN leave_types t ON t.id = e.leave_type_id
      WHERE t.campus_id = ? AND e.employment_category_id = ?
      LIMIT ${LIST_LIMIT}`,
    [campusId, employmentCategoryId],
  );
  return rows;
}

export async function upsertEntitlement(leaveTypeId, e, userId, conn = db) {
  await conn.execute(
    `INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi, note, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE days_per_year = VALUES(days_per_year), credit_mode = VALUES(credit_mode), min_service_months = VALUES(min_service_months),
       max_balance = VALUES(max_balance), lapses_at_year_end = VALUES(lapses_at_year_end), excludes_esi = VALUES(excludes_esi), note = VALUES(note), updated_by = VALUES(updated_by)`,
    [leaveTypeId, e.employmentCategoryId, e.daysPerYear, e.creditMode, e.minServiceMonths, e.maxBalance, e.lapsesAtYearEnd ? 1 : 0, e.excludesEsi ? 1 : 0, e.note, userId, userId],
  );
}

export async function deleteEntitlement(leaveTypeId, employmentCategoryId, conn = db) {
  await conn.execute("DELETE FROM leave_entitlements WHERE leave_type_id = ? AND employment_category_id = ?", [leaveTypeId, employmentCategoryId]);
}
