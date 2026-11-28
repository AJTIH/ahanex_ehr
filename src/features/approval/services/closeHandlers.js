import "server-only";
import { leaveApplicationService } from "@/features/leave-application/services/leaveApplicationService";
import { oneHourService } from "@/features/attendance-request/services/oneHourService";
import { regularizationService } from "@/features/attendance-request/services/regularizationService";

// What each document kind does when its request ENDS WITHOUT being approved: it was rejected or returned by an approver, or withdrawn by the sender.
// A handler is (conn, actor, request, outcome) with `outcome` REJECTED, RETURNED or CANCELLED; it runs inside the same transaction as the decision (or the
// withdrawal), so the kind's own record and the request change together, and a handler that throws undoes the decision. A kind with no entry here needs
// nothing (the three employee kinds). The counterpart of executionHandlers, which runs when a request is APPROVED.
export const closeHandlers = {
  LEAVE: (conn, actor, request, outcome) => leaveApplicationService.onRequestClosed(conn, actor, request, outcome),
  LEAVE_DIRECTOR: (conn, actor, request, outcome) => leaveApplicationService.onRequestClosed(conn, actor, request, outcome),
  MISSED_PUNCH: (conn, actor, request, outcome) => regularizationService.onRequestClosed(conn, actor, request, outcome),
  MISSED_PUNCH_L2: (conn, actor, request, outcome) => regularizationService.onRequestClosed(conn, actor, request, outcome),
  MISSED_PUNCH_L3: (conn, actor, request, outcome) => regularizationService.onRequestClosed(conn, actor, request, outcome),
  MISSED_PUNCH_MONTH: (conn, actor, request, outcome) => regularizationService.onRequestClosed(conn, actor, request, outcome),
  ONE_HOUR: (conn, actor, request, outcome) => oneHourService.onRequestClosed(conn, actor, request, outcome),
  ONE_HOUR_HEAD: (conn, actor, request, outcome) => oneHourService.onRequestClosed(conn, actor, request, outcome),
};
