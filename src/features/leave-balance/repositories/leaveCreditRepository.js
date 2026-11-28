import "server-only";
import { db } from "@/lib/db/mysql";
import { scopeSql } from "@/lib/auth/scope";

// SQL only; no rules. Same normalisation as the ledger repository: DATE columns come back as 'YYYY-MM-DD' text, rule days as
// plain numbers, flags as booleans, ids as numbers. Employees are identified by Emp No (employees.employee_no) only: the
// internal employments.emp_id is never selected.
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;

const RUN_MAX = 10000; // hard ceiling on one run / list, whatever the caller asks (rule 16)
const TYPE_LIMIT = 500; // a campus has a few dozen leave types at most
const RULE_LIMIT = 20000; // leave types x employment categories
const TERM_LIMIT = 200;
const DEPARTMENT_IDS_MAX = 500; // a department and every department below it (filters.departmentIds)

const limitOf = (limit) => Math.min(Math.max(Math.trunc(Number(limit)) || 1, 1), RUN_MAX);

// The employments of a campus with the row of their LATEST term (e: highest term_start, then id) and that term's CURRENT
// assignment (a: effective_to IS NULL; the latest id if data ever holds two). The same shape serves the run list and the
// category-change list, so the scope columns mean the same in both.
const FROM = `FROM employments m
       JOIN persons p ON p.id = m.person_id
       JOIN employees e ON e.id = (SELECT x.id FROM employees x WHERE x.employment_id = m.id ORDER BY x.term_start DESC, x.id DESC LIMIT 1)
       LEFT JOIN employment_assignments a ON a.id = (SELECT MAX(y.id) FROM employment_assignments y WHERE y.employee_id = e.id AND y.effective_to IS NULL)`;
const SCOPE_COLUMNS = { organization: "e.organization_id", department: "a.department_id" };

function filterSql(filters = {}) {
  const parts = [];
  const params = [];
  if (filters.organizationId != null) {
    parts.push("e.organization_id = ?");
    params.push(filters.organizationId);
  }
  if (filters.departmentId != null) {
    parts.push("a.department_id = ?");
    params.push(filters.departmentId);
  } else if (Array.isArray(filters.departmentIds) && filters.departmentIds.length > 0) {
    const ids = filters.departmentIds.slice(0, DEPARTMENT_IDS_MAX).map(Number);
    parts.push(`a.department_id IN (${ids.map(() => "?").join(",")})`);
    params.push(...ids);
  }
  if (filters.employmentCategoryId != null) {
    parts.push("e.employment_category_id = ?");
    params.push(filters.employmentCategoryId);
  }
  if (filters.employmentId != null) {
    parts.push("m.id = ?");
    params.push(filters.employmentId);
  }
  return { sql: parts.map((p) => ` AND ${p}`).join(""), params };
}

// Locks the employment row until the caller's transaction ends, so two posting runs for one employment queue up.
export async function lockEmployment(employmentId, conn) {
  const [rows] = await conn.execute(
    `SELECT id, campus_id, person_id, ${DAY("started_on")} AS started_on, ${DAY("ended_on")} AS ended_on
       FROM employments WHERE id = ? LIMIT 1 FOR UPDATE`,
    [employmentId],
  );
  const r = rows[0];
  if (!r) return null;
  return { id: Number(r.id), campus_id: Number(r.campus_id), person_id: Number(r.person_id), started_on: r.started_on, ended_on: r.ended_on ?? null };
}

// The employments a run may look at: not ended before the accrual start date (filters.accrualStartDate, 'YYYY-MM-DD'), in scope,
// one row each, ordered by Emp No. `scope` / `user` come from the service (resolveScope); `limit` is an integer it has validated.
export async function listEmploymentsForRun(campusId, { scope, user, filters = {}, limit } = {}, conn = db) {
  if (typeof filters.accrualStartDate !== "string") throw new Error("listEmploymentsForRun: filters.accrualStartDate is required");
  const scoped = scopeSql(scope, SCOPE_COLUMNS, user);
  const extra = filterSql(filters);
  const [rows] = await conn.execute(
    `SELECT m.id AS employment_id, m.person_id, e.employee_no, p.full_name, e.organization_id, e.employment_category_id, a.department_id
       ${FROM}
      WHERE m.campus_id = ? AND (m.ended_on IS NULL OR m.ended_on >= ?) AND ${scoped.sql}${extra.sql}
      ORDER BY e.employee_no, m.id
      LIMIT ${limitOf(limit)}`,
    [campusId, filters.accrualStartDate, ...scoped.params, ...extra.params],
  );
  return rows.map((r) => ({
    employmentId: Number(r.employment_id),
    personId: Number(r.person_id),
    empNo: Number(r.employee_no),
    fullName: r.full_name,
    organizationId: Number(r.organization_id),
    categoryId: Number(r.employment_category_id),
    departmentId: r.department_id == null ? null : Number(r.department_id),
  }));
}

