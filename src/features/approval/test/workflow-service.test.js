import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/approval/repositories/workflowRepository", () => ({
  listRows: vi.fn(), countRows: vi.fn(), getRow: vi.fn(), getRowForUpdate: vi.fn(), findByName: vi.fn(), findByCode: vi.fn(), insertWorkflow: vi.fn(), updateDetails: vi.fn(),
  setActive: vi.fn(), listDepartmentsOf: vi.fn(), insertDepartment: vi.fn(), deleteDepartment: vi.fn(), setDepartmentsActive: vi.fn(), departmentsOfOrganization: vi.fn(),
  departmentClashes: vi.fn(), organizationClash: vi.fn(), listActiveCoverage: vi.fn(), insertVersion: vi.fn(), nextVersionNo: vi.fn(), listVersions: vi.fn(),
  getVersionByNo: vi.fn(), getVersionById: vi.fn(), defaultVersion: vi.fn(), getVersionOfStatus: vi.fn(), retireVersion: vi.fn(), publishVersion: vi.fn(),
  updateVersionNote: vi.fn(), deleteVersion: vi.fn(), deleteStagesOf: vi.fn(), insertStage: vi.fn(), insertApprover: vi.fn(), listStages: vi.fn(), listApprovers: vi.fn(),
  findForDepartment: vi.fn(), findForOrganization: vi.fn(), listOptions: vi.fn(),
}));

const repo = await import("@/features/approval/repositories/workflowRepository");
const { auditService } = await import("@/services/auditService");
const { workflowService } = await import("@/features/approval/services/workflowService");

const admin = makeActor({ permissions: ["APPROVAL_WORKFLOW.VIEW", "APPROVAL_WORKFLOW.ADD", "APPROVAL_WORKFLOW.EDIT", "APPROVAL_WORKFLOW.PUBLISH"] });
const viewer = makeActor({ id: 11, permissions: ["APPROVAL_WORKFLOW.VIEW"] });
const row = (patch = {}) => ({
  id: 5, campus_id: 1, organization_id: 2, organization_name: "Medical College", document_type: "PROBATION_CONFIRMATION", code: "PROB-ORG", name: "Probation",
  scope: "ORGANIZATION", description: null, is_active: 1, published_version_no: null, draft_version_no: 1, version_count: 1, ...patch,
});
const orgInput = { code: "prob-org", name: "Probation", documentType: "PROBATION_CONFIRMATION", scope: "ORGANIZATION", organizationId: 2, departmentIds: [] };
const deptInput = { ...orgInput, code: "PROB-NURSING", name: "Probation nursing", scope: "DEPARTMENT", departmentIds: [10, 11] };

beforeEach(() => {
  vi.resetAllMocks();
  repo.findByCode.mockResolvedValue(null);
  repo.findByName.mockResolvedValue(null);
  repo.insertWorkflow.mockResolvedValue(5);
  repo.departmentsOfOrganization.mockImplementation(async (_org, ids) => ids);
  repo.organizationClash.mockResolvedValue(null);
  repo.departmentClashes.mockResolvedValue([]);
  repo.listOptions.mockResolvedValue({ departments: [{ id: 10, name: "Nursing", organization_id: 2, organization_name: "Medical College" }, { id: 11, name: "ICU", organization_id: 2, organization_name: "Medical College" }], organizations: [], roles: [], people: [] });
  repo.getRowForUpdate.mockResolvedValue(row());
  repo.listDepartmentsOf.mockResolvedValue([]);
});

describe("workflowService.create", () => {
  it("creates an organization-wide workflow with an empty draft and audits it in the same transaction", async () => {
    const result = await workflowService.create(admin, orgInput);
    expect(result).toEqual({ id: 5, versionNo: 1 });
    expect(repo.insertWorkflow).toHaveBeenCalledWith(expect.objectContaining({ code: "PROB-ORG", scope: "ORGANIZATION", organizationId: 2 }), TX);
    expect(repo.insertVersion).toHaveBeenCalledWith(5, 1, "DRAFT", null, admin.id, TX);
    expect(repo.insertDepartment).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityId: 5 }), TX);
  });

  it("creates a department workflow that lists several departments", async () => {
    await workflowService.create(admin, deptInput);
    expect(repo.insertDepartment).toHaveBeenCalledTimes(2);
    expect(repo.insertDepartment).toHaveBeenCalledWith(5, 10, expect.objectContaining({ documentType: "PROBATION_CONFIRMATION", isActive: true }), TX);
  });

  it("refuses a department that already belongs to another active workflow for the document", async () => {
    repo.departmentClashes.mockResolvedValue([{ department_id: 10, workflow_id: 9, name: "Nursing probation" }]);
    await expect(workflowService.create(admin, deptInput)).rejects.toThrow(/Nursing \(in "Nursing probation"\)/);
    expect(repo.insertWorkflow).not.toHaveBeenCalled();
  });

  it("refuses a second active whole-organization workflow for the organization", async () => {
    repo.organizationClash.mockResolvedValue({ id: 9, name: "Existing" });
    await expect(workflowService.create(admin, orgInput)).rejects.toThrow(/already has an active whole-organization workflow/);
  });

  it("refuses a department that is not in the chosen organization", async () => {
    repo.departmentsOfOrganization.mockResolvedValue([10]);
    await expect(workflowService.create(admin, deptInput)).rejects.toThrow(/belong to the chosen organization/);
  });

  it("refuses a duplicate code or name before writing", async () => {
    repo.findByCode.mockResolvedValue({ id: 1 });
    await expect(workflowService.create(admin, orgInput)).rejects.toThrow(/code is already used/);
    repo.findByCode.mockResolvedValue(null);
    repo.findByName.mockResolvedValue({ id: 1 });
    await expect(workflowService.create(admin, orgInput)).rejects.toThrow(/name already exists/);
  });

  it("needs the Add right for the whole campus", async () => {
    await expect(workflowService.create(viewer, orgInput)).rejects.toMatchObject({ status: 403 });
  });
});

