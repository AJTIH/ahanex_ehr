import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { resolveScope } from "@/lib/auth/scope";
import { auditSensitiveRead, requireSensitive } from "@/lib/auth/sensitive";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { campusToday } from "@/features/employee/rules/termRules";
import { FINALISE_ENABLED } from "@/features/payroll/constants/payroll-constants";
import { arrangeDepartments, departmentInScope, needsDepartmentTree } from "@/features/payroll/rules/department-scope";
import { endedMonths, isRunnableMonth, monthBoundsOf } from "@/features/payroll/rules/month";
import * as organizationRepository from "@/features/organization/repositories/organizationRepository";
import * as departmentListRepository from "@/features/payroll/repositories/payrollDepartmentListRepository";
import * as payrollDepartmentRepository from "@/features/payroll/repositories/payrollDepartmentRepository";
import * as payrollPeriodRepository from "@/features/payroll/repositories/payrollPeriodRepository";
import * as payrollRunRepository from "@/features/payroll/repositories/payrollRunRepository";
import { departmentCovered } from "@/features/payroll/services/payrollDepartmentScope";
import { payrollPrecheckService } from "@/features/payroll/services/payrollPrecheckService";
import { excludeLineSchema, includeLineSchema, listDepartmentsSchema, listLinesSchema, startPeriodSchema } from "@/features/payroll/validations/payroll-validation";

// The Payroll generation screen's reads and the exclusions. getState holds NO amount. The lines (amounts) are SENSITIVE: PAYROLL.VIEW within the
// department's scope AND the user's sensitive-data switch, one SENSITIVE_READ audit row per read (as the Wages screen does). No audit row ever
// carries an amount, a total or a percentage. A run is one department and one month; the scope check is on the department (campus-wide, its organization, or
// a department scope on it or on an ancestor: departmentCovered), the department being in the actor's campus.

const PERIOD_ENTITY = "payroll_periods";
const LINE_ENTITY = "payroll_run_lines";
const MAX_PAGE_SIZE = 100;
const RUNS_SHOWN = 24; // months of ONE department (a department has one run a month), as before
const MONTHS_OFFERED = 24;
const LIST_MAX_PAGE_SIZE = 50; // the department list (listDepartments)
const LIST_MAX_PAGE = 10_000;
const NO_RUN = "There is no payroll run for this department and month.";
const CLOSED = "This payroll run is closed. It cannot change.";

async function auditDenied(actor, code, entityId) {
  const { ip } = await getRequestContext();
  await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId ?? null, ipAddress: ip, eventType: "PERMISSION_DENIED", entityType: PERIOD_ENTITY, entityId, summary: `Denied ${code} (the department is outside the user's scope)` });
}

// HR.PAYROLL.ACCESS within the department's scope (departmentCovered: the department, its organization, campus-wide, or a department scope on it or on an
// ancestor), department in the actor's campus (as payrollPrecheckService.get). -> the department.
async function authorizeAccess(actor, departmentId) {
  const scope = await requireScope(actor, "HR.PAYROLL.ACCESS");
  const department = await payrollPeriodRepository.findDepartment(departmentId);
  if (!department || department.campusId !== Number(actor.activeCampusId)) throw errors.notFound("Department not found.");
  if (!(await departmentCovered(actor, scope, department))) throw errors.forbidden();
  return department;
}

const mayRun = (actor, department) => departmentCovered(actor, resolveScope(actor, "PAYROLL.RUN"), department);

function toLine(line) {
  return {
    id: line.id,
    employeeNo: line.empNo, // Emp No only, never the internal Emp ID
    fullName: line.fullName,
    daysInPeriod: line.daysInPeriod,
    paidDays: line.paidDays,
    lopDays: line.lopDays,
    gross: String(line.gross),
    deductions: String(line.deductions),
    net: String(line.net),
    status: line.status,
    note: line.note,
    excludeReason: line.excludeReason,
  };
}

