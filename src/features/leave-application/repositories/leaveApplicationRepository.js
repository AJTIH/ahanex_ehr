import "server-only";
import { db } from "@/lib/db/mysql";
import { scopeSql } from "@/lib/auth/scope";

// SQL only; no rules, no rights. DATE columns come back as 'YYYY-MM-DD' text, days as integer TENTHS, ids as numbers, flags as booleans. Employees are
// identified by Emp No (employees.employee_no) only: the internal employments.emp_id is never selected.
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const TIME = (column) => `DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%s.000Z')`;
const toTenths = (days) => Math.round(Number(days) * 10);
const fromTenths = (tenths) => {
  if (!Number.isSafeInteger(tenths)) throw new Error("leave application: days must be an integer number of tenths");
  return (tenths / 10).toFixed(1);
};
const PAGE_MAX = 200;
const DAYS_MAX = 400; // a range is at most a year and a day
const LIVE_MAX = 1000;
const HOLIDAY_MAX = 400;
const OFF_KINDS = new Set(["HOLIDAY", "WEEKLY_OFF", "OFF"]);

const APPLICATION_COLUMNS = `a.id, a.campus_id, a.application_no, a.application_year, a.employment_id, a.employee_id, a.organization_id, a.department_id, a.leave_type_id,
  ${DAY("a.from_date")} AS from_date, ${DAY("a.to_date")} AS to_date, a.session, a.leave_days, a.reason, a.sanction_note, a.status, a.needs_director, a.rule_flags,
  a.approval_request_id, a.applied_by, ${TIME("a.submitted_at")} AS submitted_at, ${TIME("a.decided_at")} AS decided_at, ${TIME("a.cancelled_at")} AS cancelled_at,
  a.cancelled_by, a.cancel_reason,
  (SELECT r.status FROM approval_requests r WHERE r.id = a.approval_request_id) AS request_status`;

function toApplication(r) {
  return {
    id: Number(r.id),
    campusId: Number(r.campus_id),
    applicationNo: Number(r.application_no),
    applicationYear: Number(r.application_year),
    employmentId: Number(r.employment_id),
    employeeId: Number(r.employee_id),
    organizationId: Number(r.organization_id),
    departmentId: r.department_id == null ? null : Number(r.department_id),
    leaveTypeId: Number(r.leave_type_id),
    fromDate: r.from_date,
    toDate: r.to_date,
    session: r.session,
    leaveDays: toTenths(r.leave_days),
    reason: r.reason,
    sanctionNote: r.sanction_note ?? null,
    status: r.status,
    needsDirector: Number(r.needs_director) === 1,
    flags: r.rule_flags ? String(r.rule_flags).split(",").filter(Boolean) : [],
    approvalRequestId: r.approval_request_id == null ? null : Number(r.approval_request_id),
    requestStatus: r.request_status ?? null, // the approval request's own status: APPROVED while the application is still PENDING means the debit has not been taken yet
    appliedBy: Number(r.applied_by),
    submittedAt: r.submitted_at,
    decidedAt: r.decided_at ?? null,
    cancelledAt: r.cancelled_at ?? null,
    cancelledBy: r.cancelled_by == null ? null : Number(r.cancelled_by),
    cancelReason: r.cancel_reason ?? null,
  };
}

