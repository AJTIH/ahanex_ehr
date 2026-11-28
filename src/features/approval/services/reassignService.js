import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { notificationService } from "@/features/notification/services/notificationService";
import { neededCount } from "@/features/approval/constants/completion-rules";
import { getDocumentKind } from "@/features/approval/constants/document-kinds";
import * as lookup from "@/features/approval/repositories/approverLookupRepository";
import * as repo from "@/features/approval/repositories/requestRepository";
import * as subjectRepo from "@/features/approval/repositories/subjectRepository";

// "Approvals needing an approver": stages held because their approver sources found nobody (or fewer people than the stage needs). An
// administrator names the approvers here and the stage opens. Needs APPROVAL_REASSIGN.VIEW / EDIT for the whole campus.

const notFound = () => new AppError("The held stage was not found.", { code: "APPROVAL_STAGE_NOT_FOUND", status: 404 });

async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

export const reassignService = {
  async listHeld(actor, { page = 1, pageSize = 50 } = {}) {
    await requireCampusWide(actor, "APPROVAL_REASSIGN.VIEW");
    const size = Math.min(Math.max(Math.trunc(Number(pageSize)) || 50, 1), 200);
    const current = Math.max(Math.trunc(Number(page)) || 1, 1);
    const [rows, total, people] = await Promise.all([
      repo.listHeld(actor.activeCampusId, { limit: size, offset: (current - 1) * size }),
      repo.countHeld(actor.activeCampusId),
      lookup.listActivePeople(actor.activeCampusId),
    ]);
    return {
      total, page: current, pageSize: size,
      people: people.map((u) => ({ id: Number(u.id), name: `${u.display_name} (${u.username})` })),
      items: rows.map((r) => ({
        stageId: Number(r.stage_id), requestId: Number(r.request_id), requestNo: Number(r.request_no), kindLabel: getDocumentKind(r.document_type).label, subjectSummary: r.subject_summary,
        stageNo: Number(r.stage_no), stageName: r.stage_name, stageType: r.stage_type, completionRule: r.completion_rule, requiredCount: r.required_count == null ? null : Number(r.required_count),
        heldReason: r.held_reason, since: r.opened_at,
      })),
    };
  },

  // Names the approvers of a held stage and opens it. The people must be active at the campus and not the person the document is about.
  async assign(actor, stageId, userIds) {
    await requireCampusWide(actor, "APPROVAL_REASSIGN.EDIT");
    const ids = [...new Set((Array.isArray(userIds) ? userIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (ids.length === 0) throw errors.validation("Choose at least one person.", { userIds: "Choose at least one person." });
    return withTransaction(async (conn) => {
      const peek = await repo.getStageForUpdate(Number(stageId), conn);
      if (!peek) throw notFound();
      const request = await repo.getRequestForUpdate(peek.request_id, conn);
      const stage = await repo.getStageForUpdate(Number(stageId), conn);
      if (!request || Number(request.campus_id) !== Number(actor.activeCampusId) || request.status !== "PENDING" || stage.status !== "HELD") throw notFound();
      const subject = request.subject_employee_id == null ? null : await subjectRepo.getEmployeeSubject(request.subject_employee_id, conn);
      for (const id of ids) {
        if (subject?.user_id != null && Number(subject.user_id) === id) throw errors.validation("The person the document is about cannot approve it.", { userIds: "Choose someone else." });
        if (!(await lookup.activeUserAtCampus(id, actor.activeCampusId, conn))) throw errors.validation("Every approver must be an active user of this campus.", { userIds: "Choose active users." });
      }
      const needed = neededCount(stage.completion_rule, stage.required_count == null ? null : Number(stage.required_count), ids.length);
      if (needed === null) throw errors.validation(`This stage needs ${stage.required_count} approvers; you named ${ids.length}.`, { userIds: `Name at least ${stage.required_count}.` });
      await repo.activateStage(stage.id, { neededCount: needed, dueDays: stage.due_days == null ? null : Number(stage.due_days) }, conn);
      for (const id of ids) await repo.insertAssignment(stage.id, id, conn);
      await repo.insertAction({ requestId: request.id, requestStageId: stage.id, actorUserId: actor.id, outcome: "ASSIGNED" }, conn);
      await notificationService.notifyMany(conn, ids, { campusId: request.campus_id, kind: "APPROVAL", title: `${stage.name}: ${request.subject_summary}`, body: `Request ${request.request_no} is waiting for you.`, href: `/approvals/${request.id}`, source: { module: "approval", id: request.id } });
      const { ip } = await getRequestContext();
      await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "approval_requests", entityId: request.id, eventType: "UPDATE", summary: `Approval request ${request.request_no}: ${ids.length} approver(s) named for stage ${stage.stage_no}`, newValues: { stageNo: Number(stage.stage_no), approvers: ids.length } }, conn);
      return { ok: true };
    });
  },
};
