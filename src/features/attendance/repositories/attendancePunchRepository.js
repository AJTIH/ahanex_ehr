import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only; no rules. DATE columns come back as 'YYYY-MM-DD' text, instants as ISO text (UTC), ids as numbers, flags as booleans.
// Employees are identified by Emp No (employees.employee_no) only: the internal employments.emp_id is never selected.
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const iso = (value) => (value ? new Date(value).toISOString() : null);

const CHUNK = 500;
const RUN_LIMIT = 100;
const TERMINAL_LIMIT = 500;
const marks = (n) => Array.from({ length: n }, () => "?").join(", ");
const chunks = (list, size = CHUNK) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

const toState = (r) =>
  r && {
    id: Number(r.id),
    campusId: Number(r.campus_id),
    enabled: Number(r.enabled) === 1,
    intervalMinutes: Number(r.interval_minutes),
    startDate: r.start_date,
    lastSourceId: r.last_source_id === null || r.last_source_id === undefined ? null : Number(r.last_source_id),
    runRequestedAt: iso(r.run_requested_at),
    heartbeatAt: iso(r.heartbeat_at),
    lastPunchAt: iso(r.last_punch_at),
  };
const STATE_COLUMNS = `id, campus_id, enabled, interval_minutes, ${DAY("start_date")} AS start_date, last_source_id, run_requested_at, heartbeat_at, last_punch_at`;

// ---- sync state ----

