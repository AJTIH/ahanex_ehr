import "server-only";
import { employmentService } from "@/features/employee/services/employmentService";
import { probationService } from "@/features/employee/services/probationService";
import { leaveApplicationService } from "@/features/leave-application/services/leaveApplicationService";
import { oneHourService } from "@/features/attendance-request/services/oneHourService";
import { regularizationService } from "@/features/attendance-request/services/regularizationService";

// What each document kind does once its request is APPROVED. Each handler is (actor, request, conn): `actor` is the person whose decision
// completed the request, `request.payload` holds the parameters saved at submit time, `conn` is the execution transaction. The approvers
// have decided, so these call the employee module's approved-path methods, which skip the rights check the screens apply to the requester.
export const executionHandlers = {
  PROBATION_CONFIRMATION: async (actor, request, conn) => {
    await probationService.confirmApproved(conn, actor, { employeeId: Number(request.subject_id), confirmedOn: request.payload?.confirmedOn ?? request.payload?.endsOn }); // the approver's date, else the probation end date seen at sending
  },

  CONTRACT_RENEWAL: async (actor, request, conn) => {
    const { action, categoryId, termStart, leftOn } = request.payload ?? {};
    const employeeId = Number(request.subject_id);
    // Close the contract: the term ends on its end day and the employment ends (reason: contract completed). Otherwise renew or convert.
    if (action === "CLOSE") await employmentService.endEmployment(conn, actor, { employeeId, leftOn, reason: "COMPLETED" });
    else await employmentService.issueNextTerm(conn, actor, { employeeId, action, categoryId: Number(categoryId), termStart });
  },

  // The approval itself is the record: the profile page and reports read the newest APPROVED request for the employee. No table of its own
  // (no schema change); if the owner wants a stored "profile approved on" flag, that is a later, approved migration.
  EMPLOYEE_PROFILE: async () => {},

  // A leave application: the ledger is debited for its leave days and the application becomes APPROVED. Both kinds do the same (they differ only in who approved).
  // A failure (the balance no longer covers the leave) rolls everything back, shows on "Approval failures" and leaves the application PENDING.
  LEAVE: (actor, request, conn) => leaveApplicationService.applyApproved(conn, actor, request),
  LEAVE_DIRECTOR: (actor, request, conn) => leaveApplicationService.applyApproved(conn, actor, request),

  // A missed-punch request or a one-hour permission: the request becomes APPROVED (the attendance sheets then read the day as MPP / OHP). The four missed-punch kinds differ only in who approved.
  MISSED_PUNCH: (actor, request, conn) => regularizationService.applyApproved(conn, actor, request),
  MISSED_PUNCH_L2: (actor, request, conn) => regularizationService.applyApproved(conn, actor, request),
  MISSED_PUNCH_L3: (actor, request, conn) => regularizationService.applyApproved(conn, actor, request),
  MISSED_PUNCH_MONTH: (actor, request, conn) => regularizationService.applyApproved(conn, actor, request),
  ONE_HOUR: (actor, request, conn) => oneHourService.applyApproved(conn, actor, request),
  ONE_HOUR_HEAD: (actor, request, conn) => oneHourService.applyApproved(conn, actor, request),
};
