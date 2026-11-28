import "server-only";
import { hasPermission, requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { scopeAllows } from "@/lib/auth/scope";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import { notificationService } from "@/features/notification/services/notificationService";
import { neededCount } from "@/features/approval/constants/completion-rules";
import { approvalSwitchKey, getDocumentKind, listDocumentKinds } from "@/features/approval/constants/document-kinds";
import * as appSettingsRepository from "@/features/auth/repositories/appSettingsRepository";
import { outcomesFor } from "@/features/approval/constants/stage-types";
import { resolveApprovers } from "@/features/approval/rules/approver-resolver";
import * as lookup from "@/features/approval/repositories/approverLookupRepository";
import * as delegationRepo from "@/features/approval/repositories/delegationRepository";
import * as repo from "@/features/approval/repositories/requestRepository";
import * as subjectRepo from "@/features/approval/repositories/subjectRepository";
import { decideSchema, idSchema, submitSchema } from "@/features/approval/validation/request-validation";
import { closeHandlers } from "@/features/approval/services/closeHandlers";
import { subjectLoaders } from "@/features/approval/services/subjectLoaders";
import { workflowService } from "@/features/approval/services/workflowService";

// The running side of approvals (design: doc/plan/design-approval-workflow.md). submit() starts a request on the workflow that matches the
// document; decide() records one person's decision and moves the request on; cancel() withdraws it. Every change is one transaction with
// its audit row. The "on approved" action is NOT run here: decide() returns the execution id and the action layer runs it after the commit
// (executionService), so a failing action never undoes an approval that was given.

const notFound = () => new AppError("Approval request not found.", { code: "APPROVAL_REQUEST_NOT_FOUND", status: 404 });
const alreadyDecided = () => errors.conflict("This request was already decided by someone else. Reload to see where it stands.");
const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "approval_requests", ...entry }, conn);
}

// What a document is about, with the facts workflows are matched and resolved on (the loader of the kind's subject type, see subjectLoaders.js).
async function loadSubject(kind, subjectId, conn) {
  const load = subjectLoaders[kind.subjectType];
  if (!load) throw new Error(`No subject loader for ${kind.subjectType}`);
  return load(subjectId, conn);
}

const depsFor = (campusId, conn) => {
  const day = campusToday();
  return {
    liveRows: (departmentId, kind) => lookup.liveRows(departmentId, kind, day, conn),
    departmentHeadUser: (departmentId) => lookup.departmentHeadUser(departmentId, conn),
    roleUsers: (roleId) => lookup.roleUsers(roleId, campusId, conn),
    activeUser: (userId) => lookup.activeUserAtCampus(userId, campusId, conn),
  };
};

const notifyPeople = (conn, request, userIds, title, body) =>
  notificationService.notifyMany(conn, userIds, {
    campusId: request.campus_id,
    kind: "APPROVAL",
    title,
    body,
    href: `/approvals/${request.id}`,
    source: { module: "approval", id: request.id },
  });

