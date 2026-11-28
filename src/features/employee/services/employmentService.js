import "server-only";
import { getRequestContext } from "@/lib/auth/request-context";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import * as employeeRepository from "@/features/employee/repositories/employeeRepository";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import * as scheduledTermRepository from "@/features/employee/repositories/scheduledTermRepository";
import * as categoryRepository from "@/features/employment-category/repositories/employmentCategoryRepository";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import { assertRangeOpenForDepartment, assertRangeOpenForEmployee, throughToday } from "@/features/payroll/services/payrollLockGuard";
import {
  addDays,
  canAddPostRetirementTerm,
  closeReasonFor,
  dayBefore,
  daysBetween,
  needsProbation,
  nextStageOptions,
  postRetirementMonthsUsed,
  sameEmploymentAfterTraining,
  termEnd as termEndOf,
} from "@/features/employee/rules/termRules";

// The one owner of Emp ID, Emp No and every term change (CLAUDE.md rules 2, 5, 6, 11). It does NOT check permissions:
// the calling service has authorized its user. Every method takes the caller's transaction connection `conn`, so the
// numbers and the rows are only real when that transaction commits (a rollback gives the numbers back).

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

const needConn = (conn) => {
  if (!conn) throw new Error("employmentService needs the caller's transaction connection.");
};
const isOn = (value) => Boolean(Number(value));

// The category must exist in the campus and be active; its stage and term length drive the term.
async function usableCategory(actor, categoryId, conn) {
  const category = await categoryRepository.getRow(categoryId, conn);
  if (!category || Number(category.campus_id) !== Number(actor.activeCampusId) || !isOn(category.is_active)) throw errors.validation("Choose an active employment category.");
  return category;
}