// What the approval engine needs to know about an application (its subject): who and where, the employee's category, the login linked to the person and a
// one-line summary for the inbox.
export async function getApplicationSubject(applicationId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.campus_id, a.employee_id, a.department_id, a.organization_id, e.employment_category_id, u.id AS user_id,
            CONCAT('Emp No ', e.employee_no, ' - ', p.full_name, ' - ', lt.code, ' ', DATE_FORMAT(a.from_date, '%d %b'),
                   IF(a.to_date <> a.from_date, CONCAT(' to ', DATE_FORMAT(a.to_date, '%d %b')), '')) AS summary_text
       FROM leave_applications a
       JOIN employees e ON e.id = a.employee_id
       JOIN persons p ON p.id = e.person_id
       JOIN leave_types lt ON lt.id = a.leave_type_id
       LEFT JOIN users u ON u.person_id = e.person_id
      WHERE a.id = ? LIMIT 1`,
    [applicationId],
  );
  return rows[0] ?? null;
}

// row: { campusId, applicationNo, applicationYear, employmentId, employeeId, organizationId, departmentId, leaveTypeId, fromDate, toDate, session, leaveTenths, reason,
//        sanctionNote, needsDirector, flags: string[], appliedBy }
export async function insertApplication(row, conn) {
  const [result] = await conn.execute(
    `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, department_id, leave_type_id, from_date, to_date,
       session, leave_days, reason, sanction_note, status, needs_director, rule_flags, applied_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`,
    [row.campusId, row.applicationNo, row.applicationYear, row.employmentId, row.employeeId, row.organizationId, row.departmentId ?? null, row.leaveTypeId, row.fromDate, row.toDate,
      row.session, fromTenths(row.leaveTenths), row.reason, row.sanctionNote ?? null, row.needsDirector ? 1 : 0, row.flags.join(","), row.appliedBy],
  );
  return Number(result.insertId);
}

// days: [{ date, dayKind, leaveTypeId | null, tenths, holidayId, rosterShiftId, unrostered, countsForWeeklyOff }]. Only the LEAVE / HALF_LEAVE rows are live
// (is_active = 1: they are what the database refuses to overlap); a holiday / weekly off / off row is a record only, so two applications that both span the
// same Sunday do not collide.
export async function insertDays(applicationId, employmentId, days, conn) {
  if (days.length === 0) return;
  if (days.length > DAYS_MAX) throw new Error("leave application: too many day rows");
  const marks = days.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ");
  const params = days.flatMap((d) => [applicationId, employmentId, d.date, d.dayKind, d.leaveTypeId ?? null, fromTenths(d.tenths), d.holidayId ?? null, d.rosterShiftId ?? null, d.unrostered ? 1 : 0, d.countsForWeeklyOff ? 1 : 0, OFF_KINDS.has(d.dayKind) ? 0 : 1]);
  await conn.execute(
    `INSERT INTO leave_application_days (application_id, employment_id, leave_date, day_kind, leave_type_id, days, holiday_id, roster_shift_id, unrostered, counts_for_weekly_off, is_active)
     VALUES ${marks}`,
    params,
  );
}

export async function setApprovalRequest(applicationId, requestId, conn) {
  await conn.execute("UPDATE leave_applications SET approval_request_id = ? WHERE id = ?", [requestId, applicationId]);
}

export async function getApplication(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${APPLICATION_COLUMNS} FROM leave_applications a WHERE a.id = ? LIMIT 1`, [id]);
  return rows[0] ? toApplication(rows[0]) : null;
}

export async function getApplicationForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${APPLICATION_COLUMNS} FROM leave_applications a WHERE a.id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ? toApplication(rows[0]) : null;
}

