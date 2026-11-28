import "server-only";
import { db } from "@/lib/db/mysql";
import { scopeSql } from "@/lib/auth/scope";

// SQL only; no rules, no rights. DATE columns come back as 'YYYY-MM-DD' text, ids as numbers, flags as booleans. Employees are
// identified by Emp No (employees.employee_no) only: the internal employments.emp_id is never selected.
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
// The stale-save token of a roster period: its change time, to the millisecond, as UTC text (same shape as the shift master).
const TOKEN = "CONCAT(DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%s.'), LPAD(FLOOR(MICROSECOND(updated_at) / 1000), 3, '0'), 'Z')";
const FOREVER = "CAST('9999-12-31' AS DATE)";

const DEPARTMENT_LIMIT = 1000; // a campus has hundreds of departments at most
const SHIFT_LIMIT = 500;
const HOLIDAY_LIMIT = 100; // a 31-day range
const PEOPLE_MAX = 5000; // hard ceiling on one department's people (rule 16)
const ENTRY_LIMIT = 100000; // 50 people x 31 days x a few slots, or a whole department-month for a copy
const CHUNK = 500;

const limitOf = (value, max) => Math.min(Math.max(Math.trunc(Number(value)) || 1, 1), max);
const offsetOf = (value) => Math.max(Math.trunc(Number(value)) || 0, 0);
const marks = (n) => Array.from({ length: n }, () => "?").join(", ");
const likeEscape = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
const chunks = (list, size = CHUNK) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

const toPeriod = (r) =>
  r && {
    id: Number(r.id),
    status: r.status,
    token: r.token,
    entryCount: Number(r.entry_count),
    publishedAt: r.published_at ?? null,
    month: r.month,
  };
const PERIOD_COLUMNS = `id, status, ${TOKEN} AS token, entry_count, ${DAY("period_month")} AS month, DATE_FORMAT(published_at, '%Y-%m-%dT%H:%i:%s.000Z') AS published_at`;

const toDepartment = (r) =>
  r && {
    id: Number(r.id),
    organizationId: Number(r.organization_id),
    organizationName: r.organization_name,
    name: r.name,
    parentDepartmentId: r.parent_department_id == null ? null : Number(r.parent_department_id),
    hasChildren: Number(r.child_count) > 0,
    isActive: Number(r.is_active) === 1,
  };
const DEPARTMENT_COLUMNS = `d.id, d.organization_id, o.name AS organization_name, d.name, d.parent_department_id, d.is_active,
       (SELECT COUNT(*) FROM departments c WHERE c.parent_department_id = d.id AND c.is_active = 1) AS child_count`;

// ---- departments, approved duty codes, holidays ----

// The department when it belongs to the campus (through its organization), else null.
export async function getDepartment(campusId, departmentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${DEPARTMENT_COLUMNS} FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE d.id = ? AND o.campus_id = ? LIMIT 1`,
    [departmentId, campusId],
  );
  return toDepartment(rows[0]) ?? null;
}

// Active departments inside `scope` (a resolveScope() result): the WHERE is scoped in SQL, never filtered afterwards.
export async function listDepartments(campusId, { scope, user }, conn = db) {
  const scoped = scopeSql(scope, { organization: "d.organization_id", department: "d.id" }, user);
  const [rows] = await conn.execute(
    `SELECT ${DEPARTMENT_COLUMNS} FROM departments d JOIN organizations o ON o.id = d.organization_id
      WHERE o.campus_id = ? AND d.is_active = 1 AND ${scoped.sql}
      ORDER BY o.name, d.name LIMIT ${DEPARTMENT_LIMIT}`,
    [campusId, ...scoped.params],
  );
  return rows.map(toDepartment);
}

// The duty codes a department may use: its approved matrix (department_shifts), active shifts only.
export async function listApprovedShifts(departmentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT s.id, s.code, s.name, s.kind, TIME_FORMAT(s.start_time, '%H:%i') AS start_time, TIME_FORMAT(s.end_time, '%H:%i') AS end_time
       FROM department_shifts ds JOIN shifts s ON s.id = ds.shift_id
      WHERE ds.department_id = ? AND s.is_active = 1
      ORDER BY FIELD(s.kind, 'WORK', 'WEEKLY_OFF', 'OTHER_OFF'), s.code LIMIT ${SHIFT_LIMIT}`,
    [departmentId],
  );
  return rows.map((r) => ({ id: Number(r.id), code: r.code, name: r.name, kind: r.kind, startTime: r.start_time, endTime: r.end_time }));
}

