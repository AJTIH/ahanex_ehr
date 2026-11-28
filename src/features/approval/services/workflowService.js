import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { getDocumentKind } from "@/features/approval/constants/document-kinds";
import * as repo from "@/features/approval/repositories/workflowRepository";
import { chooseWorkflow } from "@/features/approval/rules/workflow-match";
import { checkStages, createWorkflowSchema, saveDraftSchema, updateDetailsSchema } from "@/features/approval/validation/workflow-validation";

// Approval workflow definitions (plan: doc/plan/plan-approval-workflow-v2.md). Two kinds per document kind: ORGANIZATION (one active per
// organization) and DEPARTMENT (a list of departments; a department is in one active workflow per kind). The department workflow wins.
// A version is DRAFT (editable) -> PUBLISHED (in force, never edited) -> RETIRED. A running request keeps the version it started with.
// Campus-wide data: the right must be held for the whole campus. Every change is audited in its transaction.

const notFound = () => new AppError("Approval workflow not found.", { code: "APPROVAL_WORKFLOW_NOT_FOUND", status: 404 });
const inCampus = (actor, row) => Number(row.campus_id) === Number(actor.activeCampusId);
const isOn = (value) => Boolean(Number(value));
const num = (value) => (value == null ? null : Number(value));

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "approval_workflows", ...entry }, conn);
}

async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

const duplicateName = () => errors.conflict("A workflow with this name already exists for this document.");
const duplicateCode = () => errors.conflict("This code is already used by another workflow.");
const badReference = () => errors.validation("A department, role, person or organization you chose no longer exists.");

function translate(error) {
  if (isDuplicateEntryError(error)) {
    const message = String(error.message);
    if (/uk_approval_workflows_code/.test(message)) return duplicateCode();
    if (/uk_approval_workflows_name/.test(message)) return duplicateName();
    if (/uk_approval_workflows_active_org/.test(message)) return errors.conflict("This organization already has an active whole-organization workflow for this document.");
    if (/uk_approval_workflow_departments_active/.test(message)) return errors.conflict("A department you chose is already in another active workflow for this document.");
    if (/uk_approval_workflow_versions_(draft|published)/.test(message)) return errors.conflict("The workflow changed while you were editing it. Open it again.");
    return errors.conflict("This workflow clashes with an existing one.");
  }
  if (error?.code === "ER_NO_REFERENCED_ROW_2") return badReference();
  return error;
}

// Refuses an active workflow that would break one of the two rules. `ids` are the departments the workflow would hold.
async function assertNoClash(row, ids, conn) {
  if (row.scope === "ORGANIZATION") {
    const clash = await repo.organizationClash(row.campus_id, row.document_type, row.organization_id, row.id, conn);
    if (clash) throw errors.conflict(`${row.organization_name} already has an active whole-organization workflow for this document: "${clash.name}". Switch it off first.`);
    return;
  }
  const clashes = await repo.departmentClashes(row.campus_id, row.document_type, ids, row.id, conn);
  if (clashes.length > 0) {
    const names = new Map((await repo.listOptions(row.campus_id, conn)).departments.map((d) => [Number(d.id), d.name]));
    const parts = clashes.map((c) => `${names.get(Number(c.department_id)) ?? "A department"} (in "${c.name}")`);
    throw errors.conflict(`Already in another active workflow for this document: ${parts.join(", ")}.`);
  }
}

// Writes the stages and approvers of a version.
async function writeStages(versionId, stages, conn) {
  for (const [index, stage] of stages.entries()) {
    const stageId = await repo.insertStage(versionId, index + 1, stage, conn);
    for (const approver of stage.approvers) await repo.insertApprover(stageId, approver, conn);
  }
}

const shapeRow = (row, departments = []) => ({
  id: Number(row.id),
  code: row.code,
  documentType: row.document_type,
  name: row.name,
  scope: row.scope,
  description: row.description ?? null,
  organizationId: Number(row.organization_id),
  organizationName: row.organization_name,
  departments: departments.map((d) => ({ id: Number(d.department_id), name: d.department_name })),
  isActive: isOn(row.is_active),
  publishedVersionNo: num(row.published_version_no),
  draftVersionNo: num(row.draft_version_no),
  versionCount: Number(row.version_count ?? 0),
});

const shapeVersionRow = (v) => ({
  id: Number(v.id),
  versionNo: Number(v.version_no),
  status: v.status,
  note: v.note ?? null,
  stageCount: Number(v.stage_count ?? 0),
  createdAt: v.created_at,
  createdByName: v.created_by_name ?? null,
  publishedAt: v.published_at ?? null,
  publishedByName: v.published_by_name ?? null,
});

