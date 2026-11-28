import "server-only";
import * as subjectRepo from "@/features/approval/repositories/subjectRepository";
import * as leaveApplicationRepository from "@/features/leave-application/repositories/leaveApplicationRepository";
import * as attendanceRequestRepository from "@/features/attendance-request/repositories/attendanceRequestWriteRepository";

// What a document is about, by the kind's `subjectType`: one loader per type, (subjectId, conn) -> Subject | null.
//   Subject = { employeeId, campusId, userId, departmentId, organizationId, employmentCategoryId, summary }
// `employeeId` / `departmentId` / `organizationId` are who and where the document concerns (workflows are matched on them, the department head is
// resolved from them, the employee's own login is never an approver); `subjectId` of the request is the record itself (the employee term for the
// three employee kinds, an application for a module kind), so one employee can have several open requests of a module kind.
// A module that sends its own kind (`moduleSubmits`) adds its entry here (leave adds `leave_application`).
// The loader of the two attendance requests: the same shape as the leave application one.
async function requestSubject(kind, subjectId, conn) {
  const a = await attendanceRequestRepository.getRequestSubject(kind, subjectId, conn);
  if (!a) return null;
  return {
    employeeId: Number(a.employee_id),
    campusId: Number(a.campus_id),
    userId: a.user_id == null ? null : Number(a.user_id),
    departmentId: a.department_id == null ? null : Number(a.department_id),
    organizationId: Number(a.organization_id),
    employmentCategoryId: Number(a.employment_category_id),
    summary: String(a.summary_text).slice(0, 200),
  };
}

export const subjectLoaders = {
  // An employee term: the department / organization come from the current assignment, the user is the login linked to the person.
  employee: async (subjectId, conn) => {
    const e = await subjectRepo.getEmployeeSubject(subjectId, conn);
    if (!e) return null;
    return {
      employeeId: Number(e.id),
      campusId: Number(e.campus_id),
      userId: e.user_id == null ? null : Number(e.user_id),
      departmentId: e.department_id == null ? null : Number(e.department_id),
      organizationId: Number(e.assignment_organization_id ?? e.term_organization_id),
      employmentCategoryId: Number(e.employment_category_id),
      summary: `Emp No ${e.employee_no} - ${e.full_name}`.slice(0, 200),
    };
  },

  // A leave application: the employee term, department and organization are the ones recorded on the application when it was sent (so a later transfer
  // does not move a running request); the user is the login linked to the employee's person (never an approver of their own leave).
  leave_application: async (subjectId, conn) => {
    const a = await leaveApplicationRepository.getApplicationSubject(subjectId, conn);
    if (!a) return null;
    return {
      employeeId: Number(a.employee_id),
      campusId: Number(a.campus_id),
      userId: a.user_id == null ? null : Number(a.user_id),
      departmentId: a.department_id == null ? null : Number(a.department_id),
      organizationId: Number(a.organization_id),
      employmentCategoryId: Number(a.employment_category_id),
      summary: String(a.summary_text).slice(0, 200),
    };
  },

  // A missed-punch request or a one-hour permission: the employee term, department and organization are the ones recorded on the request when it was sent (a later
  // transfer does not move a running request); the user is the login linked to the person (never an approver of their own request).
  attendance_regularization: (subjectId, conn) => requestSubject("regularization", subjectId, conn),
  one_hour_permission: (subjectId, conn) => requestSubject("oneHour", subjectId, conn),
};