// Opens one stage: finds its approvers, then activates it (assignments + notifications), skips it (nobody found and the stage is flagged "skip when
// nobody can act", for example the applicant is the head) or holds it (nobody / too few found). `actor` is the person whose action opened it (audit row).
async function openStage(conn, request, stage, approvers, actor) {
  const subject = await subjectRepo.getEmployeeSubject(request.subject_employee_id, conn);
  const { userIds, missing } = await resolveApprovers(approvers, { employeeUserId: subject?.user_id == null ? null : Number(subject.user_id), departmentId: request.subject_department_id == null ? null : Number(request.subject_department_id) }, depsFor(request.campus_id, conn));
  // A skippable stage nobody can act on is skipped, unless it is the last one (a request must end at a real decision): that one is held as usual.
  if (userIds.length === 0 && Number(stage.skip_if_no_approver) === 1) {
    const later = (await repo.listStages(request.id, conn)).some((s) => Number(s.stage_no) > Number(stage.stage_no) && s.status === "WAITING");
    if (later) {
      const reason = `Skipped: nobody could act (${missing.join("; ")}).`;
      await repo.skipStage(stage.id, reason, conn);
      await audit(actor, conn, { eventType: "UPDATE", entityId: request.id, summary: `Approval request ${request.request_no}: stage ${stage.stage_no} (${stage.name}) skipped, nobody could act`, newValues: { skippedStageNo: Number(stage.stage_no), reason } });
      await advance(conn, request, stage.stage_no, actor);
      return { held: false, skipped: true };
    }
  }
  const needed = neededCount(stage.completion_rule, stage.required_count == null ? null : Number(stage.required_count), userIds.length);
  await repo.setRequestState(request.id, { status: "PENDING", currentStageNo: Number(stage.stage_no) }, conn);
  if (needed === null) {
    const reason = userIds.length === 0 ? `Nobody found: ${missing.join("; ")}.` : `Needs ${stage.required_count} approvers, found ${userIds.length}.`;
    await repo.holdStage(stage.id, reason, conn);
    return { held: true };
  }
  await repo.activateStage(stage.id, { neededCount: needed, dueDays: stage.due_days == null ? null : Number(stage.due_days) }, conn);
  for (const userId of userIds) await repo.insertAssignment(stage.id, userId, conn);
  // A hand-over in force today: the delegate gets an extra assignment beside the delegator's own (never the person the document is about).
  const handovers = await delegationRepo.listInForce(userIds, request.campus_id, campusToday(), conn);
  const delegated = [];
  for (const d of handovers) {
    if (subject?.user_id != null && Number(d.delegate_user_id) === Number(subject.user_id)) continue;
    await repo.insertAssignment(stage.id, Number(d.delegate_user_id), conn, Number(d.id));
    delegated.push(Number(d.delegate_user_id));
  }
  if (delegated.length > 0) await notifyPeople(conn, request, delegated, `${stage.name}: ${request.subject_summary}`, `Request ${request.request_no} is waiting for you (handed over to you).`);
  await notifyPeople(conn, request, userIds, `${stage.name}: ${request.subject_summary}`, `Request ${request.request_no} is waiting for you.`);
  return { held: false };
}

// The approver sources of a stage, from the immutable workflow version the request started with.
async function approversOf(request, stageNo, conn) {
  const version = await workflowService.loadVersionById(request.workflow_version_id, conn);
  return version.stages.find((s) => s.stageNo === Number(stageNo))?.approvers ?? [];
}

// After a stage closed: open the next one, or finish the request as APPROVED (and queue its execution).
async function advance(conn, request, closedStageNo, actor) {
  const stages = await repo.listStages(request.id, conn);
  const next = stages.find((s) => Number(s.stage_no) > Number(closedStageNo) && s.status === "WAITING");
  if (next) {
    await openStage(conn, request, next, await approversOf(request, next.stage_no, conn), actor);
    return { status: "PENDING", executionId: null };
  }
  await repo.setRequestState(request.id, { status: "APPROVED", currentStageNo: Number(closedStageNo) }, conn);
  const executionId = await repo.insertExecution(request.id, conn);
  await notifyPeople(conn, request, [request.requested_by], `Approved: ${request.subject_summary}`, `Request ${request.request_no} was approved.`);
  return { status: "APPROVED", executionId };
}

// One row of the approvals centre, whichever list it came from (columns a list does not select come out as null).
const mapCentreRow = (r) => ({
  assignmentId: r.assignment_id == null ? null : Number(r.assignment_id), requestId: Number(r.request_id), requestNo: Number(r.request_no),
  documentType: r.document_type, kindLabel: getDocumentKind(r.document_type).label, subjectSummary: r.subject_summary, status: r.status ?? "PENDING",
  stageName: r.stage_name ?? null, stageType: r.stage_type ?? null, dueAt: r.due_at ?? null, requestedAt: r.requested_at, completedAt: r.completed_at ?? null,
  decidedAt: r.decided_at ?? null, requestedByName: r.requested_by_name ?? null,
});

// A kind with an "Approval required" switch is on unless an administrator switched it off.
async function approvalIsRequired(kind) {
  if (!kind.approvalSwitch) return true;
  return (await appSettingsRepository.getSetting(approvalSwitchKey(kind.code))) !== "0";
}

// The details an approver typed with an approval, kept on the request (the kind lists which names are allowed). A date field must be a real day
// and, when the request carries a start day, not before it. The "on approved" action reads them from the payload.
async function applyDecisionFields(conn, request, fields) {
  const kind = getDocumentKind(request.document_type);
  const patch = {};
  for (const [name, value] of Object.entries(fields)) {
    const type = kind.decisionFields?.[name];
    if (!type) throw errors.validation("This detail cannot be set on this kind of request.");
    if (type === "date") {
      const real = /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
      if (!real) throw errors.validation("Enter a real date.");
      const startedOn = request.payload?.startedOn;
      if (startedOn && value < startedOn) throw errors.validation(`The date cannot be before the probation started on ${startedOn}.`);
    }
    patch[name] = value;
  }
  await repo.mergePayload(request.id, patch, conn);
}