export async function getState(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${STATE_COLUMNS} FROM attendance_sync_state WHERE campus_id = ? LIMIT 1`, [campusId]);
  return toState(rows[0]) ?? null;
}

export async function lockState(campusId, conn) {
  const [rows] = await conn.execute(`SELECT ${STATE_COLUMNS} FROM attendance_sync_state WHERE campus_id = ? LIMIT 1 FOR UPDATE`, [campusId]);
  return toState(rows[0]) ?? null;
}

const STATE_FIELDS = {
  enabled: ["enabled", (v) => (v ? 1 : 0)],
  intervalMinutes: ["interval_minutes", Number],
  startDate: ["start_date", String],
  lastSourceId: ["last_source_id", (v) => (v === null ? null : Number(v))],
};

// patch: any of enabled, intervalMinutes, startDate, lastSourceId, and the instants runRequestedAt / heartbeatAt: pass "NOW" to set the
// database time (UTC), or null to clear. Returns nothing.
export async function updateState(campusId, patch, userId, conn = db) {
  const sets = [];
  const params = [];
  for (const [key, [column, convert]] of Object.entries(STATE_FIELDS)) {
    if (patch[key] === undefined) continue;
    sets.push(`${column} = ?`);
    params.push(convert(patch[key]));
  }
  for (const [key, column] of [["runRequestedAt", "run_requested_at"], ["heartbeatAt", "heartbeat_at"]]) {
    if (patch[key] === undefined) continue;
    if (patch[key] === "NOW") sets.push(`${column} = NOW(3)`);
    else {
      sets.push(`${column} = ?`);
      params.push(patch[key]);
    }
  }
  if (sets.length === 0) return;
  if (userId !== undefined) {
    sets.push("updated_by = ?");
    params.push(userId);
  }
  await conn.execute(`UPDATE attendance_sync_state SET ${sets.join(", ")} WHERE campus_id = ?`, [...params, campusId]);
}

// The newest punch copied so far (UTC text 'YYYY-MM-DD HH:MM:SS.mmm'); never moves backwards.
export async function advanceLastPunch(campusId, utcText, conn) {
  await conn.execute("UPDATE attendance_sync_state SET last_punch_at = GREATEST(COALESCE(last_punch_at, ?), ?) WHERE campus_id = ?", [utcText, utcText, campusId]);
}

// ---- matching ----

// Map of emp_code text -> employment id, for the codes that are an Emp No of this campus.
export async function findEmploymentIdsByEmpNo(campusId, codes, conn = db) {
  const found = new Map();
  for (const part of chunks([...new Set(codes)])) {
    const [rows] = await conn.execute(`SELECT employee_no, employment_id FROM employees WHERE campus_id = ? AND employee_no IN (${marks(part.length)})`, [campusId, ...part]);
    for (const r of rows) found.set(String(r.employee_no), Number(r.employment_id));
  }
  return found;
}

// One statement: every UNMATCHED punch whose code is now an Emp No of this campus becomes MATCHED. Returns how many.
// The codes are compared as TEXT (employee_no is a number, source_code is text): compared as numbers, one punch whose device code is not a number ("NOBODY", an empty
// or mistyped code - exactly what ends up unmatched) makes MySQL refuse the whole UPDATE (error 1292) and every later run of the sync would fail at this step.
export async function rematchUnmatched(campusId, conn) {
  const [result] = await conn.execute(
    `UPDATE attendance_punches p JOIN employees e ON e.campus_id = p.campus_id AND CAST(e.employee_no AS CHAR) COLLATE utf8mb4_0900_ai_ci = p.source_code
        SET p.employment_id = e.employment_id, p.match_status = 'MATCHED'
      WHERE p.campus_id = ? AND p.match_status = 'UNMATCHED'`,
    [campusId],
  );
  return Number(result.affectedRows);
}

// ---- punches ----

// punches: [{ sourceId, sourceCode, employmentId, punchedAt, punchState, verifyType, terminalSn, matchStatus }]. Returns how many rows were new.
export async function insertPunches(campusId, punches, conn) {
  let inserted = 0;
  for (const part of chunks(punches)) {
    const [result] = await conn.execute(
      `INSERT IGNORE INTO attendance_punches (campus_id, source_id, source_code, employment_id, punched_at, punch_state, verify_type, terminal_sn, match_status)
       VALUES ${part.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`,
      part.flatMap((p) => [campusId, p.sourceId, p.sourceCode, p.employmentId, p.punchedAt, p.punchState, p.verifyType, p.terminalSn, p.matchStatus]),
    );
    inserted += Number(result.affectedRows);
  }
  return inserted;
}

export async function stats(campusId, { dayStartUtc, dayEndUtc }, conn = db) {
  const [[row]] = await conn.execute(
    `SELECT SUM(punched_at >= ? AND punched_at < ? AND match_status <> 'BAD_TIME') AS today,
            SUM(match_status = 'UNMATCHED') AS unmatched, SUM(match_status = 'BAD_TIME') AS bad_time
       FROM attendance_punches WHERE campus_id = ?`,
    [dayStartUtc, dayEndUtc, campusId],
  );
  return { punchesToday: Number(row.today ?? 0), unmatched: Number(row.unmatched ?? 0), badTime: Number(row.bad_time ?? 0) };
}

// ---- devices ----

// terminals: Map serial -> { alias, area, count, lastPunchAt }. Adds to the count, moves the last punch forward, refreshes alias and area;
// never touches counts_for_attendance.
export async function upsertTerminals(campusId, terminals, conn) {
  for (const [sn, t] of terminals) {
    await conn.execute(
      `INSERT INTO attendance_terminals (campus_id, terminal_sn, alias, area, last_punch_at, punch_count) VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE alias = COALESCE(VALUES(alias), alias), area = COALESCE(VALUES(area), area),
         last_punch_at = GREATEST(COALESCE(last_punch_at, VALUES(last_punch_at)), VALUES(last_punch_at)), punch_count = punch_count + VALUES(punch_count)`,
      [campusId, sn, t.alias, t.area, t.lastPunchAt, t.count],
    );
  }
}

export async function listTerminals(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, terminal_sn, alias, area, counts_for_attendance, last_punch_at, punch_count FROM attendance_terminals WHERE campus_id = ?
      ORDER BY punch_count DESC, terminal_sn LIMIT ${TERMINAL_LIMIT}`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), terminalSn: r.terminal_sn, alias: r.alias, area: r.area, countsForAttendance: Number(r.counts_for_attendance) === 1, lastPunchAt: iso(r.last_punch_at), punchCount: Number(r.punch_count) }));
}

export async function getTerminal(campusId, terminalId, conn = db) {
  const [rows] = await conn.execute("SELECT id, terminal_sn, counts_for_attendance FROM attendance_terminals WHERE id = ? AND campus_id = ? LIMIT 1", [terminalId, campusId]);
  const r = rows[0];
  return r ? { id: Number(r.id), terminalSn: r.terminal_sn, countsForAttendance: Number(r.counts_for_attendance) === 1 } : null;
}

