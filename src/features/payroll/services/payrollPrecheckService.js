import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { errors } from "@/lib/errors";
import { monthBoundsOf } from "@/features/payroll/rules/month";
import * as payrollPeriodRepository from "@/features/payroll/repositories/payrollPeriodRepository";
import * as precheckRepository from "@/features/payroll/repositories/payrollPrecheckRepository";
import { departmentCovered } from "@/features/payroll/services/payrollDepartmentScope";
import { startPeriodSchema } from "@/features/payroll/validations/payroll-validation";

// What stops a run (blockers) and what only deserves a look (warnings). Each item: { code, label, count, href }; only items with count > 0 are returned.
// Per department, for the people the department pays that month (design-hr-payroll-by-department 4.3, 4.4).
const item = (code, label, count, href) => ({ code, label, count, href });

export const payrollPrecheckService = {
  // Read-only. `conn` is the start transaction's connection (so the check and the lock agree) or the pool. `lockOtherMonths` (the start only) reads the department's
  // other Locked months with a locking read, so a concurrent start of another month of the same department cannot be missed (see countOtherLockedMonths).
  async run(conn, { departmentId, month, lockOtherMonths = false }) {
    const bounds = monthBoundsOf(month);
    if (!bounds) throw errors.validation("Choose a month.");
    const range = { first: bounds.first, last: bounds.last };
    const [regularizations, oneHour, leave, roster, otherLocked, noWage] = await Promise.all([
      precheckRepository.countPendingRegularizations(departmentId, range, conn),
      precheckRepository.countPendingOneHour(departmentId, range, conn),
      precheckRepository.countPendingLeave(departmentId, range, conn),
      precheckRepository.countUnpublishedRoster(departmentId, range, conn),
      lockOtherMonths ? precheckRepository.countOtherLockedMonths(departmentId, month, conn, { lock: true }) : precheckRepository.countOtherLockedMonths(departmentId, month, conn),
      precheckRepository.countWithoutWageLines(departmentId, range, conn),
    ]);
    const blockers = [
      item("PENDING_REGULARIZATIONS", "Missed-punch requests still waiting for a decision", regularizations, "/hr/attendance-report"),
      item("PENDING_ONE_HOUR", "One-hour permission requests still waiting for a decision", oneHour, "/hr/attendance-report"),
      item("PENDING_LEAVE", "Leave applications still waiting for a decision", leave, "/hr/leave/applications"),
      item("ROSTER_UNPUBLISHED", "Employees whose duty roster for this month is not published", roster, "/hr/roster"),
      item("OTHER_MONTH_LOCKED", "Another month of this department is still locked", otherLocked, "/hr/payroll"),
    ].filter((entry) => entry.count > 0);
    const warnings = [item("NO_WAGE_LINES", "Employees with no pay line in force this month", noWage, "/hr/wages")].filter((entry) => entry.count > 0);
    return { blockers, warnings };
  },

  // The screen's read-only version: HR.PAYROLL.ACCESS covering the department (campus-wide, its organization, or a department scope on it or on an
  // ancestor: departmentCovered), department in the actor's campus.
  async get(actor, input) {
    const { departmentId, month } = startPeriodSchema.parse(input);
    const scope = await requireScope(actor, "HR.PAYROLL.ACCESS");
    const department = await payrollPeriodRepository.findDepartment(departmentId);
    if (!department || department.campusId !== Number(actor.activeCampusId)) throw errors.notFound("Department not found.");
    if (!(await departmentCovered(actor, scope, department))) throw errors.forbidden();
    return payrollPrecheckService.run(undefined, { departmentId, month });
  },
};