// The status of one department's month on the department list (design-hr-payroll-by-department 4.8). payroll_periods has a row only while the month is
// Locked or Finalised, so "no row" is an Open month:
//   no period row, nobody paid in the month (employees 0)   OPEN       nothing to run; the screen greys the row (employees 0), "Start all" skips it
//   no period row, blockerCount > 0                         BLOCKED    a clean start is impossible: the pre-check would refuse it
//   no period row, blockerCount 0                           OPEN
//   LOCKED, job not DONE (QUEUED, RUNNING or FAILED)         RUNNING    jobState tells a queued, running or failed job apart; a cancel in progress stays here
//   LOCKED, job DONE                                        READY      ready for review
//   FINALISED                                               FINALISED
// blockerCount is the sum of the pre-check's blocker counts (payrollPrecheckService.run: missed punch, one hour, leave, unpublished roster, other locked
// months; the NO_WAGE_LINES warning is not a blocker), for an Open department that pays someone; 0 otherwise (a Locked month has no pre-check, as in getState).
function listStatus(period, employees, blockerCount) {
  if (period) {
    if (period.status === "FINALISED") return "FINALISED";
    return period.jobState === "DONE" ? "READY" : "RUNNING";
  }
  return employees > 0 && blockerCount > 0 ? "BLOCKED" : "OPEN";
}

// The list rows of some departments ([{ id, name, organizationId, depth }]) for the month, from FOUR grouped reads whatever the number of departments (no
// query per department). -> [{ row, department, period }]: `row` is what the screen gets, the others stay inside the service.
async function describeDepartments(departments, month, bounds) {
  if (departments.length === 0) return [];
  const ids = departments.map((d) => d.id);
  const [periods, employees, personBlockers, otherLocked] = await Promise.all([
    departmentListRepository.listPeriodsOfMonth(ids, month),
    departmentListRepository.countPayingEmployees(ids, bounds),
    departmentListRepository.countPersonBlockers(ids, bounds),
    departmentListRepository.countOtherLockedMonths(ids, month),
  ]);
  return departments.map((department) => {
    const period = periods.get(department.id) ?? null;
    const people = employees.get(department.id) ?? 0;
    const found = personBlockers.get(department.id);
    const blockerCount =
      !period && people > 0 ? (found ? found.regularizations + found.oneHour + found.leave + found.roster : 0) + (otherLocked.get(department.id) ?? 0) : 0;
    return {
      department,
      period,
      row: {
        departmentId: department.id,
        name: department.name,
        depth: department.depth,
        isActive: department.isActive !== false, // an inactive department is listed only while it pays someone (listDepartments)
        employees: people,
        status: listStatus(period, people, blockerCount),
        blockerCount,
        jobState: period ? period.jobState : null,
        progress: { done: period ? period.employeesDone : 0, total: period ? period.employeesTotal : 0 },
      },
    };
  });
}

// Adds `net` (the run total, a DECIMAL string) to the rows of a calculated run (READY or FINALISED) whose department PAYROLL.VIEW covers, when the user's
// sensitive switch is on: the gate of listLines. One read of the totals and ONE SENSITIVE_READ audit row (ids and the month, never an amount) in one
// transaction. Without the switch or the right nothing is read, nothing is audited and no row gets the key.
async function addNetTotals(actor, described, { organizationId, month }) {
  if (!actor.sensitiveAccess) return;
  const calculated = described.filter((entry) => entry.period && (entry.row.status === "READY" || entry.row.status === "FINALISED"));
  if (calculated.length === 0) return;
  const viewScope = resolveScope(actor, "PAYROLL.VIEW");
  const tree = calculated.some((entry) => needsDepartmentTree(viewScope, entry.department))
    ? arrangeDepartments(await payrollDepartmentRepository.listScopedDepartments(Number(actor.activeCampusId), { all: false, organizationIds: [], departmentIds: viewScope.departmentIds, self: false }))
    : [];
  const allowed = calculated.filter((entry) => departmentInScope(viewScope, entry.department, tree));
  if (allowed.length === 0) return;
  await requireSensitive(actor, "PAYROLL.VIEW");
  const periodIds = allowed.map((entry) => entry.period.id);
  const totals = await withTransaction(async (conn) => {
    const found = await departmentListRepository.netTotalsOfPeriods(periodIds, conn);
    const { ip } = await getRequestContext();
    await auditService.record(
      {
        actorUserId: actor.id,
        campusId: actor.activeCampusId ?? null,
        ipAddress: ip,
        eventType: "SENSITIVE_READ",
        entityType: PERIOD_ENTITY,
        entityId: null,
        summary: "Viewed sensitive data (salary)",
        newValues: { organizationId, month, periodIds, fields: ["salary"] },
      },
      conn,
    );
    return found;
  });
  for (const entry of allowed) entry.row.net = totals.get(entry.period.id) ?? "0.00";
}