describe("workflowService.setActive", () => {
  it("refuses to switch on a department workflow whose department another active workflow holds", async () => {
    repo.getRowForUpdate.mockResolvedValue(row({ scope: "DEPARTMENT", is_active: 0 }));
    repo.listDepartmentsOf.mockResolvedValue([{ department_id: 10, department_name: "Nursing" }]);
    repo.departmentClashes.mockResolvedValue([{ department_id: 10, workflow_id: 9, name: "Other" }]);
    await expect(workflowService.setActive(admin, 5, true)).rejects.toThrow(/Already in another active workflow/);
    expect(repo.setActive).not.toHaveBeenCalled();
  });

  it("switches the workflow and its department rows together", async () => {
    repo.getRowForUpdate.mockResolvedValue(row({ scope: "DEPARTMENT", is_active: 0 }));
    repo.listDepartmentsOf.mockResolvedValue([{ department_id: 10, department_name: "Nursing" }]);
    await workflowService.setActive(admin, 5, true);
    expect(repo.setActive).toHaveBeenCalledWith(5, true, admin.id, TX);
    expect(repo.setDepartmentsActive).toHaveBeenCalledWith(5, true, TX);
    expect(auditService.record).toHaveBeenCalled();
  });

  it("does nothing when the state is already as asked", async () => {
    await workflowService.setActive(admin, 5, true);
    expect(repo.setActive).not.toHaveBeenCalled();
  });
});

describe("workflowService.publish", () => {
  const draft = { id: 21, version_no: 2, status: "DRAFT" };
  const stages = () => [{ id: 31, stage_no: 1, name: "HoD", stage_type: "APPROVAL", completion_rule: "ANY", required_count: null, due_days: null }];

  it("retires the version in force and publishes the draft", async () => {
    repo.getVersionOfStatus.mockImplementation(async (_id, status) => (status === "DRAFT" ? draft : { id: 20, version_no: 1, status: "PUBLISHED" }));
    repo.listStages.mockResolvedValue(stages());
    repo.listApprovers.mockResolvedValue([{ stage_id: 31, source: "DEPT_HEAD", department_id: null, role_id: null, user_id: null }]);
    const result = await workflowService.publish(admin, 5);
    expect(result).toEqual({ versionNo: 2, retiredVersionNo: 1 });
    expect(repo.retireVersion).toHaveBeenCalledWith(20, TX);
    expect(repo.publishVersion).toHaveBeenCalledWith(21, admin.id, TX);
    expect(repo.retireVersion.mock.invocationCallOrder[0]).toBeLessThan(repo.publishVersion.mock.invocationCallOrder[0]);
  });

  it("refuses a draft with a stage that has no approver", async () => {
    repo.getVersionOfStatus.mockImplementation(async (_id, status) => (status === "DRAFT" ? draft : null));
    repo.listStages.mockResolvedValue(stages());
    repo.listApprovers.mockResolvedValue([]);
    await expect(workflowService.publish(admin, 5)).rejects.toThrow(/Stage 1 has no approver/);
    expect(repo.publishVersion).not.toHaveBeenCalled();
  });

  it("needs the Publish right", async () => {
    const editor = makeActor({ id: 12, permissions: ["APPROVAL_WORKFLOW.VIEW", "APPROVAL_WORKFLOW.EDIT"] });
    await expect(workflowService.publish(editor, 5)).rejects.toMatchObject({ status: 403 });
  });
});