export const employmentService = {
  async issueEmpId(conn, campusId) {
    needConn(conn);
    return sequenceService.nextNumber(conn, { campusId, documentType: "EMP_ID" });
  },

  async issueEmpNo(conn, campusId) {
    needConn(conn);
    return sequenceService.nextNumber(conn, { campusId, documentType: "EMPLOYEE" });
  },

  async openNewEmployment(conn, actor, { personId, startedOn }) {
    needConn(conn);
    const empId = await this.issueEmpId(conn, actor.activeCampusId);
    const employmentId = await employmentRepository.insertEmployment({ campusId: actor.activeCampusId, personId, empId, startedOn, createdBy: actor.id }, conn);
    await audit(actor, conn, { eventType: "EMPLOYMENT_OPENED", entityType: "employments", entityId: employmentId, summary: `Emp ID ${empId} issued`, newValues: { empId, personId, startedOn } });
    return { employmentId, empId };
  },

  // Opens a term (an Emp No) inside an employment: the row, its first assignment, and the probation when the policy asks for it.
  async openTerm(conn, actor, input) {
    needConn(conn);
    const category = await usableCategory(actor, input.categoryId, conn);
    if (category.stage === "POST_RETIREMENT") {
      const used = postRetirementMonthsUsed(await employmentRepository.listPostRetirementTerms(input.personId, conn));
      const verdict = canAddPostRetirementTerm(used, Number(category.term_months), category.max_total_months === null ? null : Number(category.max_total_months));
      if (!verdict.ok) throw errors.conflict(verdict.reason);
    }
    const employeeNo = await this.issueEmpNo(conn, actor.activeCampusId);
    const termEnd = termEndOf(input.termStart, category.term_months === null ? null : Number(category.term_months));
    const employeeId = await employmentRepository.insertTerm(
      {
        campusId: actor.activeCampusId,
        personId: input.personId,
        employmentId: input.employmentId,
        categoryId: input.categoryId,
        organizationId: input.organizationId,
        staffGroupId: input.staffGroupId ?? null,
        employeeNo,
        joinedOn: input.joinedOn ?? input.termStart,
        termStart: input.termStart,
        termEnd,
        previousEmployeeId: input.previousEmployeeId ?? null,
        createdBy: actor.id,
      },
      conn,
    );
    await employeeRepository.insertAssignment(
      { employeeId, organizationId: input.organizationId, departmentId: input.departmentId, designationId: input.designationId, effectiveFrom: input.termStart, createdBy: actor.id },
      conn,
    );
    if (needsProbation({ category: { hasProbation: isOn(category.has_probation) }, previousStage: input.previousStage ?? null })) {
      const policy = await hrPolicyService.getPolicy();
      await employmentRepository.insertProbation({ employeeId, startedOn: input.termStart, baseDays: policy.probationDays, createdBy: actor.id }, conn);
    }
    await audit(actor, conn, {
      eventType: "CREATE",
      entityType: "employees",
      entityId: employeeId,
      summary: `Employee ${employeeNo} added`,
      newValues: { employeeNo, employmentId: input.employmentId, categoryId: input.categoryId, termStart: input.termStart, termEnd, previousEmployeeId: input.previousEmployeeId ?? null },
    });
    return { employeeId, employeeNo };
  },

  // A person joins (a brand-new person, or one who worked here before). A trainee / NATS apprentice engaged as Contract
  // within the policy gap keeps the SAME Emp ID; every other return (a rehire, a retiree) gets a NEW Emp ID.
  async engage(conn, actor, input) {
    needConn(conn);
    const policy = await hrPolicyService.getPolicy();
    await employmentRepository.lockPerson(input.personId, conn);
    const latest = await employmentRepository.findLatestEmployment(input.personId, conn);
    if (latest && !latest.ended_on) throw errors.conflict("This person is already employed.");
    let sameId = false;
    if (latest) {
      try {
        sameId = sameEmploymentAfterTraining({ lastEndedOn: latest.ended_on, lastEndReason: latest.end_reason, lastStage: latest.last_stage, newStart: input.startedOn, maxGapDays: policy.reengageMaxGapDays });
      } catch (error) {
        if (error instanceof RangeError) throw errors.validation(error.message);
        throw error;
      }
    }

    // A joining dated in the past adds the person to every payroll month from that day: each must be open in the department joined.
    await assertRangeOpenForDepartment(conn, input.departmentId, input.startedOn, throughToday(input.startedOn));

    let employmentId;
    let empId;
    let previousEmployeeId = null;
    let previousStage = null;
    if (sameId) {
      const category = await usableCategory(actor, input.categoryId, conn);
      if (category.stage !== "CONTRACT") throw errors.validation("After training or an apprenticeship a person can only be engaged as Contract.");
      employmentId = latest.id;
      empId = Number(latest.emp_id);
      previousEmployeeId = latest.last_employee_id;
      previousStage = latest.last_stage;
      await employmentRepository.reopenEmployment(employmentId, conn);
      await audit(actor, conn, { eventType: "EMPLOYMENT_REOPENED", entityType: "employments", entityId: employmentId, summary: `Emp ID ${empId} continued after ${previousStage === "NATS" ? "apprenticeship" : "training"}`, newValues: { empId, startedOn: input.startedOn } });
    } else {
      ({ employmentId, empId } = await this.openNewEmployment(conn, actor, { personId: input.personId, startedOn: input.startedOn }));
    }
    const term = await this.openTerm(conn, actor, { ...input, employmentId, termStart: input.startedOn, previousEmployeeId, previousStage });
    return { employmentId, empId, ...term };
  },

  // The checks before a next term may be issued (also used when a renewal is only scheduled). Locks the current term and changes
  // nothing. Returns { current, toStage, category, assignment }: the locked term row, the stage the next term will have, the
  // chosen (active, right-stage) category row and the term's open placement.
  async assertNextTermAllowed(conn, actor, { employeeId, action, categoryId, termStart }) {
    needConn(conn);
    const current = await employmentRepository.getTermForUpdate(employeeId, conn);
    if (!current || Number(current.campus_id) !== Number(actor.activeCampusId)) throw errors.notFound("Employee not found.");
    if (current.status !== "ACTIVE") throw errors.conflict("This term was already changed. Refresh and check.");

    const toStage = nextStageOptions(current.stage)[action === "RENEW" ? "renew" : action === "CONVERT" ? "convert" : "none"];
    if (!toStage) throw errors.validation(action === "CONVERT" ? "A term of this stage cannot be converted." : "A term of this stage cannot be renewed.");
    const category = await usableCategory(actor, categoryId, conn);
    if (category.stage !== toStage) throw errors.validation(`Choose a ${toStage === "PERMANENT" ? "Permanent" : "category of the same stage"}.`);
    if (daysBetween(current.term_start, termStart) < 1) throw errors.validation("The next term must start after the current one started.");
    if (current.term_end && daysBetween(current.term_end, termStart) > 1) throw errors.validation("The next term must start the day after the current one ends, so there is no gap.");

    const assignment = await employmentRepository.getOpenAssignment(employeeId, conn);
    if (!assignment) throw errors.conflict("This employee has no current department. Fix it first.");
    return { current, toStage, category, assignment };
  },

  // Closes the current term and opens the next one in the same employment (renewal or conversion), after a person approved it.
  // `scheduledTermId` is set only by the worker executing a scheduled row: the manual-path hook below must not cancel that row.
  async issueNextTerm(conn, actor, { employeeId, action, categoryId, termStart, scheduledTermId = null }) {
    needConn(conn);
    const { current, toStage, assignment } = await this.assertNextTermAllowed(conn, actor, { employeeId, action, categoryId, termStart });
    // The category (and the Emp No paid) changes from termStart on: every payroll month from then to today must be open.
    await assertRangeOpenForEmployee(conn, employeeId, termStart, throughToday(termStart));
    // A renewal approved ahead of time for this term is void once the term changes (Ruling R1: except the row being executed).
    const cancelledScheduled = await scheduledTermRepository.cancelPendingForTerm(employeeId, "Done by hand", conn, { exceptId: scheduledTermId, cancelledBy: actor.id });
    const closed = await employmentRepository.closeTerm(employeeId, { closedReason: closeReasonFor(current.stage, toStage), termEnd: dayBefore(termStart), updatedBy: actor.id }, conn);
    if (!closed) throw errors.conflict("This term was already changed. Refresh and check.");
    await employeeRepository.closeOpenAssignment(employeeId, dayBefore(termStart), conn);

    try {
      const next = await this.openTerm(conn, actor, {
        personId: current.person_id,
        employmentId: current.employment_id,
        categoryId,
        organizationId: assignment.organization_id,
        staffGroupId: current.staff_group_id,
        departmentId: assignment.department_id,
        designationId: assignment.designation_id,
        termStart,
        previousEmployeeId: employeeId,
        previousStage: current.stage,
      });
      await audit(actor, conn, {
        eventType: "TERM_ISSUED",
        entityType: "employees",
        entityId: next.employeeId,
        summary: `Term ${current.employee_no} ${action === "RENEW" ? "renewed" : "converted"}: new Emp No ${next.employeeNo}`,
        oldValues: { employeeNo: Number(current.employee_no), stage: current.stage, status: "ACTIVE" },
        newValues: { employeeNo: next.employeeNo, stage: toStage, termStart, closedReason: closeReasonFor(current.stage, toStage), ...(Number(cancelledScheduled) > 0 ? { scheduledTermsCancelled: Number(cancelledScheduled) } : {}) },
      });
      return next;
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This term was already changed. Refresh and check.");
      throw error;
    }
  },

  // The employee leaves: the term and the employment both end (a Trainee / NATS term finishing normally uses COMPLETED).
  async endEmployment(conn, actor, { employeeId, leftOn, reason }) {
    needConn(conn);
    const term = await employmentRepository.getTermForUpdate(employeeId, conn);
    if (!term || Number(term.campus_id) !== Number(actor.activeCampusId)) throw errors.notFound("Employee not found.");
    if (term.status !== "ACTIVE") throw errors.conflict("This term was already changed. Refresh and check.");
    // The days after the leaving date stop being paid: every payroll month from the next day to today must be open.
    const firstDayOut = addDays(leftOn, 1);
    await assertRangeOpenForEmployee(conn, employeeId, firstDayOut, throughToday(firstDayOut));
    if (!(await employmentRepository.markTermLeft(employeeId, { leftOn, updatedBy: actor.id }, conn))) throw errors.conflict("This term was already changed. Refresh and check.");
    const cancelledScheduled = await scheduledTermRepository.cancelPendingForTerm(employeeId, "Done by hand", conn, { cancelledBy: actor.id });
    await employeeRepository.closeOpenAssignment(employeeId, leftOn, conn);
    await employmentRepository.endEmploymentRow(term.employment_id, leftOn, reason, conn);
    await audit(actor, conn, { eventType: "EMPLOYMENT_ENDED", entityType: "employments", entityId: Number(term.employment_id), summary: `Employment of Emp No ${term.employee_no} ended (${reason})`, newValues: { leftOn, reason, ...(Number(cancelledScheduled) > 0 ? { scheduledTermsCancelled: Number(cancelledScheduled) } : {}) } });
  },
};