// The application an approval request belongs to (the request's subject_id is the application id).
export async function getApplicationByRequest(requestId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${APPLICATION_COLUMNS} FROM leave_applications a WHERE a.approval_request_id = ? LIMIT 1`, [requestId]);
  return rows[0] ? toApplication(rows[0]) : null;
}

// changes: { decided?: boolean, cancelledAt?: boolean, cancelledBy?: number, cancelReason?: string }
export async function setStatus(id, status, changes = {}, conn) {
  await conn.execute(
    `UPDATE leave_applications SET status = ?, decided_at = IF(?, CURRENT_TIMESTAMP(3), decided_at), cancelled_at = IF(?, CURRENT_TIMESTAMP(3), cancelled_at),
            cancelled_by = COALESCE(?, cancelled_by), cancel_reason = COALESCE(?, cancel_reason) WHERE id = ?`,
    [status, changes.decided ? 1 : 0, changes.cancelledAt ? 1 : 0, changes.cancelledBy ?? null, changes.cancelReason ?? null, id],
  );
}

export async function deactivateDays(applicationId, conn) {
  await conn.execute("UPDATE leave_application_days SET is_active = 0 WHERE application_id = ?", [applicationId]);
}

export async function listDays(applicationId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${DAY("d.leave_date")} AS leave_date, d.day_kind, d.leave_type_id, lt.code AS leave_type_code, d.days, d.unrostered, d.is_active, h.name AS holiday_name
       FROM leave_application_days d
       LEFT JOIN leave_types lt ON lt.id = d.leave_type_id
       LEFT JOIN holidays h ON h.id = d.holiday_id
      WHERE d.application_id = ? ORDER BY d.leave_date LIMIT ${DAYS_MAX}`,
    [applicationId],
  );
  return rows.map((r) => ({
    date: r.leave_date,
    dayKind: r.day_kind,
    leaveTypeId: r.leave_type_id == null ? null : Number(r.leave_type_id),
    leaveTypeCode: r.leave_type_code ?? null,
    tenths: toTenths(r.days),
    unrostered: Number(r.unrostered) === 1,
    isActive: Number(r.is_active) === 1,
    holidayName: r.holiday_name ?? null,
  }));
}

// The leave days (live rows) of the employment in a range, with their application: [{ date, tenths, applicationId }].
export async function listLiveDays(employmentId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${DAY("leave_date")} AS leave_date, days, application_id FROM leave_application_days
      WHERE employment_id = ? AND is_active = 1 AND leave_date BETWEEN ? AND ? ORDER BY leave_date LIMIT ${LIVE_MAX}`,
    [employmentId, from, to],
  );
  return rows.map((r) => ({ date: r.leave_date, tenths: toTenths(r.days), applicationId: Number(r.application_id) }));
}

// PENDING / APPROVED applications of the employment that touch [from, to] (the caller widens the range by the days it wants to look across):
// [{ from, to, tenths, exempt }].
export async function listAdjoining(employmentId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${DAY("a.from_date")} AS from_date, ${DAY("a.to_date")} AS to_date, a.leave_days, lt.exempt_from_day_limits AS exempt
       FROM leave_applications a JOIN leave_types lt ON lt.id = a.leave_type_id
      WHERE a.employment_id = ? AND a.status IN ('PENDING', 'APPROVED') AND a.to_date >= ? AND a.from_date <= ? ORDER BY a.from_date LIMIT ${LIVE_MAX}`,
    [employmentId, from, to],
  );
  return rows.map((r) => ({ from: r.from_date, to: r.to_date, tenths: toTenths(r.leave_days), exempt: Number(r.exempt) === 1 }));
}

// The leave days of PENDING / APPROVED applications of non-exempt types in a range (the 30-day window rule): [{ date, tenths }].
export async function listWindowRows(employmentId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${DAY("d.leave_date")} AS leave_date, d.days
       FROM leave_application_days d
       JOIN leave_applications a ON a.id = d.application_id
       JOIN leave_types lt ON lt.id = a.leave_type_id
      WHERE d.employment_id = ? AND d.is_active = 1 AND d.day_kind IN ('LEAVE', 'HALF_LEAVE') AND a.status IN ('PENDING', 'APPROVED')
        AND lt.exempt_from_day_limits = 0 AND d.leave_date BETWEEN ? AND ? ORDER BY d.leave_date LIMIT ${LIVE_MAX}`,
    [employmentId, from, to],
  );
  return rows.map((r) => ({ date: r.leave_date, tenths: toTenths(r.days) }));
}

// Leave days of PENDING applications by leave type (they reserve balance until HR decides): Map leaveTypeId -> tenths.
export async function sumPendingByType(employmentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT d.leave_type_id, SUM(d.days) AS total
       FROM leave_application_days d JOIN leave_applications a ON a.id = d.application_id
      WHERE d.employment_id = ? AND a.status = 'PENDING' AND d.is_active = 1 AND d.day_kind IN ('LEAVE', 'HALF_LEAVE') AND d.leave_type_id IS NOT NULL
      GROUP BY d.leave_type_id`,
    [employmentId],
  );
  return new Map(rows.map((r) => [Number(r.leave_type_id), toTenths(r.total)]));
}