// Active holidays of the campus in the range that apply to the organization (no holiday_organizations rows = every organization).
export async function listHolidays(campusId, organizationId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${DAY("h.holiday_date")} AS day, h.name FROM holidays h
      WHERE h.campus_id = ? AND h.is_active = 1 AND h.holiday_date BETWEEN ? AND ?
        AND (NOT EXISTS (SELECT 1 FROM holiday_organizations x WHERE x.holiday_id = h.id)
             OR EXISTS (SELECT 1 FROM holiday_organizations x WHERE x.holiday_id = h.id AND x.organization_id = ?))
      ORDER BY h.holiday_date, h.id LIMIT ${HOLIDAY_LIMIT}`,
    [campusId, from, to, organizationId],
  );
  return rows.map((r) => ({ date: r.day, name: r.name }));
}

// ---- people of a department ----

// Employments that have an assignment in the department on any day of [from, to] while the employment is live. One row each,
// ordered by Emp No (numeric), paged. Emp No and name come from the employment's latest term.
const PEOPLE_FROM = `FROM employments m
       JOIN persons p ON p.id = m.person_id
       JOIN employees e ON e.id = (SELECT x.id FROM employees x WHERE x.employment_id = m.id ORDER BY x.term_start DESC, x.id DESC LIMIT 1)`;
function peopleWhere(campusId, departmentId, from, to, search) {
  const params = [campusId, to, from, departmentId, to, from];
  let sql = `m.campus_id = ? AND m.started_on <= ? AND COALESCE(m.ended_on, ${FOREVER}) >= ?
        AND EXISTS (SELECT 1 FROM employment_assignments a JOIN employees t ON t.id = a.employee_id
                     WHERE t.employment_id = m.id AND a.department_id = ? AND a.effective_from <= ? AND COALESCE(a.effective_to, ${FOREVER}) >= ?)`;
  const text = String(search ?? "").trim();
  if (text) {
    sql += " AND (e.employee_no LIKE ? OR p.full_name LIKE ?)";
    params.push(`${likeEscape(text)}%`, `%${likeEscape(text)}%`);
  }
  return { sql, params };
}
const toPerson = (r) => ({ employmentId: Number(r.employment_id), empNo: r.employee_no, fullName: r.full_name });

export async function listPeople(campusId, departmentId, from, to, { search = "", limit = 50, offset = 0 } = {}, conn = db) {
  const where = peopleWhere(campusId, departmentId, from, to, search);
  const [rows] = await conn.execute(
    `SELECT m.id AS employment_id, e.employee_no, p.full_name ${PEOPLE_FROM} WHERE ${where.sql}
      ORDER BY CAST(e.employee_no AS UNSIGNED), e.employee_no, m.id LIMIT ${limitOf(limit, 200)} OFFSET ${offsetOf(offset)}`,
    where.params,
  );
  const [[count]] = await conn.execute(`SELECT COUNT(*) AS total ${PEOPLE_FROM} WHERE ${where.sql}`, where.params);
  return { rows: rows.map(toPerson), total: Number(count.total) };
}

// The whole department for a copy (no paging), at most `limit` (<= 5000) people.
export async function listPeopleAll(campusId, departmentId, from, to, limit = PEOPLE_MAX, conn = db) {
  const where = peopleWhere(campusId, departmentId, from, to, "");
  const [rows] = await conn.execute(
    `SELECT m.id AS employment_id, e.employee_no, p.full_name ${PEOPLE_FROM} WHERE ${where.sql}
      ORDER BY CAST(e.employee_no AS UNSIGNED), e.employee_no, m.id LIMIT ${limitOf(limit, PEOPLE_MAX)}`,
    where.params,
  );
  return rows.map(toPerson);
}

// The spans of [from, to] in which each employment is assigned to the department AND live (employment dates and the term's own
// dates clip the assignment). One row per span; an employee can have several. `employeeId` is the term of the span and
// `organizationId` the organization of the assignment (an assignment carries its own, effective-dated).
export async function listAssignmentWindows(departmentId, employmentIds, from, to, conn = db) {
  if (employmentIds.length === 0) return [];
  const [rows] = await conn.execute(
    `SELECT m.id AS employment_id, t.id AS employee_id, a.organization_id,
            ${DAY("GREATEST(a.effective_from, m.started_on, t.term_start, CAST(? AS DATE))")} AS from_day,
            ${DAY(`LEAST(COALESCE(a.effective_to, ${FOREVER}), COALESCE(m.ended_on, ${FOREVER}), COALESCE(t.term_end, ${FOREVER}), CAST(? AS DATE))`)} AS to_day
       FROM employment_assignments a
       JOIN employees t ON t.id = a.employee_id
       JOIN employments m ON m.id = t.employment_id
      WHERE a.department_id = ? AND m.id IN (${marks(employmentIds.length)})
        AND a.effective_from <= ? AND COALESCE(a.effective_to, ${FOREVER}) >= ?
        AND m.started_on <= ? AND COALESCE(m.ended_on, ${FOREVER}) >= ?
        AND t.term_start <= ? AND COALESCE(t.term_end, ${FOREVER}) >= ?
      ORDER BY m.id, from_day LIMIT ${ENTRY_LIMIT}`,
    [from, to, departmentId, ...employmentIds, to, from, to, from, to, from],
  );
  return rows.map((r) => ({ employmentId: Number(r.employment_id), employeeId: Number(r.employee_id), organizationId: Number(r.organization_id), from: r.from_day, to: r.to_day }));
}

// ---- entries ----

const toEntry = (r) => ({ employmentId: Number(r.employment_id), date: r.day, slotNo: Number(r.slot_no), shiftId: Number(r.shift_id), code: r.code });
const ENTRY_SELECT = `SELECT n.employment_id, ${DAY("n.roster_date")} AS day, n.slot_no, n.shift_id, s.code FROM roster_entries n JOIN shifts s ON s.id = n.shift_id`;

// The department's entries for the given employments in [from, to] (every slot).
export async function listEntries(departmentId, employmentIds, from, to, conn = db) {
  if (employmentIds.length === 0) return [];
  const [rows] = await conn.execute(
    `${ENTRY_SELECT} WHERE n.department_id = ? AND n.employment_id IN (${marks(employmentIds.length)}) AND n.roster_date BETWEEN ? AND ?
      ORDER BY n.employment_id, n.roster_date, n.slot_no LIMIT ${ENTRY_LIMIT}`,
    [departmentId, ...employmentIds, from, to],
  );
  return rows.map(toEntry);
}

// A whole department-month (slot 1), draft or published: the source and the target of a copy.
export async function listEntriesForCopy(departmentId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `${ENTRY_SELECT} WHERE n.department_id = ? AND n.roster_date BETWEEN ? AND ? AND n.slot_no = 1
      ORDER BY n.employment_id, n.roster_date LIMIT ${ENTRY_LIMIT}`,
    [departmentId, from, to],
  );
  return rows.map(toEntry);
}

// The current rows of the given cells [{ employmentId, date, slotNo }] in the department, for the history's old values.
export async function getEntriesForCells(departmentId, cells, conn = db) {
  const found = [];
  for (const part of chunks(cells)) {
    const [rows] = await conn.execute(
      `${ENTRY_SELECT} WHERE n.department_id = ? AND (${part.map(() => "(n.employment_id = ? AND n.roster_date = ? AND n.slot_no = ?)").join(" OR ")})`,
      [departmentId, ...part.flatMap((c) => [c.employmentId, c.date, c.slotNo])],
    );
    found.push(...rows.map(toEntry));
  }
  return found;
}

// rows: [{ campusId, periodId, employmentId, employeeId, departmentId, organizationId, date, slotNo, shiftId, source }]
export async function upsertEntries(rows, userId, conn) {
  for (const part of chunks(rows)) {
    await conn.execute(
      `INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id, source, created_by, updated_by)
       VALUES ${part.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}  AS incoming
       ON DUPLICATE KEY UPDATE period_id = incoming.period_id, employee_id = incoming.employee_id, department_id = incoming.department_id,
         organization_id = incoming.organization_id, shift_id = incoming.shift_id, source = incoming.source, updated_by = incoming.updated_by`,
      part.flatMap((r) => [r.campusId, r.periodId, r.employmentId, r.employeeId, r.departmentId, r.organizationId, r.date, r.slotNo, r.shiftId, r.source, userId, userId]),
    );
  }
}

// cells: [{ employmentId, date, slotNo }] - only rows of the department are deleted.
export async function deleteEntries(departmentId, cells, conn) {
  for (const part of chunks(cells)) {
    await conn.execute(
      `DELETE FROM roster_entries WHERE department_id = ? AND (${part.map(() => "(employment_id = ? AND roster_date = ? AND slot_no = ?)").join(" OR ")})`,
      [departmentId, ...part.flatMap((c) => [c.employmentId, c.date, c.slotNo])],
    );
  }
}

// ---- periods ----

export async function getPeriod(departmentId, monthIso, conn = db) {
  const [rows] = await conn.execute(`SELECT ${PERIOD_COLUMNS} FROM roster_periods WHERE department_id = ? AND period_month = ? LIMIT 1`, [departmentId, monthIso]);
  return toPeriod(rows[0]) ?? null;
}

export async function listPeriods(departmentId, months, conn = db) {
  if (months.length === 0) return [];
  const [rows] = await conn.execute(
    `SELECT ${PERIOD_COLUMNS} FROM roster_periods WHERE department_id = ? AND period_month IN (${marks(months.length)}) ORDER BY period_month`,
    [departmentId, ...months],
  );
  return rows.map(toPeriod);
}

export async function getPeriodForUpdate(departmentId, monthIso, conn) {
  const [rows] = await conn.execute(`SELECT ${PERIOD_COLUMNS} FROM roster_periods WHERE department_id = ? AND period_month = ? LIMIT 1 FOR UPDATE`, [departmentId, monthIso]);
  return toPeriod(rows[0]) ?? null;
}

// Creates the month's period when it does not exist; always returns its id. Never changes an existing row.
export async function ensurePeriod({ campusId, departmentId, monthIso, userId }, conn) {
  const [result] = await conn.execute(
    `INSERT INTO roster_periods (campus_id, department_id, period_month, created_by, updated_by) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
    [campusId, departmentId, monthIso, userId, userId],
  );
  return Number(result.insertId);
}