// Creates the request of a document for the workflow version found for it: the request, a copy of the version's stages, the SUBMITTED action, one
// audit row, and opens stage 1. Runs in the caller's transaction; the caller has authorized the actor and checked there is no open request.
async function createRequest(conn, actor, kind, data, subject, match) {
  const version = await workflowService.loadVersionById(match.versionId, conn);
  const requestNo = await sequenceService.nextNumber(conn, { campusId: subject.campusId, documentType: "APPROVAL_REQUEST" });
  const requestId = await repo.insertRequest(
    {
      campusId: subject.campusId, requestNo, documentType: data.documentType, subjectType: kind.subjectType, subjectId: data.subjectId, subjectSummary: subject.summary,
      subjectEmployeeId: subject.employeeId, subjectDepartmentId: subject.departmentId, subjectOrganizationId: subject.organizationId,
      workflowId: match.workflowId, workflowVersionId: match.versionId, payload: data.payload, requestedBy: actor.id,
    },
    conn,
  );
  for (const stage of version.stages) {
    await repo.insertStage(requestId, { stageNo: stage.stageNo, name: stage.name, stageType: stage.stageType, completionRule: stage.completionRule, requiredCount: stage.requiredCount, dueDays: stage.dueDays, skipIfNoApprover: stage.skipIfNoApprover }, conn);
  }
  await repo.insertAction({ requestId, actorUserId: actor.id, outcome: "SUBMITTED" }, conn);
  await audit(actor, conn, { eventType: "CREATE", entityId: requestId, summary: `Approval request ${requestNo} (${data.documentType}) submitted for ${subject.summary}`, newValues: { workflowId: match.workflowId, versionId: match.versionId } });

  const request = await repo.getRequest(requestId, conn);
  const first = (await repo.listStages(requestId, conn))[0];
  await openStage(conn, request, first, version.stages[0].approvers, actor);
  return { requestId, requestNo };
}

const workflowSubject = (subject) => ({ campusId: subject.campusId, organizationId: subject.organizationId, departmentId: subject.departmentId, employmentCategoryId: subject.employmentCategoryId });