// The latest sick-leave day (any status but rejected / withdrawn / cancelled) before a date: 'YYYY-MM-DD' or null.
export async function lastLeaveDateOfType(employmentId, leaveTypeId, before, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${DAY("MAX(d.leave_date)")} AS last_date
       FROM leave_application_days d JOIN leave_applications a ON a.id = d.application_id
      WHERE d.employment_id = ? AND d.leave_type_id = ? AND d.is_active = 1 AND d.day_kind IN ('LEAVE', 'HALF_LEAVE') AND d.leave_date < ?`,
    [employmentId, leaveTypeId, before],
  );
  return rows[0]?.last_date ?? null;
}

// What to debit for an application: its live leave days by leave type, with the first day of each: [{ leaveTypeId, tenths, firstDate }].
export async function sumDaysByTypeOfApplication(applicationId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT leave_type_id, SUM(days) AS total, ${DAY("MIN(leave_date)")} AS first_date FROM leave_application_days
      WHERE application_id = ? AND is_active = 1 AND day_kind IN ('LEAVE', 'HALF_LEAVE') AND leave_type_id IS NOT NULL GROUP BY leave_type_id ORDER BY leave_type_id`,
    [applicationId],
  );
  return rows.map((r) => ({ leaveTypeId: Number(r.leave_type_id), tenths: toTenths(r.total), firstDate: r.first_date }));
}

