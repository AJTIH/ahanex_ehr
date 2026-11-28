import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { scopeAllows } from "@/lib/auth/scope";
import { errors } from "@/lib/errors";
import * as teamRepository from "@/features/attendance/repositories/teamAttendanceRepository";
import { arrange, subtreeIds } from "@/features/attendance/services/teamAttendanceCore";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import { leaveBalanceReadService } from "@/features/leave-balance/services/leaveBalanceReadService";
import * as leaveTypeRepository from "@/features/leave-type/repositories/leaveTypeRepository";
import { campusToday } from "@/features/leave-application/lib/build-leave-context";
import * as repo from "@/features/leave-application/repositories/leaveApplicationRepository";
import { applicationLabel } from "@/features/leave-application/services/leaveApplicationService";
import { applicationIdSchema, applicationListSchema, myLeaveQuerySchema } from "@/features/leave-application/validations/leave-application-validation";

// What the leave pages read. My leave: the signed-in person's own record only (found through the login's person, never from the request). The Applications
// list: HR.LEAVE.VIEW in the viewer's data scope, applied in SQL; employees are shown by Emp No only. Every list is one bounded page, by year.

const ALL = Object.freeze({ all: true, organizationIds: [], departmentIds: [], self: false });
const PAGE_SIZE = 25;
const fmt = (tenths) => (tenths / 10).toFixed(1);

// The leave types an employee may be given in the apply sheet: one per balance card, with whether a half day is allowed.
const applyTypes = (balances, typeRows) => {
  const halfDay = new Map(typeRows.map((t) => [Number(t.id), Number(t.half_day_allowed) === 1]));
  return (balances?.cards ?? []).map((card) => ({ leaveTypeId: card.leaveTypeId, code: card.code, name: card.name, halfDayAllowed: halfDay.get(card.leaveTypeId) === true }));
};

// `viewerId` is the signed-in user: only the person who sent an application can withdraw it.
const rowOf = (app, today, viewerId) => ({
  id: app.id,
  applicationNo: applicationLabel(app.applicationNo, app.applicationYear),
  empNo: app.empNo ?? null,
  fullName: app.fullName ?? null,
  departmentName: app.departmentName ?? null,
  leaveTypeCode: app.leaveTypeCode ?? null,
  leaveTypeName: app.leaveTypeName ?? null,
  from: app.fromDate,
  to: app.toDate,
  leaveDays: fmt(app.leaveDays),
  status: app.status,
  flags: app.flags,
  needsDirector: app.needsDirector,
  requestId: app.approvalRequestId,
  reason: app.reason,
  submittedAt: app.submittedAt,
  waiting: app.waiting ?? null,
  overdue: Boolean(app.waiting?.dueOn && today > app.waiting.dueOn),
  debitFailed: app.status === "PENDING" && app.requestStatus === "APPROVED", // approved, but the leave could not be taken off the balance yet (see Approval failures)
  canWithdraw: app.status === "PENDING" && app.requestStatus === "PENDING" && app.appliedBy === viewerId,
  canCancel: (app.status === "APPROVED" || (app.status === "PENDING" && app.requestStatus === "APPROVED")) && today < app.fromDate,
});