// Exclude (reason) or include again (null). PAYROLL.RUN in the scope of the period's department; only while the period is LOCKED; one transaction with the
// period row locked first (a cancel or a job chunk waits), an EXCLUDED / INCLUDED event and one audit row without any amount.
async function changeExclusion(actor, lineId, reason) {
  const code = "PAYROLL.RUN";
  const accessScope = await requireScope(actor, "HR.PAYROLL.ACCESS");
  const scope = await requireScope(actor, code);
  return withTransaction(async (conn) => {
    const found = await payrollRunRepository.findLine(lineId, conn);
    if (!found) throw errors.notFound("Payroll line not found.");
    const period = await payrollPeriodRepository.findPeriodByIdForUpdate(found.periodId, conn);
    if (!period) throw errors.conflict(NO_RUN);
    if (period.campusId !== Number(actor.activeCampusId)) throw errors.notFound("Payroll line not found.");
    const department = { id: period.departmentId, organizationId: period.organizationId }; // the period's own department; the tree read, if any, uses this transaction's connection
    if (!(await departmentCovered(actor, accessScope, department, conn))) {
      await auditDenied(actor, "HR.PAYROLL.ACCESS", period.id);
      throw errors.forbidden();
    }
    if (!(await departmentCovered(actor, scope, department, conn))) {
      await auditDenied(actor, code, period.id);
      throw errors.forbidden();
    }
    if (period.status !== "LOCKED") throw errors.conflict(CLOSED);
    if (period.cancelRequested) throw errors.conflict("This payroll run is being cancelled.");
    // Fresh, under the period lock: a LOCKING read. The plain findLine at the top fixed this transaction's read view, so a plain read here would still show the
    // line as it was then; two exclusions of one line, the second waiting on the period lock, would both pass the "already excluded" check below.
    const line = await payrollRunRepository.findLine(lineId, conn, { forUpdate: true });
    if (!line) throw errors.notFound("Payroll line not found.");
    const excluding = Boolean(reason);
    if (excluding && line.status === "EXCLUDED") throw errors.conflict("This employee is already excluded from the run.");
    if (!excluding && line.status !== "EXCLUDED") throw errors.conflict("This employee is not excluded from the run.");

    await payrollRunRepository.setExcluded(line.id, excluding ? reason : null, conn);
    await payrollPeriodRepository.insertEvent(
      { periodId: period.id, campusId: period.campusId, organizationId: period.organizationId, departmentId: period.departmentId, month: period.month, event: excluding ? "EXCLUDED" : "INCLUDED", actorId: actor.id, reason: excluding ? reason : null },
      conn,
    );
    const { ip } = await getRequestContext();
    await auditService.record(
      {
        actorUserId: actor.id,
        campusId: actor.activeCampusId,
        ipAddress: ip,
        eventType: "UPDATE",
        entityType: LINE_ENTITY,
        entityId: line.id,
        summary: `${excluding ? "Excluded an employee from" : "Included an employee again in"} the payroll run for ${period.month}`,
        newValues: { periodId: period.id, organizationId: period.organizationId, departmentId: period.departmentId, month: period.month, employeeId: line.employeeId, action: excluding ? "payroll.line.excluded" : "payroll.line.included" },
      },
      conn,
    );
    return { lineId: line.id, periodId: period.id };
  });
}