describe("workflowService.saveDraft", () => {
  const input = { note: null, stages: [{ name: "HoD", stageType: "APPROVAL", completionRule: "ANY", requiredCount: null, dueDays: null, approvers: [{ source: "DEPT_HEAD" }] }] };

  it("replaces the stages of the draft only", async () => {
    repo.getVersionOfStatus.mockResolvedValue({ id: 21, version_no: 2, status: "DRAFT" });
    await workflowService.saveDraft(admin, 5, input);
    expect(repo.deleteStagesOf).toHaveBeenCalledWith(21, TX);
    expect(repo.insertStage).toHaveBeenCalledWith(21, 1, expect.objectContaining({ name: "HoD" }), TX);
    expect(repo.insertApprover).toHaveBeenCalledTimes(1);
  });

  it("saves the skip flag of a stage", async () => {
    repo.getVersionOfStatus.mockResolvedValue({ id: 21, version_no: 2, status: "DRAFT" });
    const two = { note: null, stages: [{ ...input.stages[0], skipIfNoApprover: true }, input.stages[0]] };
    await workflowService.saveDraft(admin, 5, two);
    expect(repo.insertStage).toHaveBeenNthCalledWith(1, 21, 1, expect.objectContaining({ skipIfNoApprover: true }), TX);
    expect(repo.insertStage).toHaveBeenNthCalledWith(2, 21, 2, expect.objectContaining({ skipIfNoApprover: false }), TX);
  });

  it("refuses when there is no draft", async () => {
    repo.getVersionOfStatus.mockResolvedValue(null);
    await expect(workflowService.saveDraft(admin, 5, input)).rejects.toThrow(/no draft/);
    expect(repo.deleteStagesOf).not.toHaveBeenCalled();
  });
});

describe("workflowService.newDraft / discardDraft", () => {
  it("refuses a second draft", async () => {
    repo.getVersionOfStatus.mockResolvedValue({ id: 21, version_no: 2, status: "DRAFT" });
    await expect(workflowService.newDraft(admin, 5)).rejects.toThrow(/already a draft/);
  });

  it("copies the version in force into the new draft", async () => {
    repo.getVersionOfStatus.mockImplementation(async (_id, status) => (status === "PUBLISHED" ? { id: 20, version_no: 1 } : null));
    repo.nextVersionNo.mockResolvedValue(2);
    repo.insertVersion.mockResolvedValue(22);
    repo.listStages.mockResolvedValue([{ id: 31, stage_no: 1, name: "HoD", stage_type: "APPROVAL", completion_rule: "ANY", required_count: null, due_days: null }]);
    repo.listApprovers.mockResolvedValue([{ stage_id: 31, source: "DEPT_HEAD", department_id: null, role_id: null, user_id: null }]);
    expect(await workflowService.newDraft(admin, 5)).toEqual({ versionNo: 2 });
    expect(repo.insertStage).toHaveBeenCalledWith(22, 1, expect.objectContaining({ name: "HoD" }), TX);
  });

  it("discards the draft but never the only version", async () => {
    repo.getVersionOfStatus.mockImplementation(async (_id, status) => (status === "DRAFT" ? { id: 21, version_no: 1 } : null));
    await expect(workflowService.discardDraft(admin, 5)).rejects.toThrow(/only version/);
    repo.getRowForUpdate.mockResolvedValue(row({ version_count: 2 }));
    await workflowService.discardDraft(admin, 5);
    expect(repo.deleteVersion).toHaveBeenCalledWith(21, TX);
  });
});

describe("workflowService.loadVersionById", () => {
  it("reads the skip flag of each stage as a boolean", async () => {
    repo.listStages.mockResolvedValue([
      { id: 31, stage_no: 1, name: "HoD", stage_type: "APPROVAL", completion_rule: "ANY", required_count: null, due_days: null, skip_if_no_approver: 1 },
      { id: 32, stage_no: 2, name: "HR", stage_type: "APPROVAL", completion_rule: "ANY", required_count: null, due_days: null, skip_if_no_approver: 0 },
    ]);
    repo.listApprovers.mockResolvedValue([]);
    const version = await workflowService.loadVersionById(20, TX);
    expect(version.stages.map((s) => s.skipIfNoApprover)).toEqual([true, false]);
  });
});

describe("workflowService.findFor", () => {
  const subject = { campusId: 1, organizationId: 2, departmentId: 10 };
  const found = { id: 7, name: "W", version_id: 70 };

  it("uses the department workflow when the department has one, without looking at the organization", async () => {
    repo.findForDepartment.mockResolvedValue(found);
    expect(await workflowService.findFor("PROBATION_CONFIRMATION", subject, TX)).toEqual({ workflowId: 7, versionId: 70, name: "W" });
    expect(repo.findForOrganization).not.toHaveBeenCalled();
  });

  it("falls back to the organization workflow", async () => {
    repo.findForDepartment.mockResolvedValue(null);
    repo.findForOrganization.mockResolvedValue({ id: 8, name: "Org", version_id: 80 });
    expect(await workflowService.findFor("PROBATION_CONFIRMATION", subject, TX)).toEqual({ workflowId: 8, versionId: 80, name: "Org" });
  });

  it("returns null when neither matches (the document is sent without approval)", async () => {
    repo.findForDepartment.mockResolvedValue(null);
    repo.findForOrganization.mockResolvedValue(null);
    expect(await workflowService.findFor("PROBATION_CONFIRMATION", subject, TX)).toBeNull();
  });

  it("rejects an unknown document kind", async () => {
    await expect(workflowService.findFor("NOPE", subject, TX)).rejects.toThrow(/Unknown approval document kind/);
  });
});
