import { vi } from "vitest";

// Shared by the payroll-guard-wiring tests (Task 5) and the guard's own unit tests. A fake transaction connection that answers ONLY the payroll lock guard's
// own reads; every other repository is mocked in the test, so an unexpected statement on the connection fails the test. Every payroll_periods read must be a
// locking read (FOR SHARE, or FOR SHARE OF p), or the fake throws.
//
// The simple forms (what the wiring tests use):
//   locked: true  -> every payroll_periods read returns a LOCKED row for March 2026 (the guard must refuse);
//   locked: false -> no row (the month is open and the call goes on as before).
//   lockedMonths: ["2026-03", ...] (or locked: [...]) -> only those months are locked; a read whose month range misses them finds nothing.
//   The employee's assignment covers the whole range asked for, in department `departmentId` of organization `organizationId`, and that department pays
//   the person in every month. `departmentId` defaults to the organization id, so a read's first parameter is the same number for either key.
//
// The department forms (the guard's paying-department tests):
//   locks:   [{ departmentId, organizationId, month }]  the payroll_periods rows that exist (replaces locked / lockedMonths). A department read matches its
//            department, an organization read its organization, a campus read every row.
//   spans:   [{ departmentId, organizationId, from, to }]  the person's assignments ('YYYY-MM-DD', `to` null = open-ended); the span read returns those that
//            overlap the range asked, clipped to it, ordered by start.
//   paying:  [[departmentId, month], ...]  the (department, month) pairs in which that department is the person's paying department. Left out = every
//            department asked pays (the simple forms).
//   rosterPayers: [departmentId, ...]  the departments that pay a person ASSIGNED to the roster department on some day of the month asked (whether or not
//            they have a roster entry yet).
//   crossPaying: [[departmentId, month], ...]  the organization form's second check (the calendar is per organization): the (department, month) pairs in
//            which that department, of ANOTHER organization, pays someone who was assigned to the organization asked. Left out = nobody (so only the
//            organization's own periods can refuse). The rows of the other organizations' periods come from `locks` (a lock of another organization).

export const LOCKED_TEXT = "Payroll for March 2026 is running or closed. This cannot change.";

const PERIOD = {
  id: 1, campus_id: 1, organization_id: 3, department_id: 3, period_month: "2026-03", status: "LOCKED", started_by: 1, started_at: "2026-04-02 10:00:00",
  job_state: "DONE", employees_total: 0, employees_done: 0, job_error: null, cancel_requested: 0,
};

// A read of payroll_periods: FROM it, or the roster read's STRAIGHT_JOIN to it.
const PERIOD_READ = /(FROM|STRAIGHT_JOIN) payroll_periods\b/;

const byMonth = (a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : a.departmentId - b.departmentId);

export function lockConn({ locked = false, lockedMonths = null, organizationId = 3, departmentId = organizationId, locks = null, spans = null, paying = null, rosterPayers = [], crossPaying = [] } = {}) {
  const months = lockedMonths ?? (Array.isArray(locked) ? locked : null);
  const row = (lock, index) => ({ ...PERIOD, id: index + 1, organization_id: lock.organizationId, department_id: lock.departmentId, period_month: lock.month });

  // The rows a payroll_periods read finds, oldest month first.
  function periodRows(sql, params) {
    if (sql.includes("STRAIGHT_JOIN payroll_periods")) {
      // findRosterMonthPeriodForShare: [departmentId, first, last, first (the paying fragment), departmentId, last, first, month]
      const rosterDepartment = params[0];
      const month = params[7];
      if (locks) return locks.filter((l) => l.month === month && (l.departmentId === rosterDepartment || rosterPayers.includes(l.departmentId))).sort(byMonth).map(row);
      if (months) return months.includes(month) ? [row({ departmentId: rosterDepartment, organizationId, month }, 0)] : [];
      return locked ? [{ ...PERIOD, organization_id: organizationId, department_id: rosterDepartment }] : [];
    }
    if (sql.includes("idx_payroll_periods_campus")) {
      // listOtherOrganizationPeriodsInRangeForShare: [campusId, fromMonth, toMonth, organizationId] -> the periods of the OTHER organizations.
      const [, from, to, asked] = params;
      return locks ? locks.filter((l) => l.organizationId !== asked && l.month >= from && l.month <= to).sort(byMonth).map(row) : [];
    }
    // The range reads: [key, fromMonth, toMonth = fromMonth]
    const [key, fromMonth, toMonth = fromMonth] = params;
    if (locks) {
      const keyOf = sql.includes("WHERE department_id = ?") ? (l) => l.departmentId : sql.includes("WHERE organization_id = ?") ? (l) => l.organizationId : null;
      return locks.filter((l) => (keyOf ? keyOf(l) === key : true) && l.month >= fromMonth && l.month <= toMonth).sort(byMonth).map(row);
    }
    if (months) {
      return [...months].sort().filter((month) => month >= fromMonth && month <= toMonth).map((month, i) => row({ departmentId, organizationId, month }, i));
    }
    return locked ? [{ ...PERIOD, organization_id: organizationId, department_id: departmentId }] : [];
  }

  // assignmentSpansOf: [from, to, ownerId, to, from]
  function spanRows([from, to]) {
    const list = spans ?? [{ departmentId, organizationId, from, to: null }];
    return list
      .filter((s) => s.from <= to && (s.to == null || s.to >= from))
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
      .map((s, i) => ({
        id: 900 + i,
        employee_id: 41,
        department_id: s.departmentId,
        organization_id: s.organizationId ?? organizationId,
        span_from: s.from > from ? s.from : from,
        span_to: s.to != null && s.to < to ? s.to : to,
      }));
  }

  return {
    tag: "payroll-test-conn",
    execute: vi.fn(async (sql, params) => {
      if (PERIOD_READ.test(sql)) {
        if (!sql.includes("FOR SHARE")) throw new Error("The guard must use a locking read (FOR SHARE).");
        return [periodRows(sql, params)];
      }
      // findOrganization: [organizationId]
      if (sql.includes("FROM organizations")) return [[{ id: params[0], campus_id: 1 }]];
      // isAnyDepartmentPayingOrganizationDays: [last, first, first, last, first (the term window), organizationId, to, from, first, last, first (the paying
      // fragment), ...departmentIds]
      if (sql.includes("AS org_paid")) {
        const month = params[1].slice(0, 7);
        const asked = params.slice(11);
        return [crossPaying.some(([d, m]) => asked.includes(d) && m === month) ? [{ org_paid: 1 }] : []];
      }
      // isPayingDepartmentOf: [ownerId, first, last, first, departmentId]
      if (sql.includes("AS paid")) {
        const month = params[1].slice(0, 7);
        const asked = params[4];
        const paid = paying ? paying.some(([d, m]) => d === asked && m === month) : true;
        return [paid ? [{ paid: 1 }] : []];
      }
      if (sql.includes("FROM employment_assignments") && sql.includes("span_from")) return [spanRows(params)];
      throw new Error(`Unexpected SQL on the transaction: ${sql}`);
    }),
  };
}

// The guard's period reads made on a connection.
export const periodReads = (conn) => conn.execute.mock.calls.filter(([sql]) => PERIOD_READ.test(sql));

// The organization form's "does a department of another organization pay someone of it" reads made on a connection.
export const orgPaidReads = (conn) => conn.execute.mock.calls.filter(([sql]) => sql.includes("AS org_paid"));

// The guard's paying-department reads made on a connection.
export const payingReads = (conn) => conn.execute.mock.calls.filter(([sql]) => sql.includes("AS paid"));