// Every term of the employment, whatever its status (ACTIVE, CLOSED, LEFT), oldest first: the category history planPosting needs.
export async function listTerms(employmentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${DAY("term_start")} AS term_start, employment_category_id FROM employees
      WHERE employment_id = ? ORDER BY term_start, id LIMIT ${TERM_LIMIT}`,
    [employmentId],
  );
  return rows.map((r) => ({ startOn: r.term_start, categoryId: Number(r.employment_category_id) }));
}

// The campus's leave types and category rules, shaped for planPosting:
//   leaveTypes: Map<leaveTypeId, { code, isActive, yearBasis, genderRestriction, doctorsOnly }>
//   rules:      Map<categoryId, Map<leaveTypeId, { daysPerYear, creditMode, minServiceMonths, maxBalance, lapsesAtYearEnd, excludesEsi }>>
export async function loadRules(campusId, conn = db) {
  const [types] = await conn.execute(
    `SELECT id, code, is_active, year_basis, gender_restriction, doctors_only FROM leave_types WHERE campus_id = ? ORDER BY id LIMIT ${TYPE_LIMIT}`,
    [campusId],
  );
  const [entitlements] = await conn.execute(
    `SELECT t.id AS leave_type_id, l.employment_category_id, l.days_per_year, l.credit_mode, l.min_service_months, l.max_balance,
            l.lapses_at_year_end, l.excludes_esi
       FROM leave_entitlements l JOIN leave_types t ON t.id = l.leave_type_id
      WHERE t.campus_id = ? ORDER BY t.id, l.employment_category_id LIMIT ${RULE_LIMIT}`,
    [campusId],
  );

  const leaveTypes = new Map();
  for (const t of types) {
    leaveTypes.set(Number(t.id), {
      code: t.code,
      isActive: Number(t.is_active) === 1,
      yearBasis: t.year_basis,
      genderRestriction: t.gender_restriction,
      doctorsOnly: Number(t.doctors_only) === 1,
    });
  }
  const rules = new Map();
  for (const l of entitlements) {
    const categoryId = Number(l.employment_category_id);
    if (!rules.has(categoryId)) rules.set(categoryId, new Map());
    rules.get(categoryId).set(Number(l.leave_type_id), {
      daysPerYear: Number(l.days_per_year),
      creditMode: l.credit_mode,
      minServiceMonths: Number(l.min_service_months),
      maxBalance: l.max_balance == null ? null : Number(l.max_balance),
      lapsesAtYearEnd: Number(l.lapses_at_year_end) === 1,
      excludesEsi: Number(l.excludes_esi) === 1,
    });
  }
  return { rules, leaveTypes };
}

// The names of the campus's leave types: Map leaveTypeId -> { code, name } (the template's column notes and the grid's headers).
export async function listLeaveTypeNames(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT id, code, name FROM leave_types WHERE campus_id = ? ORDER BY id LIMIT ${TYPE_LIMIT}`, [campusId]);
  return new Map(rows.map((r) => [Number(r.id), { code: r.code, name: r.name }]));
}

// The two person facts the crediting rules need. Server side only (the ESI status is a statutory field): the posting service
// reads it here and never returns, logs or audits it. person_profiles.gender is null with no row; person_statutory.esi_status
// (migration 0050) is false with no row.
export async function getPersonFlags(personId, conn = db) {
  const [profiles] = await conn.execute("SELECT gender FROM person_profiles WHERE person_id = ? LIMIT 1", [personId]);
  const [statutory] = await conn.execute("SELECT esi_status FROM person_statutory WHERE person_id = ? LIMIT 1", [personId]);
  return { gender: profiles[0]?.gender ?? null, isEsi: Number(statutory[0]?.esi_status ?? 0) === 1 };
}

// Whether the person is marked as a doctor on the profile (person_profiles.is_doctor). false when there is no profile row. Used only to
// decide which doctors-only leave types the person is shown.
export async function getPersonIsDoctor(personId, conn = db) {
  const [rows] = await conn.execute("SELECT is_doctor FROM person_profiles WHERE person_id = ? LIMIT 1", [personId]);
  return Number(rows[0]?.is_doctor ?? 0) === 1;
}

// Ids of the employments that have two consecutive terms (by term_start) with different categories - the ones whose cycle may
// need closing at a category change. Their term dates are NOT compared with the accrual start. Scope as in the run list.
export async function listCategoryChangeEmployments(campusId, { scope, user, limit } = {}, conn = db) {
  const scoped = scopeSql(scope, SCOPE_COLUMNS, user);
  const [rows] = await conn.execute(
    `SELECT m.id
       ${FROM}
       JOIN (
         SELECT DISTINCT w.employment_id FROM (
           SELECT employment_id, employment_category_id,
                  LAG(employment_category_id) OVER (PARTITION BY employment_id ORDER BY term_start, id) AS previous_category_id
             FROM employees WHERE campus_id = ?
         ) w
         WHERE w.previous_category_id IS NOT NULL AND w.previous_category_id <> w.employment_category_id
       ) c ON c.employment_id = m.id
      WHERE m.campus_id = ? AND ${scoped.sql}
      ORDER BY m.id DESC
      LIMIT ${limitOf(limit)}`,
    [campusId, campusId, ...scoped.params],
  );
  return rows.map((r) => Number(r.id));
}