async function loadVersion(versionRow, conn) {
  const stages = await repo.listStages(versionRow.id, conn);
  const approvers = await repo.listApprovers(stages.map((s) => s.id), conn);
  return {
    ...(versionRow.version_no ? shapeVersionRow(versionRow) : { id: Number(versionRow.id) }),
    stages: stages.map((s) => ({
      id: Number(s.id),
      stageNo: Number(s.stage_no),
      name: s.name,
      stageType: s.stage_type,
      completionRule: s.completion_rule,
      requiredCount: num(s.required_count),
      dueDays: num(s.due_days),
      skipIfNoApprover: Number(s.skip_if_no_approver) === 1,
      approvers: approvers
        .filter((a) => Number(a.stage_id) === Number(s.id))
        .map((a) => ({
          source: a.source,
          departmentId: num(a.department_id),
          roleId: num(a.role_id),
          userId: num(a.user_id),
          label: a.department_name ?? a.role_name ?? a.user_name ?? null,
        })),
    })),
  };
}

// Locks the workflow row and returns it (inside the caller's transaction), or throws not-found.
async function lockWorkflow(actor, id, conn) {
  const row = await repo.getRowForUpdate(id, conn);
  if (!row || !inCampus(actor, row)) throw notFound();
  return row;
}

export const workflowService = {
  // A bounded page (rule 16): pageSize is clamped to 1..200.
  async list(actor, { page = 1, pageSize = 50, search = "", documentType = null, active = null } = {}) {
    await requireCampusWide(actor, "APPROVAL_WORKFLOW.VIEW");
    const size = Math.min(Math.max(Math.trunc(Number(pageSize)) || 50, 1), 200);
    const current = Math.max(Math.trunc(Number(page)) || 1, 1);
    const filters = { search: String(search ?? "").trim().slice(0, 100), documentType: documentType || null, active };
    const [rows, total] = await Promise.all([
      repo.listRows(actor.activeCampusId, filters, { limit: size, offset: (current - 1) * size }),
      repo.countRows(actor.activeCampusId, filters),
    ]);
    const departments = await repo.listDepartmentsOf(rows.map((r) => Number(r.id)));
    return { items: rows.map((r) => shapeRow(r, departments.filter((d) => Number(d.workflow_id) === Number(r.id)))), total, page: current, pageSize: size };
  },

  // The workflow with one version (the one asked for, else the draft, else the one in force, else the newest) and the version list.
  async get(actor, id, { versionNo = null } = {}) {
    await requireCampusWide(actor, "APPROVAL_WORKFLOW.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    const versionRow = versionNo ? await repo.getVersionByNo(id, Number(versionNo)) : await repo.defaultVersion(id);
    if (!versionRow) throw notFound();
    const [departments, versions] = await Promise.all([repo.listDepartmentsOf([Number(id)]), repo.listVersions(id)]);
    return {
      ...shapeRow(row, departments),
      kind: getDocumentKind(row.document_type),
      version: await loadVersion(versionRow),
      versions: versions.map(shapeVersionRow),
    };
  },

  // The choices of the screens' pickers, and what is already taken so the pickers can disable it.
  //   coverage: [{ documentType, scope, organizationId, departmentId|null, workflowId, workflowName }] for every active workflow.
  async formOptions(actor) {
    await requireCampusWide(actor, "APPROVAL_WORKFLOW.VIEW");
    const [o, coverage] = await Promise.all([repo.listOptions(actor.activeCampusId), repo.listActiveCoverage(actor.activeCampusId)]);
    return {
      departments: o.departments.map((d) => ({ id: Number(d.id), name: d.name, organizationId: Number(d.organization_id), organizationName: d.organization_name })),
      organizations: o.organizations.map((x) => ({ id: Number(x.id), name: x.name })),
      roles: o.roles.map((x) => ({ id: Number(x.id), name: x.name })),
      people: o.people.map((u) => ({ id: Number(u.id), name: `${u.display_name} (${u.username})` })),
      coverage: coverage.map((c) => ({
        documentType: c.document_type, scope: c.scope, organizationId: Number(c.organization_id), departmentId: num(c.department_id), workflowId: Number(c.id), workflowName: c.name,
      })),
    };
  },

  // Creates the workflow with an empty draft version 1.
  async create(actor, input) {
    await requireCampusWide(actor, "APPROVAL_WORKFLOW.ADD");
    const data = createWorkflowSchema.parse(input);
    if (await repo.findByCode(actor.activeCampusId, data.code)) throw duplicateCode();
    if (await repo.findByName(actor.activeCampusId, data.documentType, data.name)) throw duplicateName();
    try {
      return await withTransaction(async (conn) => {
        if (data.scope === "DEPARTMENT") {
          const valid = await repo.departmentsOfOrganization(data.organizationId, data.departmentIds, conn);
          if (valid.length !== data.departmentIds.length) throw errors.validation("Every department must belong to the chosen organization.");
        }
        const row = { campus_id: actor.activeCampusId, document_type: data.documentType, scope: data.scope, organization_id: data.organizationId, organization_name: "This organization", id: 0 };
        await assertNoClash(row, data.departmentIds, conn);
        const id = await repo.insertWorkflow({ ...data, campusId: actor.activeCampusId, userId: actor.id }, conn);
        for (const departmentId of data.departmentIds) {
          await repo.insertDepartment(id, departmentId, { campusId: actor.activeCampusId, documentType: data.documentType, isActive: true }, conn);
        }
        await repo.insertVersion(id, 1, "DRAFT", null, actor.id, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityId: id,
          summary: `Approval workflow: ${data.name} created (${data.documentType}, ${data.scope === "ORGANIZATION" ? "whole organization" : `${data.departmentIds.length} department(s)`})`,
          newValues: { code: data.code, documentType: data.documentType, scope: data.scope, organizationId: data.organizationId, departments: data.departmentIds.length },
        });
        return { id, versionNo: 1 };
      });
    } catch (error) {
      throw translate(error);
    }
  },

  // The name, note and (department workflow) the departments. The code, document, organization and scope never change.
  async updateDetails(actor, id, input) {
    await requireCampusWide(actor, "APPROVAL_WORKFLOW.EDIT");
    const data = updateDetailsSchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        const row = await lockWorkflow(actor, id, conn);
        if (row.name !== data.name && (await repo.findByName(actor.activeCampusId, row.document_type, data.name, conn))) throw duplicateName();
        const before = (await repo.listDepartmentsOf([Number(id)], conn)).map((d) => Number(d.department_id));
        let after = before;
        if (row.scope === "DEPARTMENT") {
          after = data.departmentIds;
          if (after.length === 0) throw errors.validation("A department workflow needs at least one department.");
          const valid = await repo.departmentsOfOrganization(row.organization_id, after, conn);
          if (valid.length !== after.length) throw errors.validation("Every department must belong to the workflow's organization.");
          if (isOn(row.is_active)) await assertNoClash(row, after.filter((d) => !before.includes(d)), conn);
          for (const departmentId of before.filter((d) => !after.includes(d))) await repo.deleteDepartment(id, departmentId, conn);
          for (const departmentId of after.filter((d) => !before.includes(d))) {
            await repo.insertDepartment(id, departmentId, { campusId: row.campus_id, documentType: row.document_type, isActive: isOn(row.is_active) }, conn);
          }
        }
        await repo.updateDetails(id, { name: data.name, description: data.description, userId: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: Number(id),
          summary: `Approval workflow: ${data.name} details changed`,
          oldValues: { name: row.name, departments: before.length },
          newValues: { name: data.name, departments: after.length },
        });
        return { ok: true };
      });
    } catch (error) {
      throw translate(error);
    }
  },

  // Replaces the stages of the draft. Published and retired versions are never touched.
  async saveDraft(actor, id, input) {
    await requireCampusWide(actor, "APPROVAL_WORKFLOW.EDIT");
    const data = saveDraftSchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        const row = await lockWorkflow(actor, id, conn);
        const draft = await repo.getVersionOfStatus(id, "DRAFT", conn);
        if (!draft) throw errors.conflict("There is no draft to save. Make a new draft first.");
        await repo.deleteStagesOf(draft.id, conn);
        await writeStages(draft.id, data.stages, conn);
        await repo.updateVersionNote(draft.id, data.note, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: Number(id),
          summary: `Approval workflow: ${row.name} draft (version ${draft.version_no}) saved, ${data.stages.length} stage(s)`,
          newValues: { versionNo: Number(draft.version_no), stages: data.stages.length },
        });
        return { versionNo: Number(draft.version_no) };
      });
    } catch (error) {
      throw translate(error);
    }
  },

  // What would stop the saved draft from being published: [{ stageNo, message }].
  async check(actor, id) {
    await requireCampusWide(actor, "APPROVAL_WORKFLOW.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    const draft = await repo.getVersionOfStatus(id, "DRAFT");
    if (!draft) return [{ stageNo: null, message: "There is no draft." }];
    const version = await loadVersion(draft);
    return checkStages(version.stages);
  },

  // The draft becomes the version in force; the one in force (if any) is retired. Needs the Publish right.
  async publish(actor, id) {
    await requireCampusWide(actor, "APPROVAL_WORKFLOW.PUBLISH");
    try {
      return await withTransaction(async (conn) => {
        const row = await lockWorkflow(actor, id, conn);
        const draft = await repo.getVersionOfStatus(id, "DRAFT", conn);
        if (!draft) throw errors.conflict("There is no draft to publish.");
        const issues = checkStages((await loadVersion(draft, conn)).stages);
        if (issues.length > 0) throw errors.validation(issues[0].message);
        const current = await repo.getVersionOfStatus(id, "PUBLISHED", conn);
        if (current) await repo.retireVersion(current.id, conn);
        await repo.publishVersion(draft.id, actor.id, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: Number(id),
          summary: `Approval workflow: ${row.name} version ${draft.version_no} published${current ? `; version ${current.version_no} retired` : ""}`,
          newValues: { versionNo: Number(draft.version_no), retiredVersionNo: current ? Number(current.version_no) : null },
        });
        return { versionNo: Number(draft.version_no), retiredVersionNo: current ? Number(current.version_no) : null };
      });
    } catch (error) {
      throw translate(error);
    }
  },

  async discardDraft(actor, id) {
    await requireCampusWide(actor, "APPROVAL_WORKFLOW.EDIT");
    return withTransaction(async (conn) => {
      const row = await lockWorkflow(actor, id, conn);
      const draft = await repo.getVersionOfStatus(id, "DRAFT", conn);
      if (!draft) throw errors.conflict("There is no draft to discard.");
      if (!(await repo.getVersionOfStatus(id, "PUBLISHED", conn)) && Number(row.version_count) <= 1) throw errors.conflict("This is the only version. Switch the workflow off instead.");
      await repo.deleteVersion(draft.id, conn);
      await audit(actor, conn, { eventType: "UPDATE", entityId: Number(id), summary: `Approval workflow: ${row.name} draft (version ${draft.version_no}) discarded`, oldValues: { versionNo: Number(draft.version_no) } });
      return { ok: true };
    });
  },

  // A new editable draft that starts as a copy of the version in force (or the newest version).
  async newDraft(actor, id) {
    await requireCampusWide(actor, "APPROVAL_WORKFLOW.EDIT");
    try {
      return await withTransaction(async (conn) => {
        const row = await lockWorkflow(actor, id, conn);
        if (await repo.getVersionOfStatus(id, "DRAFT", conn)) throw errors.conflict("There is already a draft. Publish it or discard it first.");
        const source = (await repo.getVersionOfStatus(id, "PUBLISHED", conn)) ?? (await repo.defaultVersion(id, conn));
        const versionNo = await repo.nextVersionNo(id, conn);
        const draftId = await repo.insertVersion(id, versionNo, "DRAFT", null, actor.id, conn);
        if (source) await writeStages(draftId, (await loadVersion(source, conn)).stages, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: Number(id), summary: `Approval workflow: ${row.name} new draft (version ${versionNo})`, newValues: { versionNo } });
        return { versionNo };
      });
    } catch (error) {
      throw translate(error);
    }
  },

  // Switching on is refused when it would break a rule (another active workflow holds the organization or a department).
  async setActive(actor, id, isActive) {
    await requireCampusWide(actor, "APPROVAL_WORKFLOW.EDIT");
    try {
      await withTransaction(async (conn) => {
        const row = await lockWorkflow(actor, id, conn);
        if (isOn(row.is_active) === Boolean(isActive)) return;
        if (isActive) {
          const ids = (await repo.listDepartmentsOf([Number(id)], conn)).map((d) => Number(d.department_id));
          await assertNoClash(row, ids, conn);
        }
        await repo.setActive(id, isActive, actor.id, conn);
        await repo.setDepartmentsActive(id, isActive, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: Number(id),
          summary: `Approval workflow: ${row.name} ${isActive ? "switched on" : "switched off"}`,
          oldValues: { isActive: isOn(row.is_active) },
          newValues: { isActive: Boolean(isActive) },
        });
      });
    } catch (error) {
      throw translate(error);
    }
    return { ok: true };
  },

  // Internal (called by the approval service inside its own transaction; the caller has authorized the submit).
  // The workflow a request about `subject` would follow: its department's workflow, else its organization's, else null.
  // subject: { campusId, organizationId, departmentId }.
  async findFor(kindCode, subject, conn) {
    getDocumentKind(kindCode);
    const pack = (r) => (r ? { workflowId: Number(r.id), versionId: Number(r.version_id), name: r.name } : null);
    const department = subject.departmentId == null ? null : pack(await repo.findForDepartment(subject.campusId, kindCode, subject.departmentId, conn));
    const organization = department || subject.organizationId == null ? null : pack(await repo.findForOrganization(subject.campusId, kindCode, subject.organizationId, conn));
    return chooseWorkflow({ department, organization });
  },

  // The stages of a stored version (the approval service snapshots them into a request).
  async loadVersionById(versionId, conn) {
    return loadVersion({ id: versionId }, conn);
  },

};