export const approvalService = {
  // The kinds whose "Approval required" switch works, with where each stands (the Approval workflows page).
  async approvalSwitches(actor) {
    await requireScope(actor, "APPROVAL_WORKFLOW.VIEW");
    return Promise.all(listDocumentKinds().map(async (kind) => ({ code: kind.code, label: kind.label, switchable: Boolean(kind.approvalSwitch), required: await approvalIsRequired(kind) })));
  },

  // Switches "Approval required" on or off for one kind. Applies to the whole campus, so it needs the edit right campus-wide. Requests already
  // waiting keep going through their approval.
  async setApprovalRequired(actor, documentType, required) {
    const kind = getDocumentKind(documentType);
    const scope = await requireScope(actor, "APPROVAL_WORKFLOW.EDIT");
    if (!scope.all) throw errors.forbidden();
    if (!kind.approvalSwitch) throw errors.validation(`${kind.label} cannot skip approval.`);
    const value = required === true || required === "1" ? "1" : "0";
    await withTransaction(async (conn) => {
      const before = (await appSettingsRepository.getSetting(approvalSwitchKey(kind.code), conn)) !== "0";
      await appSettingsRepository.upsertSetting({ key: approvalSwitchKey(kind.code), value, updatedBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "SETTINGS_UPDATED", entityType: "app_settings", summary: `Approval ${value === "1" ? "required" : "switched off"} for ${kind.label}`, oldValues: { approvalRequired: before }, newValues: { approvalRequired: value === "1" } });
    });
  },

  // Whether a kind needs approval right now (the "Approval required" switch; always true for a kind without a switch). For screens that
  // label their button: "Send for approval" or "Confirm". submit() is what enforces it.
  async isRequired(documentType) {
    return approvalIsRequired(getDocumentKind(documentType));
  },

  // The open requests of one kind for some subjects (a list screen's page), as Map subjectId -> { requestId, requestNo }. The calling module
  // has authorized its own screen.
  async openRequestsFor(actor, documentType, subjectIds) {
    const ids = [...new Set(subjectIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    const rows = await repo.listOpenForSubjects(actor.activeCampusId, getDocumentKind(documentType).code, ids);
    return new Map(rows.map((r) => [Number(r.subject_id), { requestId: Number(r.id), requestNo: Number(r.request_no) }]));
  },

  // Sends a document for approval. Returns { direct: true } when the caller may act directly: no active workflow matches (as before workflows
  // existed), or the kind's "Approval required" switch is off. A kind WITH that switch, switched on, and no matching workflow is refused with
  // a message instead. Else { requestId, requestNo }. The right needed is the kind's own (HR.PROBATION.EDIT ...) in the subject's scope.
  async submit(actor, input) {
    const data = submitSchema.parse(input);
    const kind = getDocumentKind(data.documentType);
    if (kind.moduleSubmits) throw errors.validation("This request is sent from its own screen.");
    const scope = await requireScope(actor, kind.submitPermission);
    const required = await approvalIsRequired(kind);
    try {
      return await withTransaction(async (conn) => {
        const subject = await loadSubject(kind, data.subjectId, conn);
        if (!subject || subject.campusId !== Number(actor.activeCampusId)) throw errors.notFound("The record was not found.");
        if (!scopeAllows(scope, { organizationId: subject.organizationId, departmentId: subject.departmentId }, actor)) throw errors.forbidden();
        const match = await workflowService.findFor(data.documentType, workflowSubject(subject), conn);
        if (kind.approvalSwitch && !required) return { direct: true }; // approval switched off for this kind: no request, even if a workflow exists
        if (!match) {
          if (kind.approvalSwitch) throw errors.validation(`No workflow created for ${kind.label}. Create one under Settings → Approval workflows, or switch "Approval required" off.`);
          return { direct: true };
        }
        if (await repo.findOpenForSubject(subject.campusId, data.documentType, data.subjectId, conn)) throw errors.conflict("This document is already waiting for approval.");
        return await createRequest(conn, actor, kind, data, subject, match);
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This document is already waiting for approval.");
      throw error;
    }
  },

  // Starts the request of a kind its own module sends (`moduleSubmits`: leave), INSIDE the module's transaction so the module's record and its approval
  // commit or fail together. The module has already authorized the actor and validated the record; this loads the subject through the kind's loader,
  // finds the workflow and opens stage 1. A module kind is never "direct": no workflow created = refused. Returns { requestId, requestNo }.
  async start(conn, actor, input) {
    const data = submitSchema.parse(input);
    const kind = getDocumentKind(data.documentType);
    if (!kind.moduleSubmits) throw new Error(`${kind.label} is sent through approvalService.submit, not start.`);
    const subject = await loadSubject(kind, data.subjectId, conn);
    if (!subject || subject.campusId !== Number(actor.activeCampusId)) throw errors.notFound("The record was not found.");
    const match = await workflowService.findFor(data.documentType, workflowSubject(subject), conn);
    if (!match) throw errors.validation(`No workflow created for ${kind.label}. Create one under Settings → Approval workflows.`);
    if (await repo.findOpenForSubject(subject.campusId, data.documentType, data.subjectId, conn)) throw errors.conflict("This request is already waiting for approval.");
    try {
      return await createRequest(conn, actor, kind, data, subject, match);
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This request is already waiting for approval.");
      throw error;
    }
  },

  // One person's decision on one of their assignments. `after(conn, request)` is optional: the caller's own business action that must commit
  // or fail together with a REJECTED / RETURNED decision (for example a probation extension that closes the confirmation request).
  async decide(actor, assignmentId, input, after = null) {
    const id = idSchema.parse(assignmentId);
    const data = decideSchema.parse(input);
    return withTransaction(async (conn) => {
      const ref = await repo.getAssignmentRef(id, conn);
      if (!ref || Number(ref.user_id) !== Number(actor.id)) throw notFound(); // only your own assignments exist for you
      const request = await repo.getRequestForUpdate(ref.request_id, conn); // the request first: two approvers of one stage queue here
      if (!request || Number(request.campus_id) !== Number(actor.activeCampusId)) throw notFound();
      const assignment = await repo.getAssignmentForUpdate(id, conn);
      const stage = await repo.getStageForUpdate(ref.request_stage_id, conn);
      if (request.status !== "PENDING" || stage.status !== "ACTIVE" || assignment.status !== "PENDING") throw alreadyDecided();
      if (!outcomesFor(stage.stage_type).includes(data.outcome)) throw errors.validation("This decision is not available on this kind of stage.");
      if ((data.outcome === "REJECTED" || data.outcome === "RETURNED") && !data.comment) throw errors.validation("Write a comment so the requester knows why.", { comment: "Write a comment." });

      if (data.fields && Object.keys(data.fields).length) {
        if (data.outcome !== "APPROVED") throw errors.validation("These details are only taken with an approval.");
        await applyDecisionFields(conn, request, data.fields);
      }
      await repo.insertAction({ requestId: request.id, requestStageId: stage.id, actorUserId: actor.id, outcome: data.outcome, comment: data.comment }, conn);
      await repo.markAssignmentDecided(id, conn);
      if (data.outcome !== "REJECTED" && data.outcome !== "RETURNED") await repo.cancelCounterpart(stage.id, assignment, conn); // the delegator / delegate of this slot no longer needs to act

      if (data.outcome === "REJECTED" || data.outcome === "RETURNED") {
        await repo.cancelPendingAssignments(stage.id, conn);
        await repo.closeStage(stage.id, conn);
        const status = data.outcome === "REJECTED" ? "REJECTED" : "RETURNED";
        await repo.setRequestState(request.id, { status, currentStageNo: Number(stage.stage_no) }, conn);
        await notifyPeople(conn, request, [request.requested_by], `${status === "REJECTED" ? "Rejected" : "Returned"}: ${request.subject_summary}`, data.comment);
        await audit(actor, conn, { eventType: "UPDATE", entityId: request.id, summary: `Approval request ${request.request_no} ${status.toLowerCase()} at stage ${stage.stage_no}`, newValues: { outcome: data.outcome } });
        await closeHandlers[request.document_type]?.(conn, actor, request, status); // the kind's own record follows the request (leave: the application and its days)
        if (after) await after(conn, request);
        return { requestId: Number(request.id), status, executionId: null };
      }

      // A forward decision: the stage closes once enough people have acted.
      const decided = await repo.countDecided(stage.id, conn);
      let result = { status: "PENDING", executionId: null };
      if (decided >= Number(stage.needed_count)) {
        await repo.cancelPendingAssignments(stage.id, conn);
        await repo.closeStage(stage.id, conn);
        result = await advance(conn, request, stage.stage_no, actor);
      }
      await audit(actor, conn, { eventType: "UPDATE", entityId: request.id, summary: `Approval request ${request.request_no}: ${data.outcome.toLowerCase()} at stage ${stage.stage_no}`, newValues: { outcome: data.outcome, stageClosed: decided >= Number(stage.needed_count) } });
      return { requestId: Number(request.id), ...result };
    });
  },

  // The requester withdraws a request that is still open (an administrator with the workflow Edit right may too).
  async cancel(actor, requestId) {
    const id = idSchema.parse(requestId);
    return withTransaction(async (conn) => {
      const request = await repo.getRequestForUpdate(id, conn);
      if (!request || Number(request.campus_id) !== Number(actor.activeCampusId)) throw notFound();
      if (Number(request.requested_by) !== Number(actor.id) && !hasPermission(actor, "APPROVAL_WORKFLOW.EDIT")) throw errors.forbidden();
      if (request.status !== "PENDING") throw errors.conflict("Only a request that is still open can be withdrawn.");
      for (const stage of await repo.listStages(id, conn)) {
        await repo.cancelPendingAssignments(stage.id, conn);
        if (stage.status === "ACTIVE" || stage.status === "HELD") await repo.closeStage(stage.id, conn);
      }
      await repo.setRequestState(id, { status: "CANCELLED", currentStageNo: request.current_stage_no }, conn);
      await repo.insertAction({ requestId: id, actorUserId: actor.id, outcome: "CANCELLED" }, conn);
      await audit(actor, conn, { eventType: "UPDATE", entityId: id, summary: `Approval request ${request.request_no} withdrawn` });
      await closeHandlers[request.document_type]?.(conn, actor, request, "CANCELLED");
      return { ok: true };
    });
  },

  // One request with its stages, assignments and history. Readable by the requester, anyone named on it, and a workflow administrator.
  async get(actor, requestId) {
    const id = idSchema.parse(requestId);
    const request = await repo.getRequest(id);
    if (!request || Number(request.campus_id) !== Number(actor.activeCampusId)) throw notFound();
    const allowed = Number(request.requested_by) === Number(actor.id) || hasPermission(actor, "APPROVAL_WORKFLOW.VIEW") || (await repo.userIsAssigned(id, actor.id));
    if (!allowed) throw notFound();
    const [stages, assignments, actions] = await Promise.all([repo.listStages(id), repo.listAssignments(id), repo.listActions(id)]);
    return {
      id: Number(request.id), requestNo: Number(request.request_no), documentType: request.document_type, kind: getDocumentKind(request.document_type), status: request.status,
      subjectSummary: request.subject_summary, subjectId: Number(request.subject_id), currentStageNo: request.current_stage_no == null ? null : Number(request.current_stage_no),
      requestedAt: request.requested_at, completedAt: request.completed_at,
      payload: request.payload ?? null, // what was proposed (dates, names, ids): shown to the approver
      mine: assignments.filter((a) => Number(a.user_id) === Number(actor.id) && a.status === "PENDING").map((a) => Number(a.id)),
      stages: stages.map((s) => ({
        stageNo: Number(s.stage_no), name: s.name, stageType: s.stage_type, completionRule: s.completion_rule, requiredCount: s.required_count == null ? null : Number(s.required_count),
        status: s.status, neededCount: s.needed_count == null ? null : Number(s.needed_count), heldReason: s.held_reason ?? null, dueAt: s.due_at,
        assignments: assignments.filter((a) => Number(a.request_stage_id) === Number(s.id)).map((a) => ({ id: Number(a.id), userId: Number(a.user_id), userName: a.user_name, status: a.status, decidedAt: a.decided_at })),
      })),
      actions: actions.map((a) => ({ id: Number(a.id), stageNo: stages.find((s) => Number(s.id) === Number(a.request_stage_id))?.stage_no ?? null, actorName: a.actor_name, outcome: a.outcome, comment: a.comment, actedAt: a.acted_at })),
    };
  },

  // The newest request for a document, for a status line on the screen that sends it. Only what the page already shows its viewer.
  async latestFor(actor, documentType, subjectId) {
    getDocumentKind(documentType);
    const row = await repo.latestForSubject(actor.activeCampusId, documentType, idSchema.parse(subjectId));
    return row ? { id: Number(row.id), requestNo: Number(row.request_no), status: row.status, requestedAt: row.requested_at, completedAt: row.completed_at } : null;
  },

  // How many requests wait for the actor (the badge on the topbar). A failure (for example before migration 0063) never blocks the page.
  async inboxCount(actor) {
    try {
      return await repo.countInbox(actor.id, actor.activeCampusId);
    } catch {
      return 0;
    }
  },

  // The approvals centre: the tile / chip figures and the list of one tab (waiting, overdue, returned, others, decided), a bounded page.
  // A failure before migration 0063 shows an empty centre instead of an error page.
  async centre(actor, { tab = "waiting", page = 1, pageSize = 25 } = {}) {
    const size = Math.min(Math.max(Math.trunc(Number(pageSize)) || 25, 1), 100);
    const current = Math.max(Math.trunc(Number(page)) || 1, 1);
    const paging = { limit: size, offset: (current - 1) * size };
    const campusId = actor.activeCampusId;
    const raw = await repo.inboxFigures(actor.id, campusId).catch(() => null);
    const figures = {
      waiting: Number(raw?.waiting ?? 0), overdue: Number(raw?.overdue ?? 0), returned: Number(raw?.returned ?? 0),
      others: Number(raw?.others ?? 0), decided: Number(raw?.decided ?? 0),
    };
    const active = Object.hasOwn(figures, tab) ? tab : "waiting";
    let rows = [];
    if (raw) {
      if (active === "waiting") rows = await repo.listInbox(actor.id, campusId, paging);
      else if (active === "overdue") rows = await repo.listOverdue(actor.id, campusId, paging);
      else if (active === "decided") rows = await repo.listDecidedBy(actor.id, campusId, paging);
      else rows = await repo.listSentBy(actor.id, campusId, active === "returned" ? "RETURNED" : "PENDING", paging);
    }
    return { tab: active, figures, page: current, pageSize: size, total: figures[active], items: rows.map(mapCentreRow) };
  },

  // Every request the actor sent, in any state, newest first.
  async myRequests(actor, { page = 1, pageSize = 25 } = {}) {
    const size = Math.min(Math.max(Math.trunc(Number(pageSize)) || 25, 1), 100);
    const current = Math.max(Math.trunc(Number(page)) || 1, 1);
    const [rows, total] = await Promise.all([
      repo.listSentBy(actor.id, actor.activeCampusId, null, { limit: size, offset: (current - 1) * size }),
      repo.countSentBy(actor.id, actor.activeCampusId, null),
    ]);
    return { total, page: current, pageSize: size, items: rows.map(mapCentreRow) };
  },

};