// Active holidays of the campus that apply to an organization on some day of [from, to]; a holiday with no institution rows applies to every institution.
export async function listHolidays(campusId, organizationId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT h.id, ${DAY("h.holiday_date")} AS holiday_date, h.name FROM holidays h
      WHERE h.campus_id = ? AND h.is_active = 1 AND h.holiday_date BETWEEN ? AND ?
        AND (NOT EXISTS (SELECT 1 FROM holiday_organizations ho WHERE ho.holiday_id = h.id)
             OR EXISTS (SELECT 1 FROM holiday_organizations ho WHERE ho.holiday_id = h.id AND ho.organization_id = ?))
      ORDER BY h.holiday_date LIMIT ${HOLIDAY_MAX}`,
    [campusId, from, to, organizationId],
  );
  return rows.map((r) => ({ id: Number(r.id), date: r.holiday_date, name: r.name }));
}

// The step a waiting application is at (`ws`): its approval request's lowest stage that is ACTIVE (someone can decide) or HELD (nobody was found, so nothing moves
// until someone fixes it). An application whose request is already decided has none.
const LIST_FROM = `FROM leave_applications a
       JOIN employees e ON e.id = a.employee_id
       JOIN persons p ON p.id = e.person_id
       JOIN leave_types lt ON lt.id = a.leave_type_id
       LEFT JOIN departments d ON d.id = a.department_id
       LEFT JOIN users u ON u.person_id = e.person_id
       LEFT JOIN approval_request_stages ws ON a.status = 'PENDING' AND ws.request_id = a.approval_request_id
            AND ws.stage_no = (SELECT MIN(x.stage_no) FROM approval_request_stages x WHERE x.request_id = a.approval_request_id AND x.status IN ('ACTIVE', 'HELD'))`;

// THE definition of "overdue" (one place): a step is due on the earlier of (the day it opened + the policy's HOD approval days) and (the 1st of the month after the month
// it opened); it is overdue from the day after. Times are stored UTC, the day is the India day (UTC+5:30). `days` is a whole number from the policy (default 3).
const openedDaySql = (alias) => `DATE(DATE_ADD(${alias}.opened_at, INTERVAL 330 MINUTE))`;
function dueOnSql(days, alias = "ws") {
  const n = Math.min(Math.max(Math.trunc(Number(days)), 0), 365);
  const opened = openedDaySql(alias);
  return `LEAST(DATE_ADD(${opened}, INTERVAL ${Number.isFinite(n) ? n : 3} DAY), DATE_ADD(LAST_DAY(${opened}), INTERVAL 1 DAY))`;
}
const likeEscape = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

function listWhere({ campusId, scope, user, filters = {} }) {
  const scoped = scopeSql(scope, { organization: "a.organization_id", department: "a.department_id", owner: "u.id" }, user);
  const parts = ["a.campus_id = ?", scoped.sql];
  const params = [campusId, ...scoped.params];
  if (filters.status) {
    parts.push("a.status = ?");
    params.push(filters.status);
  }
  if (filters.year && filters.month) {
    const month = String(Number(filters.month)).padStart(2, "0");
    const last = String(new Date(Date.UTC(Number(filters.year), Number(filters.month), 0)).getUTCDate()).padStart(2, "0");
    parts.push("a.from_date BETWEEN ? AND ?");
    params.push(`${filters.year}-${month}-01`, `${filters.year}-${month}-${last}`);
  } else if (filters.year) {
    parts.push("a.from_date BETWEEN ? AND ?");
    params.push(`${filters.year}-01-01`, `${filters.year}-12-31`);
  }
  if (filters.employmentId) {
    parts.push("a.employment_id = ?");
    params.push(filters.employmentId);
  }
  if (filters.leaveTypeId) {
    parts.push("a.leave_type_id = ?");
    params.push(filters.leaveTypeId);
  }
  if (Array.isArray(filters.departmentIds)) {
    const ids = filters.departmentIds.map(Number).filter((id) => Number.isInteger(id) && id > 0).slice(0, 1000);
    parts.push(ids.length > 0 ? `a.department_id IN (${ids.map(() => "?").join(", ")})` : "1 = 0");
    params.push(...ids);
  }
  if (filters.flag) {
    parts.push("FIND_IN_SET(?, a.rule_flags) > 0");
    params.push(filters.flag);
  }
  if (filters.waiting) parts.push("ws.stage_no IS NOT NULL"); // only the applications whose request is waiting at a step
  if (filters.overdue) {
    parts.push(`ws.stage_no IS NOT NULL AND ${dueOnSql(filters.hodDays)} < ?`);
    params.push(filters.today);
  }
  const q = String(filters.q ?? "").trim();
  if (q) {
    parts.push("(e.employee_no LIKE ? OR p.full_name LIKE ?)");
    params.push(`${likeEscape(q)}%`, `%${likeEscape(q)}%`);
  }
  return { sql: parts.join(" AND "), params };
}

// The step a waiting application is at, for the Remind action: { requestId, stageNo, stageName, status ('ACTIVE' | 'HELD'), openedOn, dueOn, approverUserIds } or null
// when nothing is waiting. dueOn is the same due day the list uses (hodDays = the policy's HOD approval days); approverUserIds are the people the step is waiting for
// (empty for a HELD step).
export async function getWaitingStep(applicationId, hodDays, conn = db) {
  const [rows] = await conn.execute(
    `SELECT s.id AS stage_id, s.request_id, s.stage_no, s.name, s.status, ${DAY(openedDaySql("s"))} AS opened_on, ${DAY(dueOnSql(hodDays, "s"))} AS due_on
       FROM leave_applications a
       JOIN approval_request_stages s ON s.request_id = a.approval_request_id
      WHERE a.id = ? AND a.status = 'PENDING' AND s.status IN ('ACTIVE', 'HELD')
      ORDER BY s.stage_no LIMIT 1`,
    [applicationId],
  );
  const step = rows[0];
  if (!step) return null;
  const [people] = await conn.execute("SELECT user_id FROM approval_assignments WHERE request_stage_id = ? AND status = 'PENDING' ORDER BY user_id LIMIT 50", [step.stage_id]);
  return { requestId: Number(step.request_id), stageNo: Number(step.stage_no), stageName: step.name, status: step.status, openedOn: step.opened_on ?? null, dueOn: step.due_on ?? null, approverUserIds: people.map((p) => Number(p.user_id)) };
}

const WAITING_NAMES_MAX = 5; // approver names shown per application

// The people each request's ACTIVE step is waiting for (pending assignments): Map requestId -> [display name] (a HELD step has nobody).
async function listWaitingApproverNames(requestIds, conn = db) {
  const ids = [...new Set(requestIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  const names = new Map();
  if (ids.length === 0) return names;
  const [rows] = await conn.execute(
    `SELECT s.request_id, u.display_name
       FROM approval_request_stages s
       JOIN approval_assignments g ON g.request_stage_id = s.id AND g.status = 'PENDING'
       JOIN users u ON u.id = g.user_id
      WHERE s.request_id IN (${ids.map(() => "?").join(", ")}) AND s.status = 'ACTIVE'
      ORDER BY s.request_id, u.display_name LIMIT 2000`,
    ids,
  );
  for (const r of rows) {
    const list = names.get(Number(r.request_id)) ?? [];
    if (list.length < WAITING_NAMES_MAX) list.push(r.display_name);
    names.set(Number(r.request_id), list);
  }
  return names;
}

// One page of applications (newest first; with filters.overdue the longest overdue first), for the My leave list (filters.employmentId) and the Applications list
// (scope). filters: status, year, month, employmentId, leaveTypeId, departmentIds, flag, q, overdue + today (ISO day), hodDays (the policy's approval days).
// Each row has `waiting` ({ stageNo, stageName, held, openedOn, dueOn, approverNames }) when its request is still waiting at a step, else null.
export async function listApplications({ campusId, scope, user, filters, limit, offset }, conn = db) {
  const where = listWhere({ campusId, scope, user, filters });
  const size = Math.min(Math.max(Math.trunc(Number(limit)) || 25, 1), PAGE_MAX);
  const skip = Math.max(Math.trunc(Number(offset)) || 0, 0);
  const due = dueOnSql(filters?.hodDays);
  const order = filters?.overdue ? `${due} ASC, a.id ASC` : "a.from_date DESC, a.id DESC";
  const [rows] = await conn.execute(
    `SELECT ${APPLICATION_COLUMNS}, e.employee_no, p.full_name, lt.code AS leave_type_code, lt.name AS leave_type_name, d.name AS department_name,
            ws.stage_no AS ws_stage_no, ws.name AS ws_name, ws.status AS ws_status, ${DAY(openedDaySql("ws"))} AS ws_opened_on, ${DAY(due)} AS ws_due_on
       ${LIST_FROM} WHERE ${where.sql} ORDER BY ${order} LIMIT ${size} OFFSET ${skip}`,
    where.params,
  );
  const names = await listWaitingApproverNames(rows.filter((r) => r.ws_stage_no != null && r.approval_request_id != null).map((r) => r.approval_request_id), conn);
  return rows.map((r) => ({
    ...toApplication(r),
    empNo: Number(r.employee_no),
    fullName: r.full_name,
    leaveTypeCode: r.leave_type_code,
    leaveTypeName: r.leave_type_name,
    departmentName: r.department_name ?? null,
    waiting:
      r.ws_stage_no == null
        ? null
        : { stageNo: Number(r.ws_stage_no), stageName: r.ws_name, held: r.ws_status === "HELD", openedOn: r.ws_opened_on ?? null, dueOn: r.ws_due_on ?? null, approverNames: names.get(Number(r.approval_request_id)) ?? [] },
  }));
}

export async function countApplications({ campusId, scope, user, filters }, conn = db) {
  const where = listWhere({ campusId, scope, user, filters });
  const [rows] = await conn.execute(`SELECT COUNT(*) AS n ${LIST_FROM} WHERE ${where.sql}`, where.params);
  return Number(rows[0].n);
}

// The calendar years that have applications of the employment (newest first), for the year filter.
export async function listYears(employmentId, conn = db) {
  const [rows] = await conn.execute("SELECT DISTINCT YEAR(from_date) AS y FROM leave_applications WHERE employment_id = ? ORDER BY y DESC LIMIT 30", [employmentId]);
  return rows.map((r) => Number(r.y));
}

// The employment an application is for, as of a date: the latest term (Emp No, current category, organization), the assignment in force on that date
// (department) and the login linked to the person. null when the employment does not exist.
export async function getEmploymentContext(employmentId, onDate, conn = db) {
  const [rows] = await conn.execute(
    `SELECT m.id AS employment_id, m.person_id, m.campus_id, ${DAY("m.started_on")} AS started_on, ${DAY("m.ended_on")} AS ended_on,
            e.id AS employee_id, e.employee_no, e.employment_category_id, e.organization_id AS term_organization_id, p.full_name,
            a.department_id, a.organization_id AS assignment_organization_id, u.id AS user_id
       FROM employments m
       JOIN persons p ON p.id = m.person_id
       JOIN employees e ON e.id = (SELECT x.id FROM employees x WHERE x.employment_id = m.id ORDER BY x.term_start DESC, x.id DESC LIMIT 1)
       LEFT JOIN employment_assignments a ON a.id = (SELECT y.id FROM employment_assignments y WHERE y.employee_id = e.id AND y.effective_from <= ?
                                                       AND (y.effective_to IS NULL OR y.effective_to >= ?) ORDER BY y.id DESC LIMIT 1)
       LEFT JOIN users u ON u.person_id = m.person_id
      WHERE m.id = ? LIMIT 1`,
    [onDate, onDate, employmentId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    employmentId: Number(r.employment_id),
    personId: Number(r.person_id),
    campusId: Number(r.campus_id),
    startedOn: r.started_on,
    endedOn: r.ended_on ?? null,
    employeeId: Number(r.employee_id),
    empNo: Number(r.employee_no),
    fullName: r.full_name,
    categoryId: Number(r.employment_category_id),
    organizationId: Number(r.assignment_organization_id ?? r.term_organization_id),
    departmentId: r.department_id == null ? null : Number(r.department_id),
    userId: r.user_id == null ? null : Number(r.user_id),
  };
}

// People HR may apply for: employments in service on `today` whose department / organization the scope covers (or that are the viewer's own, for a self scope),
// found by Emp No (prefix) or name (part). At most `limit` (10) results, by Emp No. -> [{ employmentId, empNo, fullName, departmentName }]. The Emp ID is never selected.
export async function searchEmployees({ campusId, scope, user, q, today, limit = 10 }, conn = db) {
  const text = String(q ?? "").trim().slice(0, 60);
  if (text.length < 2) return [];
  const scoped = scopeSql(scope, { organization: "a.organization_id", department: "a.department_id", owner: "u.id" }, user);
  const size = Math.min(Math.max(Math.trunc(Number(limit)) || 10, 1), 25);
  const [rows] = await conn.execute(
    `SELECT m.id AS employment_id, e.employee_no, p.full_name, d.name AS department_name
       FROM employments m
       JOIN persons p ON p.id = m.person_id
       JOIN employees e ON e.id = (SELECT x.id FROM employees x WHERE x.employment_id = m.id ORDER BY x.term_start DESC, x.id DESC LIMIT 1)
       JOIN employment_assignments a ON a.id = (SELECT y.id FROM employment_assignments y WHERE y.employee_id = e.id AND y.effective_from <= ?
                                                  AND (y.effective_to IS NULL OR y.effective_to >= ?) ORDER BY y.id DESC LIMIT 1)
       LEFT JOIN departments d ON d.id = a.department_id
       LEFT JOIN users u ON u.person_id = m.person_id
      WHERE m.campus_id = ? AND m.started_on <= ? AND (m.ended_on IS NULL OR m.ended_on >= ?)
        AND ${scoped.sql} AND (e.employee_no LIKE ? OR p.full_name LIKE ?)
      ORDER BY e.employee_no LIMIT ${size}`,
    [today, today, campusId, today, today, ...scoped.params, `${likeEscape(text)}%`, `%${likeEscape(text)}%`],
  );
  return rows.map((r) => ({ employmentId: Number(r.employment_id), empNo: Number(r.employee_no), fullName: r.full_name, departmentName: r.department_name ?? null }));
}

// Approved leave per day over some departments, for the "on leave" row of the department leave calendar: Map date -> tenths of a day (a full day 10, half a day 5).
// Counts only: nothing about who or what kind. The department is the one snapshotted on the application's first day. A live LEAVE / HALF_LEAVE day row of an
// APPROVED application only (a cancelled, rejected or withdrawn one has no live rows; a waiting one is not counted).
export async function listApprovedLeaveCounts(departmentIds, from, to, conn = db) {
  const ids = [...new Set((departmentIds ?? []).map(Number).filter((id) => Number.isInteger(id) && id > 0))].slice(0, 1000);
  if (ids.length === 0) return new Map();
  const [rows] = await conn.execute(
    `SELECT ${DAY("d.leave_date")} AS leave_date, SUM(d.days) AS total
       FROM leave_application_days d
       JOIN leave_applications a ON a.id = d.application_id
      WHERE a.department_id IN (${ids.map(() => "?").join(", ")}) AND a.status = 'APPROVED' AND d.is_active = 1 AND d.day_kind IN ('LEAVE', 'HALF_LEAVE')
        AND d.leave_date BETWEEN ? AND ?
      GROUP BY d.leave_date ORDER BY d.leave_date LIMIT 62`,
    [...ids, from, to],
  );
  return new Map(rows.map((r) => [r.leave_date, toTenths(r.total)]));
}

const ATTENDANCE_IDS_MAX = 5000;
const ATTENDANCE_ROWS_MAX = 20000;

// The leave days the attendance sheets show for some employments in [from, to]: the LIVE leave / half-leave day rows of APPROVED applications (a day of leave) and of
// PENDING ones (a day "waiting for approval"). A rejected, returned, withdrawn or cancelled application has no live rows. The leave type is the DAY's own type (a day
// counted as annual leave by the casual-to-annual rule reads as annual), with the three attendance sheet codes of the type.
// -> [{ employmentId, date, tenths, status, typeCode, typeName, attendanceCode, halfDayCode, halfDayNoPunchCode }], by employment then date.
export async function listAttendanceDays(employmentIds, from, to, conn = db) {
  const ids = [...new Set((employmentIds ?? []).map(Number).filter((id) => Number.isInteger(id) && id > 0))].slice(0, ATTENDANCE_IDS_MAX);
  if (ids.length === 0) return [];
  const [rows] = await conn.execute(
    `SELECT d.employment_id, ${DAY("d.leave_date")} AS leave_date, d.days, a.status, lt.code AS type_code, lt.name AS type_name,
            lt.attendance_code, lt.half_day_code, lt.half_day_no_punch_code
       FROM leave_application_days d
       JOIN leave_applications a ON a.id = d.application_id
       JOIN leave_types lt ON lt.id = d.leave_type_id
      WHERE d.employment_id IN (${ids.map(() => "?").join(", ")}) AND d.is_active = 1 AND d.day_kind IN ('LEAVE', 'HALF_LEAVE')
        AND a.status IN ('APPROVED', 'PENDING') AND d.leave_date BETWEEN ? AND ?
      ORDER BY d.employment_id, d.leave_date LIMIT ${ATTENDANCE_ROWS_MAX}`,
    [...ids, from, to],
  );
  return rows.map((r) => ({
    employmentId: Number(r.employment_id),
    date: r.leave_date,
    tenths: toTenths(r.days),
    status: r.status,
    typeCode: r.type_code,
    typeName: r.type_name,
    attendanceCode: r.attendance_code ?? null,
    halfDayCode: r.half_day_code ?? null,
    halfDayNoPunchCode: r.half_day_no_punch_code ?? null,
  }));
}