export const payrollReviewService = {
  // The screen's choices: the departments of the actor's campus that HR.PAYROLL.ACCESS covers (scoped in SQL by payroll's own read), depth-first with
  // their organization (parents before children, children indented by `depth`), the active organizations that hold at least one of them, and the months that
  // have ended (newest first, the last MONTHS_OFFERED). No amount. INACTIVE departments are offered too, flagged isActive: false (the screen labels them
  // "(inactive)"): a department closed at the end of a month still pays that month and must be reachable to run it.
  async screenOptions(actor) {
    const scope = await requireScope(actor, "HR.PAYROLL.ACCESS");
    const campusId = Number(actor.activeCampusId);
    const [scoped, activeOrganizations] = await Promise.all([
      payrollDepartmentRepository.listScopedDepartments(campusId, scope),
      organizationRepository.listOrganizations({ sql: "o.is_active = 1", params: [] }, campusId), // at most the campus's few organizations
    ]);
    const active = new Set(activeOrganizations.map((o) => Number(o.id)));
    // The list is also filtered by the rule every check uses (departmentInScope), over the whole scoped list (the subtree of a department entry), so what the
    // screen offers is exactly what authorizeAccess accepts. Rows left over from a wider read are dropped; a covered child whose parent is not covered becomes a top-level row.
    const whole = arrangeDepartments(scoped);
    const ordered = arrangeDepartments(scoped.filter((d) => active.has(d.organizationId) && departmentInScope(scope, d, whole)));
    const shown = new Set(ordered.map((d) => d.organizationId));
    return {
      organizations: activeOrganizations.filter((o) => shown.has(Number(o.id))).map((o) => ({ id: Number(o.id), name: o.name })),
      departments: ordered.map((d) => ({ id: d.id, name: d.name, organizationId: d.organizationId, depth: d.depth, isActive: d.isActive })),
      months: endedMonths(campusToday().slice(0, 7), MONTHS_OFFERED),
    };
  },

  // The department list of an organization for a month (design-hr-payroll-by-department 4.8): one page of the departments the actor's HR.PAYROLL.ACCESS
  // covers (the permission of the screen; the same scoped read and departmentInScope filter as screenOptions and startMany), depth-first, each with its
  // paying people, status (listStatus), blocker count and job progress, and the run total `net` only behind the listLines gate (addNetTotals).
  //   -> { rows: [{ departmentId, name, depth, employees, status, blockerCount, jobState, progress: { done, total }, net? }], total, page, pageSize }
  // The organization must be in the actor's campus (NOT_FOUND otherwise); an organization outside the actor's scope answers an empty page.
  // Paging: the in-scope departments of the organization (at most 1000, one scoped read, inactive ones included) are narrowed by q (case-insensitive part of
  // the name) in memory, and an inactive department that pays nobody this month is dropped (one grouped count, only when an inactive one is left).
  // Without a status filter the page is sliced first and only its departments are described; with one, every narrowed department is described (the same
  // four grouped reads, at most 1000 ids each), then filtered by status and sliced. `total` counts the filtered list. Either way the number of statements
  // does not depend on the number of departments.
  async listDepartments(actor, input) {
    const { organizationId, month, q, status, page, pageSize } = listDepartmentsSchema.parse(input);
    const bounds = monthBoundsOf(month);
    if (!bounds) throw errors.validation("Choose a month.");
    const scope = await requireScope(actor, "HR.PAYROLL.ACCESS");
    const campusId = Number(actor.activeCampusId);
    const organization = await payrollPeriodRepository.findOrganization(organizationId);
    if (!organization || organization.campusId !== campusId) throw errors.notFound("Organization not found.");

    const size = Math.min(pageSize, LIST_MAX_PAGE_SIZE);
    const current = Math.min(page, LIST_MAX_PAGE);
    const scoped = await payrollDepartmentRepository.listScopedDepartments(campusId, scope);
    const whole = arrangeDepartments(scoped);
    const ordered = arrangeDepartments(scoped.filter((d) => d.organizationId === organizationId && departmentInScope(scope, d, whole)));
    const needle = q.toLowerCase();
    const narrowed = needle ? ordered.filter((d) => d.name.toLowerCase().includes(needle)) : ordered;
    // An INACTIVE department is listed only when it pays at least one person this month (a department closed at the end of October shows for October, not
    // for every month after). Decided here, BEFORE the status filter and the slicing, so total and paging count the same list; ONE grouped count for all the
    // inactive candidates (none read when there is none), so the number of statements still does not depend on the number of departments.
    const inactiveIds = narrowed.filter((d) => !d.isActive).map((d) => d.id);
    const paying = inactiveIds.length > 0 ? await departmentListRepository.countPayingEmployees(inactiveIds, bounds) : new Map();
    const candidates = inactiveIds.length > 0 ? narrowed.filter((d) => d.isActive || (paying.get(d.id) ?? 0) > 0) : narrowed;

    const offset = (current - 1) * size;
    let described;
    let total;
    if (status) {
      const all = (await describeDepartments(candidates, month, bounds)).filter((entry) => entry.row.status === status);
      total = all.length;
      described = all.slice(offset, offset + size);
    } else {
      total = candidates.length;
      described = await describeDepartments(candidates.slice(offset, offset + size), month, bounds);
    }
    await addNetTotals(actor, described, { organizationId, month });
    return { rows: described.map((entry) => entry.row), total, page: current, pageSize: size };
  },

  // The screen's state for one department and month. NO amount anywhere. The pre-check is computed only while the month is Open and runnable.
  async getState(actor, input) {
    const { departmentId, month } = startPeriodSchema.parse(input);
    if (!monthBoundsOf(month)) throw errors.validation("Choose a month.");
    const department = await authorizeAccess(actor, departmentId);
    const [period, runs] = await Promise.all([
      payrollPeriodRepository.findPeriod(departmentId, month),
      payrollPeriodRepository.listPeriodsOfDepartment(departmentId, RUNS_SHOWN),
    ]);
    const status = period ? period.status : "OPEN";
    const runnable = isRunnableMonth(month, campusToday().slice(0, 7));
    const precheck = status === "OPEN" && runnable ? await payrollPrecheckService.run(undefined, { departmentId, month }) : null;
    const runner = await mayRun(actor, department);
    return {
      status,
      runnable,
      jobState: period ? period.jobState : null,
      // job_error is a plain sentence written by the job (setJobFailed); it must NEVER contain an amount, SQL or a secret.
      jobError: period && period.jobError != null ? String(period.jobError) : null,
      cancelRequested: period ? period.cancelRequested : false,
      progress: { done: period ? period.employeesDone : 0, total: period ? period.employeesTotal : 0 },
      precheck: precheck ? { blockers: precheck.blockers, warnings: precheck.warnings } : null,
      canRun: runner && status === "OPEN" && runnable && precheck !== null && precheck.blockers.length === 0,
      canCancel: runner && status === "LOCKED" && !(period && period.cancelRequested),
      finaliseEnabled: FINALISE_ENABLED,
      runs: runs.map((run) => ({ month: run.month, status: run.status })),
    };
  },

  // One page of the run's lines with the amounts (strings) and the summary totals. Without the switch or PAYROLL.VIEW in the department's scope
  // the answer is { restricted: true } and no payroll data is read (only the department itself, to check the scope). One SENSITIVE_READ audit row
  // (fields: ["salary"], no amount) in the same transaction.
  async listLines(actor, input) {
    const { departmentId, month, page, pageSize } = listLinesSchema.parse(input);
    const department = await authorizeAccess(actor, departmentId); // HR.PAYROLL.ACCESS in scope, department in the actor's campus
    if (!actor.sensitiveAccess || !(await departmentCovered(actor, resolveScope(actor, "PAYROLL.VIEW"), department))) return { restricted: true };
    await requireSensitive(actor, "PAYROLL.VIEW");

    const size = Math.min(pageSize, MAX_PAGE_SIZE);
    const empty = { restricted: false, periodId: null, status: "OPEN", rows: [], total: 0, page: 1, pageSize: size, summary: null, canExclude: false };

    // The period, the page, the summary and the audit row in ONE transaction: a concurrent cancel cannot leave a stale status or audit a deleted period.
    const read = await withTransaction(async (conn) => {
      const found = await payrollPeriodRepository.findPeriod(departmentId, month, conn);
      if (!found) return null; // nothing sensitive read, no audit row
      const pageResult = await payrollRunRepository.listLinesPage(found.id, { page, pageSize: size }, conn);
      const summary = await payrollRunRepository.summary(found.id, conn);
      await auditSensitiveRead(actor, { entityType: PERIOD_ENTITY, entityId: found.id, fields: ["salary"] }, conn);
      return { period: found, result: pageResult, totals: summary };
    });
    if (!read) return empty;
    const { period, result, totals } = read;
    return {
      restricted: false,
      periodId: period.id,
      status: period.status,
      rows: result.rows.map(toLine),
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      summary: totals,
      canExclude: period.status === "LOCKED" && !period.cancelRequested && (await mayRun(actor, department)),
    };
  },

  async exclude(actor, input) {
    const { lineId, reason } = excludeLineSchema.parse(input);
    return changeExclusion(actor, lineId, reason);
  },

  async include(actor, input) {
    const { lineId } = includeLineSchema.parse(input);
    return changeExclusion(actor, lineId, null);
  },
};