// Recounts the period's entries and moves its change time strictly forward (so the next token differs). Returns the new
// { entryCount, token }.
export async function refreshPeriod(periodId, userId, conn) {
  await conn.execute(
    `UPDATE roster_periods SET entry_count = (SELECT COUNT(*) FROM roster_entries WHERE period_id = ?),
            updated_at = GREATEST(NOW(3), updated_at + INTERVAL 1000 MICROSECOND), updated_by = ? WHERE id = ?`,
    [periodId, userId, periodId],
  );
  const [[row]] = await conn.execute(`SELECT entry_count, ${TOKEN} AS token FROM roster_periods WHERE id = ?`, [periodId]);
  return { entryCount: Number(row.entry_count), token: row.token };
}

export async function markPublished(periodId, userId, conn) {
  await conn.execute(
    `UPDATE roster_periods SET status = 'PUBLISHED', published_at = NOW(3), published_by = ?, first_published_at = COALESCE(first_published_at, NOW(3)),
            updated_at = GREATEST(NOW(3), updated_at + INTERVAL 1000 MICROSECOND), updated_by = ? WHERE id = ?`,
    [userId, userId, periodId],
  );
  const [[row]] = await conn.execute(`SELECT ${TOKEN} AS token FROM roster_periods WHERE id = ?`, [periodId]);
  return row.token;
}

