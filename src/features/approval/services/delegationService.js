import "server-only";
import { hasPermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { notificationService } from "@/features/notification/services/notificationService";
import * as lookup from "@/features/approval/repositories/approverLookupRepository";
import * as repo from "@/features/approval/repositories/delegationRepository";
import * as requestRepo from "@/features/approval/repositories/requestRepository";
import * as subjectRepo from "@/features/approval/repositories/subjectRepository";
import { delegationSchema } from "@/features/approval/validation/delegation-validation";
import { idSchema } from "@/features/approval/validation/request-validation";

// Hand-overs of approvals for a period. A person hands over only their own approvals; a holder of APPROVAL_DELEGATION.EDIT may set one up for,
// and end one of, anybody. While a hand-over is in force the delegate gets an extra assignment beside the delegator's own (approvalService
// adds it when a stage opens; this service adds it for the stages that are already open). Either of the two deciding cancels the other's
// row, so a stage slot is never counted twice. Every change is audited.

const notFound = () => new AppError("Delegation not found.", { code: "APPROVAL_DELEGATION_NOT_FOUND", status: 404 });
const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const isAdmin = (actor) => hasPermission(actor, "APPROVAL_DELEGATION.EDIT");

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "approval_delegations", ...entry }, conn);
}

const shape = (r) => ({
  id: Number(r.id), delegatorUserId: Number(r.delegator_user_id), delegatorName: r.delegator_name, delegateUserId: Number(r.delegate_user_id), delegateName: r.delegate_name,
  fromDate: r.from_date, toDate: r.to_date, reason: r.reason ?? null, isActive: Boolean(Number(r.is_active)),
});

export const delegationService = {
  // A bounded page: the actor's own hand-overs (given or received), or every one with the Edit right.
  async list(actor, { page = 1, pageSize = 50 } = {}) {
    if (!hasPermission(actor, "APPROVAL_DELEGATION.VIEW") && !isAdmin(actor)) throw errors.forbidden();
    const size = Math.min(Math.max(Math.trunc(Number(pageSize)) || 50, 1), 200);
    const current = Math.max(Math.trunc(Number(page)) || 1, 1);
    const all = isAdmin(actor);
    const [rows, total] = await Promise.all([
      repo.list(actor.activeCampusId, actor.id, { all, limit: size, offset: (current - 1) * size }),
      repo.count(actor.activeCampusId, actor.id, { all }),
    ]);
    const today = campusToday();
    return {
      items: rows.map((r) => {
        const d = shape(r);
        return { ...d, state: !d.isActive ? "ENDED" : d.toDate < today ? "FINISHED" : d.fromDate > today ? "LATER" : "IN_FORCE", mine: d.delegatorUserId === Number(actor.id) || all };
      }),
      total, page: current, pageSize: size, canChooseDelegator: all,
    };
  },

  // The people one may hand approvals to: active users of the campus (a bounded list).
  async people(actor) {
    if (!hasPermission(actor, "APPROVAL_DELEGATION.ADD") && !isAdmin(actor)) throw errors.forbidden();
    const rows = await lookup.listActivePeople(actor.activeCampusId);
    return rows.filter((u) => Number(u.id) !== Number(actor.id)).map((u) => ({ id: Number(u.id), name: `${u.display_name} (${u.username})` }));
  },

  async create(actor, input) {
    if (!hasPermission(actor, "APPROVAL_DELEGATION.ADD") && !isAdmin(actor)) throw errors.forbidden();
    const data = delegationSchema.parse(input);
    const delegatorId = data.delegatorUserId != null && isAdmin(actor) ? data.delegatorUserId : Number(actor.id);
    if (data.delegatorUserId != null && data.delegatorUserId !== Number(actor.id) && !isAdmin(actor)) throw errors.forbidden("You can hand over only your own approvals.");
    if (delegatorId === data.delegateUserId) throw errors.validation("You cannot hand approvals to the same person.", { delegateUserId: "Choose someone else." });
    if (data.toDate < campusToday()) throw errors.validation("The last day is already past.", { toDate: "Choose a last day from today on." });
    if (!(await lookup.activeUserAtCampus(data.delegateUserId, actor.activeCampusId))) throw errors.validation("The person who takes over must be an active user of this campus.", { delegateUserId: "Choose an active user." });

    return withTransaction(async (conn) => {
      if ((await repo.countOverlapping(delegatorId, data.fromDate, data.toDate, conn)) > 0) throw errors.conflict("A hand-over already covers part of this period. End it first.");
      const id = await repo.insert({ campusId: actor.activeCampusId, delegatorUserId: delegatorId, delegateUserId: data.delegateUserId, fromDate: data.fromDate, toDate: data.toDate, reason: data.reason, createdBy: actor.id }, conn);
      // Approvals that are already waiting reach the delegate at once when the hand-over has started.
      let reached = 0;
      if (data.fromDate <= campusToday()) {
        for (const open of await repo.listOpenAssignmentsOf(delegatorId, actor.activeCampusId, conn)) {
          const subject = open.subject_employee_id == null ? null : await subjectRepo.getEmployeeSubject(open.subject_employee_id, conn);
          if (subject?.user_id != null && Number(subject.user_id) === data.delegateUserId) continue; // never the person the document is about
          await requestRepo.insertAssignment(open.request_stage_id, data.delegateUserId, conn, id);
          reached += 1;
        }
      }
      await notificationService.notify(conn, { campusId: actor.activeCampusId, userId: data.delegateUserId, kind: "APPROVAL", title: "Approvals handed over to you", body: `From ${data.fromDate} to ${data.toDate}.`, href: "/approvals" });
      await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Approval delegation: ${delegatorId} -> ${data.delegateUserId}, ${data.fromDate} to ${data.toDate}`, newValues: { delegatorUserId: delegatorId, delegateUserId: data.delegateUserId, fromDate: data.fromDate, toDate: data.toDate, reached } });
      return { id, reached };
    });
  },

  // Ends a hand-over now (its still-pending delegated assignments are cancelled; the delegator's own stay).
  async end(actor, delegationId) {
    const id = idSchema.parse(delegationId);
    return withTransaction(async (conn) => {
      const row = await repo.getForUpdate(id, conn);
      if (!row || Number(row.campus_id) !== Number(actor.activeCampusId)) throw notFound();
      if (Number(row.delegator_user_id) !== Number(actor.id) && !isAdmin(actor)) throw errors.forbidden();
      if (!Number(row.is_active)) return { ok: true };
      await repo.end(id, conn);
      await repo.cancelDelegatedAssignments(id, conn);
      await audit(actor, conn, { eventType: "UPDATE", entityId: id, summary: `Approval delegation ${id} ended`, oldValues: { isActive: true }, newValues: { isActive: false } });
      return { ok: true };
    });
  },
};
