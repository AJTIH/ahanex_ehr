import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { auditService } from "@/services/auditService";
import { getDocumentKind } from "@/features/approval/constants/document-kinds";
import * as executionRepo from "@/features/approval/repositories/executionRepository";
import * as requestRepo from "@/features/approval/repositories/requestRepository";
import { executionHandlers } from "@/features/approval/services/executionHandlers";

// What happens once a request is APPROVED: the document kind's own action runs (confirm the probation, issue the next term, confirm the
// employee). It runs in its OWN transaction after the approval committed; if it fails everything it wrote is rolled back, the request stays
// APPROVED and the execution is marked FAILED with a readable message, so an administrator can run it again (retry). Running twice is safe:
// a DONE execution is never run again, and each handler checks that its record still needs the action.

const notFound = () => new AppError("Approval execution not found.", { code: "APPROVAL_EXECUTION_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "approval_executions", ...entry }, conn);
}

// A message safe to show: an expected error's own text, never SQL or a stack trace.
const messageOf = (error) => (error instanceof AppError ? error.message : "The action failed unexpectedly. See the server log.");

export const executionService = {
  // Runs the action of an APPROVED request. Returns { status: "DONE" | "FAILED", error? } and never throws for a failing action.
  async run(actor, requestId) {
    const execution = await executionRepo.getByRequest(requestId);
    if (!execution) throw notFound();
    if (execution.status === "DONE") return { status: "DONE" };
    try {
      await withTransaction(async (conn) => {
        const locked = await executionRepo.getForUpdate(execution.id, conn);
        if (locked.status === "DONE") return;
        const request = await requestRepo.getRequest(requestId, conn);
        if (!request || request.status !== "APPROVED") throw errors.conflict("Only an approved request can run its action.");
        getDocumentKind(request.document_type);
        const handler = executionHandlers[request.document_type];
        if (!handler) throw errors.conflict("This document kind has no action to run.");
        await handler(actor, request, conn);
        await executionRepo.markDone(execution.id, conn);
        await audit(actor, conn, { eventType: "UPDATE", entityId: execution.id, summary: `Approval request ${request.request_no}: the approved action ran (${request.document_type})` });
      });
      return { status: "DONE" };
    } catch (error) {
      logger.warn("Approval action failed", { requestId, error });
      const message = messageOf(error);
      await withTransaction(async (conn) => {
        await executionRepo.markFailed(execution.id, message, conn);
        await audit(actor, conn, { eventType: "UPDATE", entityId: execution.id, summary: `Approval request ${requestId}: the approved action failed`, newValues: { error: message } });
      });
      return { status: "FAILED", error: message };
    }
  },

  // Runs a FAILED execution again (the "Approval failures" screen).
  async retry(actor, executionId) {
    const scope = await requireScope(actor, "APPROVAL_EXECUTION.EDIT");
    if (!scope.all) throw errors.forbidden();
    const execution = await executionRepo.getById(Number(executionId));
    if (!execution) throw notFound();
    const request = await requestRepo.getRequest(execution.request_id);
    if (!request || Number(request.campus_id) !== Number(actor.activeCampusId)) throw notFound();
    if (execution.status !== "FAILED") throw errors.conflict("Only a failed action can be run again.");
    return this.run(actor, execution.request_id);
  },

  // The "Approval failures" page: a bounded page of the campus's failed executions.
  async listFailed(actor, { page = 1, pageSize = 50 } = {}) {
    const scope = await requireScope(actor, "APPROVAL_EXECUTION.VIEW");
    if (!scope.all) throw errors.forbidden();
    const size = Math.min(Math.max(Math.trunc(Number(pageSize)) || 50, 1), 200);
    const current = Math.max(Math.trunc(Number(page)) || 1, 1);
    const [rows, total] = await Promise.all([
      executionRepo.listFailed(actor.activeCampusId, { limit: size, offset: (current - 1) * size }),
      executionRepo.countFailed(actor.activeCampusId),
    ]);
    return {
      total, page: current, pageSize: size,
      items: rows.map((r) => ({ id: Number(r.id), requestId: Number(r.request_id), requestNo: Number(r.request_no), kindLabel: getDocumentKind(r.document_type).label, subjectSummary: r.subject_summary, attempts: Number(r.attempts), lastError: r.last_error, finishedAt: r.finished_at })),
    };
  },
};
