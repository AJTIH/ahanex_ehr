import "server-only";
import { MISSING_LABELS, SUBJECT_TYPES } from "@/features/attendance-request/constants/request-constants";
import * as repo from "@/features/attendance-request/repositories/attendanceRequestWriteRepository";

// What an approver needs to see to decide a missed-punch or a one-hour request: the day, what was missed and the time the employee gives (the approvers "judge it"), the
// permitted hour, which request of the employee year it is, and the reason. `request` is approvalService.get()'s result, which already limited it to people who may see the
// approval request, so no right is needed here (the same as probationService.forApprover). The request row must be the one this approval request was started for.
const KIND_OF_SUBJECT = { [SUBJECT_TYPES.REGULARIZATION]: "regularization", [SUBJECT_TYPES.ONE_HOUR]: "oneHour" };

export const requestFactsService = {
  // -> null for any other kind of request, or { type: 'regularization' | 'oneHour', date, nthInYear, nthInMonth, reason, ... }
  async forApprover(request) {
    const type = KIND_OF_SUBJECT[request?.kind?.subjectType];
    if (!type) return null;
    const found = await repo.getRequest(type, Number(request.subjectId));
    if (!found || found.approvalRequestId !== Number(request.id)) return null;
    const common = { type, date: found.date, nthInYear: found.nthInYear, nthInMonth: found.nthInMonth, reason: found.reason, status: found.status };
    return type === "regularization"
      ? { ...common, missing: found.missing, missingLabel: MISSING_LABELS[found.missing] ?? found.missing, claimedIn: found.claimedIn, claimedOut: found.claimedOut }
      : { ...common, shiftEnd: found.shiftEnd, permittedFrom: found.permittedFrom, permittedTo: found.permittedTo };
  },
};