// ---- history (append-only) ----

// rows: [{ campusId, employmentId, date, slotNo, departmentId, periodId, kind, oldShiftId, newShiftId }]
export async function insertHistory(rows, batchId, userId, conn) {
  for (const part of chunks(rows)) {
    await conn.execute(
      `INSERT INTO roster_entry_history (campus_id, employment_id, roster_date, slot_no, department_id, period_id, change_kind, old_shift_id, new_shift_id, batch_id, created_by)
       VALUES ${part.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`,
      part.flatMap((r) => [r.campusId, r.employmentId, r.date, r.slotNo, r.departmentId, r.periodId, r.kind, r.oldShiftId ?? null, r.newShiftId ?? null, batchId, userId]),
    );
  }
}

// One PUBLISHED row per current entry of the period (the "as published" baseline). Returns how many.
export async function insertPublishedBaseline(periodId, batchId, userId, conn) {
  const [result] = await conn.execute(
    `INSERT INTO roster_entry_history (campus_id, employment_id, roster_date, slot_no, department_id, period_id, change_kind, old_shift_id, new_shift_id, batch_id, created_by)
     SELECT campus_id, employment_id, roster_date, slot_no, department_id, period_id, 'PUBLISHED', NULL, shift_id, ?, ? FROM roster_entries WHERE period_id = ?`,
    [batchId, userId, periodId],
  );
  return Number(result.affectedRows);
}

// ---- reads for other modules (published rosters only) ----

