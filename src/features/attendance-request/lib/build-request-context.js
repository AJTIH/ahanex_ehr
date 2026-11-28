import "server-only";
import { errors } from "@/lib/errors";
import * as teamRepository from "@/features/attendance/repositories/teamAttendanceRepository";
import { istParts } from "@/features/attendance/rules/month-view";
import { attendanceRuleService } from "@/features/attendance/services/attendanceRuleService";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import { workflowService } from "@/features/approval/services/workflowService";
import * as leaveApplicationRepository from "@/features/leave-application/repositories/leaveApplicationRepository";
import * as writeRepository from "@/features/attendance-request/repositories/attendanceRequestWriteRepository";
import { employeeYear } from "@/features/attendance-request/rules/employee-year";

// What the two request services need to know about the signed-in employee and the policy, read from the database and never from the browser. `conn` is the caller's
// transaction (submit) or the pool (preview).

export const todayOf = (nowMs) => istParts(nowMs).date;

// The id of the signed-in person's own employment, from the login's person (never from the request). A plain read on the pool: a send calls this BEFORE its transaction so that the
// employment lock is the first statement of the transaction (see the services' submit).
//
// The signed-in person's own employment (found from the login's person, never from the request), as the leave module reads it on `date`: the term, the department and
// organization in force that day, the login linked to the person, the date the employment started and ended.
export async function resolveOwnEmploymentId(actor) {
  if (actor.personId == null) throw errors.validation("Your login is not linked to an employee. Ask HR.");
  const latest = await employmentRepository.findLatestEmployment(actor.personId);
  if (!latest) throw errors.validation("You have no employment record. Ask HR.");
  return Number(latest.id);
}

export async function loadOwnEmployment(actor, date, conn) {
  const employmentId = await resolveOwnEmploymentId(actor);
  const ctx = await leaveApplicationRepository.getEmploymentContext(employmentId, date, conn);
  if (!ctx || ctx.campusId !== Number(actor.activeCampusId)) throw errors.notFound("Employee not found.");
  return ctx;
}

// The policy numbers both requests use, plus the attendance rule's "regularise within" days for the employee's organization.
export async function loadSettings(ctx) {
  const [policy, rules] = await Promise.all([hrPolicyService.getPolicy(), attendanceRuleService.resolveForOrganization(ctx.campusId, ctx.organizationId)]);
  return {
    withinDays: rules.regularizeWithinDays ?? 2,
    level1Max: policy.regularizeLevel1Max,
    level2Max: policy.regularizeLevel2Max,
    monthMax: policy.regularizeMonthMax,
    perYear: policy.oneHourPerYear,
    perMonth: policy.oneHourPerMonth,
    lockDay: policy.attendanceLockDay,
    lockTime: policy.attendanceLockTime,
  };
}

// The employee's live (waiting or approved) requests of one kind that matter for the limits of `date`: the employee year AND the calendar month of the date (a month can
// straddle two employee years). -> [{ date, status }]
export async function loadLive(kind, ctx, date, conn) {
  const period = employeeYear(ctx.startedOn, date);
  const monthFirst = `${date.slice(0, 7)}-01`;
  const monthLast = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const from = [period.from, monthFirst].sort()[0];
  const to = [period.to, monthLast].sort().at(-1);
  return writeRepository.listLive(kind, ctx.employmentId, from, to, conn);
}

// Whether the employee heads a department today (their own request then goes to the chain without the head's step).
export async function isHeadOfDepartment(ctx, today) {
  if (ctx.userId == null) return false;
  const headed = await teamRepository.headedDepartmentIds(Number(ctx.userId), ctx.campusId, today);
  return headed.length > 0;
}

// The stage names of the workflow a request of `kind` would go through, or null when no workflow has been created for it.
export async function stepsFor(kind, ctx, conn) {
  const match = await workflowService.findFor(kind, { campusId: ctx.campusId, organizationId: ctx.organizationId, departmentId: ctx.departmentId, employmentCategoryId: ctx.categoryId }, conn);
  if (!match) return null;
  const version = await workflowService.loadVersionById(match.versionId, conn);
  return version.stages.map((stage) => ({ stageNo: stage.stageNo, name: stage.name, skippable: Boolean(stage.skipIfNoApprover) }));
}