export async function setTerminalCounts(campusId, terminalId, flag, userId, conn) {
  await conn.execute("UPDATE attendance_terminals SET counts_for_attendance = ?, updated_by = ? WHERE id = ? AND campus_id = ?", [flag ? 1 : 0, userId, terminalId, campusId]);
}

// ---- runs ----

export async function createRun(campusId, trigger, conn = db) {
  const [result] = await conn.execute("INSERT INTO attendance_sync_runs (campus_id, run_trigger) VALUES (?, ?)", [campusId, trigger]);
  return Number(result.insertId);
}

// Adds a batch to the run: counts are added, from_source_id is set once, to_source_id follows the batch.
export async function addRunBatch(runId, { fromSourceId, toSourceId, read, inserted, matched, unmatched, badTime }, conn) {
  await conn.execute(
    `UPDATE attendance_sync_runs SET from_source_id = COALESCE(from_source_id, ?), to_source_id = ?, rows_read = rows_read + ?, rows_inserted = rows_inserted + ?,
            rows_matched = rows_matched + ?, rows_unmatched = rows_unmatched + ?, rows_bad_time = rows_bad_time + ? WHERE id = ?`,
    [fromSourceId, toSourceId, read, inserted, matched, unmatched, badTime, runId],
  );
}

// Punches matched later (the re-match step) are added to the run's matched count.
export async function addRunRematch(runId, count, conn) {
  await conn.execute("UPDATE attendance_sync_runs SET rows_matched = rows_matched + ? WHERE id = ?", [count, runId]);
}

export async function finishRun(runId, { status, errorMessage = null }, conn = db) {
  await conn.execute("UPDATE attendance_sync_runs SET status = ?, finished_at = NOW(3), error_message = ? WHERE id = ?", [status, errorMessage ? String(errorMessage).slice(0, 300) : null, runId]);
}

// Runs the previous worker left RUNNING are failed (it was stopped in the middle).
export async function failStaleRunning(campusId, message, conn = db) {
  const [result] = await conn.execute("UPDATE attendance_sync_runs SET status = 'FAILED', finished_at = NOW(3), error_message = ? WHERE campus_id = ? AND status = 'RUNNING'", [message, campusId]);
  return Number(result.affectedRows);
}

const toRun = (r) => ({
  id: Number(r.id),
  startedAt: iso(r.started_at),
  finishedAt: iso(r.finished_at),
  status: r.status,
  trigger: r.run_trigger,
  rowsRead: Number(r.rows_read),
  rowsInserted: Number(r.rows_inserted),
  rowsMatched: Number(r.rows_matched),
  rowsUnmatched: Number(r.rows_unmatched),
  rowsBadTime: Number(r.rows_bad_time),
  errorMessage: r.error_message,
});

export async function listRuns(campusId, { limit = 10, offset = 0 } = {}, conn = db) {
  const size = Math.min(Math.max(Math.trunc(Number(limit)) || 1, 1), RUN_LIMIT);
  const skip = Math.max(Math.trunc(Number(offset)) || 0, 0);
  const [rows] = await conn.execute(`SELECT * FROM attendance_sync_runs WHERE campus_id = ? ORDER BY id DESC LIMIT ${size} OFFSET ${skip}`, [campusId]);
  return rows.map(toRun);
}

export async function countRuns(campusId, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS total FROM attendance_sync_runs WHERE campus_id = ?", [campusId]);
  return Number(row.total);
}

// The start of the newest run that finished OK, or null.
export async function lastOkRunAt(campusId, conn = db) {
  const [[row]] = await conn.execute("SELECT MAX(finished_at) AS at FROM attendance_sync_runs WHERE campus_id = ? AND status = 'OK'", [campusId]);
  return iso(row.at);
}

export async function lastRunStartedAt(campusId, conn = db) {
  const [[row]] = await conn.execute("SELECT MAX(started_at) AS at FROM attendance_sync_runs WHERE campus_id = ?", [campusId]);
  return row.at ? new Date(row.at).getTime() : null;
}

export async function getCampusId(conn = db) {
  const [rows] = await conn.execute("SELECT id FROM campuses ORDER BY id LIMIT 1");
  return rows[0] ? Number(rows[0].id) : null;
}
