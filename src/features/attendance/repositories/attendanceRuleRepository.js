import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only; no rules. Rows come back in camelCase with ids as numbers and flags as booleans.
const LIST_LIMIT = 200;
// The row's change time as a text token ('2026-11-25T10:15:30.123Z'): what a screen loads is exactly what the next save compares.
const TOKEN = "CONCAT(DATE_FORMAT(r.updated_at, '%Y-%m-%dT%H:%i:%s.'), LPAD(FLOOR(MICROSECOND(r.updated_at) / 1000), 3, '0'), 'Z')";
const COLUMNS = `r.id, r.campus_id, r.code, r.name, r.organization_id, o.name AS organization_name, r.late_grace_day_minutes, r.late_grace_month_minutes, r.late_penalty,
  r.early_tolerance_minutes, r.early_penalty, r.missed_punch_treatment, r.regularize_within_days, r.double_tap_minutes, r.window_before_minutes, r.window_after_minutes,
  r.is_active, ${TOKEN} AS updated_token`;
const FROM = "FROM attendance_rules r LEFT JOIN organizations o ON o.id = r.organization_id";

const toRule = (r) =>
  r && {
    id: Number(r.id),
    campusId: Number(r.campus_id),
    code: r.code,
    name: r.name,
    organizationId: r.organization_id === null ? null : Number(r.organization_id),
    organizationName: r.organization_name ?? null,
    lateGraceDayMinutes: Number(r.late_grace_day_minutes),
    lateGraceMonthMinutes: Number(r.late_grace_month_minutes),
    latePenalty: r.late_penalty,
    earlyToleranceMinutes: Number(r.early_tolerance_minutes),
    earlyPenalty: r.early_penalty,
    missedPunchTreatment: r.missed_punch_treatment,
    regularizeWithinDays: Number(r.regularize_within_days),
    doubleTapMinutes: Number(r.double_tap_minutes),
    windowBeforeMinutes: Number(r.window_before_minutes),
    windowAfterMinutes: Number(r.window_after_minutes),
    isActive: Number(r.is_active) === 1,
    updatedToken: r.updated_token,
  };

const limitOf = (value, max) => Math.min(Math.max(Math.trunc(Number(value)) || 1, 1), max);

// The default rule first, then by organization name and code.
export async function listRows(campusId, { limit = 100, offset = 0 } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} ${FROM} WHERE r.campus_id = ? ORDER BY (r.organization_id IS NULL) DESC, o.name, r.code LIMIT ${limitOf(limit, LIST_LIMIT)} OFFSET ${Math.max(Math.trunc(Number(offset)) || 0, 0)}`,
    [campusId],
  );
  return rows.map(toRule);
}

export async function countRows(campusId, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM attendance_rules WHERE campus_id = ?", [campusId]);
  return Number(row.n);
}

export async function getRow(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE r.id = ? LIMIT 1`, [id]);
  return toRule(rows[0]) ?? null;
}

// Locks the row until the caller's transaction ends, so the checks that follow (and the stale-save guard) cannot go stale.
export async function getRowForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE r.id = ? LIMIT 1 FOR UPDATE`, [id]);
  return toRule(rows[0]) ?? null;
}

export async function findByCode(campusId, code, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM attendance_rules WHERE campus_id = ? AND code = ? LIMIT 1", [campusId, code]);
  return rows[0] ? Number(rows[0].id) : null;
}

// The ACTIVE rule of one scope: an organization id, or null for the default. `exceptId` leaves a row out (the one being changed).
export async function findActiveForScope(campusId, organizationId, exceptId = 0, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE r.campus_id = ? AND r.is_active = 1 AND r.organization_id <=> ? AND r.id <> ? LIMIT 1`, [campusId, organizationId, exceptId]);
  return toRule(rows[0]) ?? null;
}

export async function organizationInCampus(campusId, organizationId, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM organizations WHERE id = ? AND campus_id = ? LIMIT 1", [organizationId, campusId]);
  return rows.length > 0;
}

const params = (d) => [
  d.name, d.organizationId, d.lateGraceDayMinutes, d.lateGraceMonthMinutes, d.latePenalty, d.earlyToleranceMinutes, d.earlyPenalty, d.missedPunchTreatment,
  d.regularizeWithinDays, d.doubleTapMinutes, d.windowBeforeMinutes, d.windowAfterMinutes, d.isActive ? 1 : 0,
];

export async function insertRow(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO attendance_rules (campus_id, code, name, organization_id, late_grace_day_minutes, late_grace_month_minutes, late_penalty, early_tolerance_minutes, early_penalty,
       missed_punch_treatment, regularize_within_days, double_tap_minutes, window_before_minutes, window_after_minutes, is_active, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.code, ...params(d), d.createdBy, d.createdBy],
  );
  return Number(result.insertId);
}

// The code never changes. updated_at moves strictly forward (the stale-save token).
export async function updateRow(id, d, userId, conn = db) {
  await conn.execute(
    `UPDATE attendance_rules SET name = ?, organization_id = ?, late_grace_day_minutes = ?, late_grace_month_minutes = ?, late_penalty = ?, early_tolerance_minutes = ?,
       early_penalty = ?, missed_punch_treatment = ?, regularize_within_days = ?, double_tap_minutes = ?, window_before_minutes = ?, window_after_minutes = ?, is_active = ?,
       updated_at = GREATEST(NOW(3), updated_at + INTERVAL 1000 MICROSECOND), updated_by = ? WHERE id = ?`,
    [...params(d), userId, id],
  );
}

// The organizations of the campus (names only), for the rule form's organization choice.
export async function listOrganizations(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT id, name FROM organizations WHERE campus_id = ? ORDER BY name LIMIT 100", [campusId]);
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}