// One employment's duty plan for [from, to] as other modules may read it: PUBLISHED periods only (a draft is never read), slot 1, and only while the
// employee is still assigned to the department the entry was written for (an entry left behind by a transfer reads as no roster).
export async function listPublishedDays(employmentId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${DAY("e.roster_date")} AS day, e.slot_no, s.id AS shift_id, s.code, s.name, s.kind, TIME_FORMAT(s.start_time, '%H:%i') AS start_time,
            TIME_FORMAT(s.end_time, '%H:%i') AS end_time, s.crosses_midnight, TIME_FORMAT(s.in_window_start, '%H:%i') AS in_window_start,
            TIME_FORMAT(s.in_window_end, '%H:%i') AS in_window_end, TIME_FORMAT(s.out_window_start, '%H:%i') AS out_window_start,
            TIME_FORMAT(s.out_window_end, '%H:%i') AS out_window_end
       FROM roster_entries e
       JOIN roster_periods p ON p.id = e.period_id AND p.status = 'PUBLISHED'
       JOIN shifts s ON s.id = e.shift_id
      WHERE e.employment_id = ? AND e.slot_no = 1 AND e.roster_date BETWEEN ? AND ?
        AND EXISTS (SELECT 1 FROM employment_assignments a JOIN employees t ON t.id = a.employee_id
                     WHERE t.employment_id = e.employment_id AND a.department_id = e.department_id
                       AND a.effective_from <= e.roster_date AND (a.effective_to IS NULL OR a.effective_to >= e.roster_date))
      ORDER BY e.roster_date LIMIT 100`,
    [employmentId, from, to],
  );
  return rows.map((r) => ({
    date: r.day,
    slotNo: Number(r.slot_no),
    shiftId: Number(r.shift_id),
    code: r.code,
    name: r.name,
    kind: r.kind,
    startTime: r.start_time,
    endTime: r.end_time,
    crossesMidnight: Number(r.crosses_midnight) === 1,
    inWindowStart: r.in_window_start,
    inWindowEnd: r.in_window_end,
    outWindowStart: r.out_window_start,
    outWindowEnd: r.out_window_end,
  }));
}

// The same read for many employments at once (one query for a whole page of a team list). Rows carry the employmentId; the order is employment, date.
export async function listPublishedDaysForMany(employmentIds, from, to, conn = db) {
  if (employmentIds.length === 0) return [];
  const [rows] = await conn.execute(
    `SELECT e.employment_id, ${DAY("e.roster_date")} AS day, e.slot_no, s.id AS shift_id, s.code, s.name, s.kind, TIME_FORMAT(s.start_time, '%H:%i') AS start_time,
            TIME_FORMAT(s.end_time, '%H:%i') AS end_time, s.crosses_midnight, TIME_FORMAT(s.in_window_start, '%H:%i') AS in_window_start,
            TIME_FORMAT(s.in_window_end, '%H:%i') AS in_window_end, TIME_FORMAT(s.out_window_start, '%H:%i') AS out_window_start,
            TIME_FORMAT(s.out_window_end, '%H:%i') AS out_window_end
       FROM roster_entries e
       JOIN roster_periods p ON p.id = e.period_id AND p.status = 'PUBLISHED'
       JOIN shifts s ON s.id = e.shift_id
      WHERE e.employment_id IN (${marks(employmentIds.length)}) AND e.slot_no = 1 AND e.roster_date BETWEEN ? AND ?
        AND EXISTS (SELECT 1 FROM employment_assignments a JOIN employees t ON t.id = a.employee_id
                     WHERE t.employment_id = e.employment_id AND a.department_id = e.department_id
                       AND a.effective_from <= e.roster_date AND (a.effective_to IS NULL OR a.effective_to >= e.roster_date))
      ORDER BY e.employment_id, e.roster_date LIMIT 5000`,
    [...employmentIds, from, to],
  );
  return rows.map((r) => ({
    employmentId: Number(r.employment_id),
    date: r.day,
    slotNo: Number(r.slot_no),
    shiftId: Number(r.shift_id),
    code: r.code,
    name: r.name,
    kind: r.kind,
    startTime: r.start_time,
    endTime: r.end_time,
    crossesMidnight: Number(r.crosses_midnight) === 1,
    inWindowStart: r.in_window_start,
    inWindowEnd: r.in_window_end,
    outWindowStart: r.out_window_start,
    outWindowEnd: r.out_window_end,
  }));
}