export const leaveApplicationReadService = {
  // My leave page: { state: "NOT_LINKED" | "NO_EMPLOYMENT" } or { state: "OK", employmentId, balances (the balance cards), types (what may be applied for), today,
  // year, years, items, total, page, pageSize }.
  async getMyLeave(actor, query = {}) {
    const q = myLeaveQuerySchema.parse(query);
    if (!actor || actor.personId == null) return { state: "NOT_LINKED" };
    const latest = await employmentRepository.findLatestEmployment(actor.personId);
    if (!latest) return { state: "NO_EMPLOYMENT" };
    const employmentId = Number(latest.id);
    const today = campusToday();
    const year = q.year ?? Number(today.slice(0, 4));
    const base = { campusId: actor.activeCampusId, scope: ALL, user: actor, filters: { employmentId, year } };
    const [balances, savedYears, rows, total, typeRows] = await Promise.all([
      leaveBalanceReadService.getMyBalances(actor),
      repo.listYears(employmentId),
      repo.listApplications({ ...base, limit: PAGE_SIZE, offset: (q.page - 1) * PAGE_SIZE }),
      repo.countApplications(base),
      leaveTypeRepository.listActive(actor.activeCampusId),
    ]);
    const types = applyTypes(balances, typeRows);
    const years = [...new Set([Number(today.slice(0, 4)), ...savedYears])].sort((a, b) => b - a);
    return { state: "OK", employmentId, balances, types, today, year, years, items: rows.map((r) => rowOf(r, today, actor.id)), total, page: q.page, pageSize: PAGE_SIZE };
  },

  // The Applications list: needs HR.LEAVE.VIEW; the viewer's scope limits the rows in SQL. Filters: status, year, month, leave type, department (a department outside
  // the viewer's scope answers "not found"; its child departments are included unless includeChildren is off), one rule flag and "overdue only" (the longest overdue
  // first). Returns { items, total, page, pageSize, year, years, departments (depth-first, for the picker), leaveTypes, hodApprovalDays }.
  async listApplications(actor, query = {}) {
    const q = applicationListSchema.parse(query);
    const scope = await requireScope(actor, "HR.LEAVE.VIEW");
    const today = campusToday();
    const year = q.year ?? Number(today.slice(0, 4));
    const yearsOff = q.allYears || (q.overdue && q.year === undefined); // no year filter: "All years", or "Overdue only" with no year chosen
    const campusId = actor.activeCampusId;
    const [policy, scoped, typeRows] = await Promise.all([
      hrPolicyService.getPolicy(),
      teamRepository.listScopedDepartments(Number(campusId), scope),
      leaveTypeRepository.listActive(campusId),
    ]);
    const departments = arrange(scoped);
    let departmentIds;
    if (q.departmentId !== undefined) {
      if (!departments.some((d) => d.id === q.departmentId)) throw errors.notFound("Department not found.");
      departmentIds = q.includeChildren ? subtreeIds(departments, q.departmentId) : [q.departmentId];
    }
    const hodDays = policy.hodApprovalDays;
    const filters = {
      status: q.status,
      ...(yearsOff ? {} : { year }),
      q: q.q,
      hodDays,
      today,
      ...(q.month ? { month: q.month } : {}),
      ...(q.leaveTypeId ? { leaveTypeId: q.leaveTypeId } : {}),
      ...(departmentIds ? { departmentIds } : {}),
      ...(q.flag ? { flag: q.flag } : {}),
      ...(q.overdue ? { overdue: true } : {}),
    };
    const base = { campusId, scope, user: actor, filters };
    const [rows, total] = await Promise.all([repo.listApplications({ ...base, limit: q.pageSize, offset: (q.page - 1) * q.pageSize }), repo.countApplications(base)]);
    const thisYear = Number(today.slice(0, 4));
    return {
      items: rows.map((r) => rowOf(r, today, actor.id)),
      total,
      page: q.page,
      pageSize: q.pageSize,
      today,
      year,
      yearsOff,
      years: [thisYear + 1, thisYear, thisYear - 1, thisYear - 2],
      departments: departments.map((d) => ({ id: d.id, name: d.name, depth: d.depth })),
      leaveTypes: typeRows.map((t) => ({ id: Number(t.id), code: t.code, name: t.name })),
      hodApprovalDays: hodDays,
    };
  },

  // HR applying on behalf: the people the viewer may apply for (HR.LEAVE.APPLY in scope), in service today, found by Emp No or name (2+ characters, at most 10).
  // -> [{ employmentId, empNo, fullName, departmentName }]
  async searchEmployees(actor, query) {
    const text = String(query ?? "").trim().slice(0, 60);
    if (text.length < 2) return [];
    const scope = await requireScope(actor, "HR.LEAVE.APPLY");
    return repo.searchEmployees({ campusId: actor.activeCampusId, scope, user: actor, q: text, today: campusToday(), limit: 10 });
  },

  // What the apply sheet needs to apply for ANOTHER employee: who they are and the leave types they may be given. The viewer needs HR.LEAVE.APPLY covering the
  // employee (otherwise "not found") and HR.LEAVE.VIEW (their balances are read through the ledger service, which checks it). -> { employee: { employmentId, empNo,
  // fullName }, types: [{ leaveTypeId, code, name, halfDayAllowed }], today }
  async getApplyOptions(actor, employmentId) {
    const id = Number(employmentId);
    if (!Number.isInteger(id) || id < 1) throw errors.notFound("Employee not found.");
    const today = campusToday();
    const ctx = await repo.getEmploymentContext(id, today);
    if (!ctx || ctx.campusId !== Number(actor.activeCampusId)) throw errors.notFound("Employee not found.");
    const scope = await requireScope(actor, "HR.LEAVE.APPLY");
    if (!scopeAllows(scope, { organizationId: ctx.organizationId, departmentId: ctx.departmentId, ownerUserId: ctx.userId }, actor)) throw errors.notFound("Employee not found.");
    const [balances, typeRows] = await Promise.all([leaveBalanceReadService.getForEmployee(actor, id), leaveTypeRepository.listActive(actor.activeCampusId)]);
    if (!balances) throw errors.notFound("Employee not found.");
    return { employee: { employmentId: id, empNo: ctx.empNo, fullName: ctx.fullName }, types: applyTypes(balances, typeRows), today };
  },

  // One application with its days: the applicant, or HR.LEAVE.VIEW covering it; anyone else gets "not found".
  async getApplication(actor, applicationId) {
    const id = applicationIdSchema.parse(applicationId);
    const app = await repo.getApplication(id);
    if (!app || app.campusId !== Number(actor.activeCampusId)) throw errors.notFound("The leave application was not found.");
    const ctx = await repo.getEmploymentContext(app.employmentId, app.fromDate);
    const own = actor.personId != null && ctx && Number(actor.personId) === ctx.personId;
    if (!own) {
      const scope = await requireScope(actor, "HR.LEAVE.VIEW").catch(() => null);
      if (!scope || !scopeAllows(scope, { organizationId: app.organizationId, departmentId: app.departmentId }, actor)) throw errors.notFound("The leave application was not found.");
    }
    const days = await repo.listDays(app.id);
    const today = campusToday();
    return {
      ...rowOf({ ...app, empNo: ctx?.empNo, fullName: ctx?.fullName }, today, actor.id),
      sanctionNote: app.sanctionNote,
      cancelReason: app.cancelReason,
      days: days.map((d) => ({ date: d.date, kind: d.dayKind, days: fmt(d.tenths), leaveTypeCode: d.leaveTypeCode, holidayName: d.holidayName, unrostered: d.unrostered })),
    };
  },
};
