import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextNumber: vi.fn(async () => 7) } }));
vi.mock("@/features/notification/services/notificationService", () => ({ notificationService: { notifyMany: vi.fn() } }));
// A kind a module sends itself, only for these tests (the real registry has none yet; leave adds its own in plan LR1).
vi.mock("@/features/approval/constants/document-kinds", async (importOriginal) => {
  const original = await importOriginal();
  const kinds = { ...original.DOCUMENT_KINDS, TEST_MODULE_KIND: { code: "TEST_MODULE_KIND", label: "Test module kind", subjectType: "test_subject", moduleSubmits: true, description: "test" } };
  return {
    ...original,
    DOCUMENT_KINDS: kinds,
    DOCUMENT_KIND_CODES: Object.keys(kinds),
    getDocumentKind: (code) => {
      if (!kinds[code]) throw new Error(`Unknown approval document kind: ${code}`);
      return kinds[code];
    },
  };
});
// The close handlers of the leave kinds reach into the leave module; only their calling is checked here.
vi.mock("@/features/approval/services/closeHandlers", () => ({ closeHandlers: { LEAVE: vi.fn() } }));
vi.mock("@/features/leave-application/repositories/leaveApplicationRepository", () => ({ getApplicationSubject: vi.fn() }));
vi.mock("@/features/approval/services/workflowService", () => ({ workflowService: { findFor: vi.fn(), loadVersionById: vi.fn() } }));
vi.mock("@/features/auth/repositories/appSettingsRepository", () => ({ getSetting: vi.fn(), upsertSetting: vi.fn() }));
vi.mock("@/features/approval/repositories/subjectRepository", () => ({ getEmployeeSubject: vi.fn() }));
vi.mock("@/features/approval/repositories/delegationRepository", () => ({ listInForce: vi.fn(async () => []) }));
vi.mock("@/features/approval/repositories/approverLookupRepository", () => ({ liveRows: vi.fn(), departmentHeadUser: vi.fn(), roleUsers: vi.fn(), activeUserAtCampus: vi.fn() }));
vi.mock("@/features/approval/repositories/requestRepository", () => ({
  insertRequest: vi.fn(), getRequest: vi.fn(), getRequestForUpdate: vi.fn(), findOpenForSubject: vi.fn(), setRequestState: vi.fn(), insertStage: vi.fn(), listStages: vi.fn(),
  getStageForUpdate: vi.fn(), activateStage: vi.fn(), holdStage: vi.fn(), skipStage: vi.fn(), closeStage: vi.fn(), insertAssignment: vi.fn(), getAssignmentRef: vi.fn(), getAssignmentForUpdate: vi.fn(),
  markAssignmentDecided: vi.fn(), cancelPendingAssignments: vi.fn(), countDecided: vi.fn(), listAssignments: vi.fn(), insertAction: vi.fn(), listActions: vi.fn(),
  insertExecution: vi.fn(), userIsAssigned: vi.fn(), listInbox: vi.fn(), mergePayload: vi.fn(), countInbox: vi.fn(), inboxFigures: vi.fn(), listOverdue: vi.fn(), listSentBy: vi.fn(), countSentBy: vi.fn(), listDecidedBy: vi.fn(), cancelCounterpart: vi.fn(), latestForSubject: vi.fn(), listOpenForSubjects: vi.fn(),
}));

const repo = await import("@/features/approval/repositories/requestRepository");
const appSettings = await import("@/features/auth/repositories/appSettingsRepository");
const { auditService } = await import("@/services/auditService");
const subjectRepo = await import("@/features/approval/repositories/subjectRepository");
const delegationRepo = await import("@/features/approval/repositories/delegationRepository");
const lookup = await import("@/features/approval/repositories/approverLookupRepository");
const { workflowService } = await import("@/features/approval/services/workflowService");
const { approvalService } = await import("@/features/approval/services/approvalService");
const { subjectLoaders } = await import("@/features/approval/services/subjectLoaders");
const { closeHandlers } = await import("@/features/approval/services/closeHandlers");
const leaveApplicationRepository = await import("@/features/leave-application/repositories/leaveApplicationRepository");

const hr = makeActor({ id: 10, permissions: ["HR.PROBATION.EDIT", "HR.RENEWAL.EDIT", "HR.EMPLOYEE.EDIT"] });
const admin = makeActor({ id: 1, permissions: ["APPROVAL_WORKFLOW.VIEW", "APPROVAL_WORKFLOW.EDIT"] });
const approver = makeActor({ id: 31 });
const employee = { id: 55, campus_id: 1, employee_no: 1204, full_name: "Asha K", user_id: 500, department_id: 10, assignment_organization_id: 1, term_organization_id: 1, employment_category_id: 7 };
const stageDef = (stageNo, patch = {}) => ({ stageNo, name: `Stage ${stageNo}`, stageType: "APPROVAL", completionRule: "ANY", requiredCount: null, dueDays: null, approvers: [{ source: "DEPT_INCHARGE", departmentId: null, roleId: null, userId: null }], ...patch });
const request = (patch = {}) => ({ id: 90, campus_id: 1, request_no: 7, document_type: "PROBATION_CONFIRMATION", subject_id: 55, subject_summary: "Emp No 1204 - Asha K", subject_employee_id: 55, subject_department_id: 10, workflow_version_id: 11, status: "PENDING", requested_by: 10, current_stage_no: 1, ...patch });
const stageRow = (stageNo, patch = {}) => ({ id: 100 + stageNo, request_id: 90, stage_no: stageNo, name: `Stage ${stageNo}`, stage_type: "APPROVAL", completion_rule: "ANY", required_count: null, due_days: null, status: "WAITING", needed_count: null, ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  subjectRepo.getEmployeeSubject.mockResolvedValue(employee);
  lookup.liveRows.mockImplementation(async (_d, kind) => (kind === "INCHARGE" ? [{ userId: 31, sourceDepartmentId: null }, { userId: 32, sourceDepartmentId: null }] : []));
  lookup.departmentHeadUser.mockResolvedValue(null);
  lookup.roleUsers.mockResolvedValue([]);
  lookup.activeUserAtCampus.mockResolvedValue(true);
  repo.insertRequest.mockResolvedValue(90);
  repo.getRequest.mockResolvedValue(request());
  repo.findOpenForSubject.mockResolvedValue(null);
  repo.insertExecution.mockResolvedValue(5);
  appSettings.getSetting.mockResolvedValue(null); // no row = "Approval required" is on
});

describe("the leave_application subject loader", () => {
  it("turns the application's subject row into the engine's subject, with the recorded employee, department and organization", async () => {
    leaveApplicationRepository.getApplicationSubject.mockResolvedValue({ id: 5, campus_id: 1, employee_id: 55, department_id: 10, organization_id: 2, employment_category_id: 7, user_id: 500, summary_text: "Emp No 1204 - Asha K - CL 12 Jan to 14 Jan" });
    await expect(subjectLoaders.leave_application(5, TX)).resolves.toEqual({ employeeId: 55, campusId: 1, userId: 500, departmentId: 10, organizationId: 2, employmentCategoryId: 7, summary: "Emp No 1204 - Asha K - CL 12 Jan to 14 Jan" });
    leaveApplicationRepository.getApplicationSubject.mockResolvedValue({ id: 6, campus_id: 1, employee_id: 56, department_id: null, organization_id: 2, employment_category_id: 7, user_id: null, summary_text: "x" });
    await expect(subjectLoaders.leave_application(6, TX)).resolves.toMatchObject({ userId: null, departmentId: null });
    leaveApplicationRepository.getApplicationSubject.mockResolvedValue(null);
    await expect(subjectLoaders.leave_application(7, TX)).resolves.toBeNull();
  });
});

describe("approvalService.start (a kind its own module sends)", () => {
  const input = { documentType: "TEST_MODULE_KIND", subjectId: 901, payload: { note: "x" } };
  const moduleSubject = (patch = {}) => ({ employeeId: 55, campusId: 1, userId: 500, departmentId: 10, organizationId: 1, employmentCategoryId: 7, summary: "LV-2027-000001", ...patch });
  beforeEach(() => {
    subjectLoaders.test_subject = vi.fn(async () => moduleSubject());
    workflowService.findFor.mockResolvedValue({ workflowId: 3, versionId: 11, name: "W" });
    workflowService.loadVersionById.mockResolvedValue({ stages: [stageDef(1), stageDef(2, { name: "HR", approvers: [{ source: "ROLE", roleId: 4 }] })] });
    repo.listStages.mockResolvedValue([stageRow(1), stageRow(2)]);
  });

  it("creates the request about the record (not the employee), copies the stages and opens stage 1, inside the caller's transaction", async () => {
    const result = await approvalService.start(TX, hr, input);
    expect(result).toEqual({ requestId: 90, requestNo: 7 });
    expect(repo.insertRequest).toHaveBeenCalledWith(expect.objectContaining({ subjectType: "test_subject", subjectId: 901, subjectEmployeeId: 55, subjectDepartmentId: 10, subjectSummary: "LV-2027-000001" }), TX);
    expect(repo.insertStage).toHaveBeenCalledTimes(2);
    expect(repo.activateStage).toHaveBeenCalledWith(101, { neededCount: 1, dueDays: null }, TX);
  });

  it("is never direct: no workflow created is refused", async () => {
    workflowService.findFor.mockResolvedValue(null);
    await expect(approvalService.start(TX, hr, input)).rejects.toThrow(/No workflow created for Test module kind/);
    expect(repo.insertRequest).not.toHaveBeenCalled();
  });

  it("refuses a kind that is sent through submit()", async () => {
    await expect(approvalService.start(TX, hr, { documentType: "PROBATION_CONFIRMATION", subjectId: 55 })).rejects.toThrow(/approvalService\.submit/);
    expect(repo.insertRequest).not.toHaveBeenCalled();
  });

  it("refuses a record of another campus as not found", async () => {
    subjectLoaders.test_subject = vi.fn(async () => moduleSubject({ campusId: 2 }));
    await expect(approvalService.start(TX, hr, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("allows another request for the same employee about another record, but not a second open one for the same record", async () => {
    await approvalService.start(TX, hr, { ...input, subjectId: 902 });
    expect(repo.findOpenForSubject).toHaveBeenCalledWith(1, "TEST_MODULE_KIND", 902, TX);
    repo.findOpenForSubject.mockResolvedValue({ id: 80 });
    await expect(approvalService.start(TX, hr, input)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("is refused by submit(): a module kind is sent from its own screen", async () => {
    await expect(approvalService.submit(hr, input)).rejects.toThrow(/sent from its own screen/);
    expect(repo.insertRequest).not.toHaveBeenCalled();
  });
});

describe("approvalService.submit", () => {
  const input = { documentType: "PROBATION_CONFIRMATION", subjectId: 55 };

  it("refuses a probation confirmation with a message when no workflow was created and approval is required", async () => {
    workflowService.findFor.mockResolvedValue(null);
    await expect(approvalService.submit(hr, input)).rejects.toThrow(/No workflow created for Probation confirmation/);
    expect(repo.insertRequest).not.toHaveBeenCalled();
  });

  it("returns { direct: true } for a probation confirmation when the Approval required switch is off, even if a workflow exists", async () => {
    appSettings.getSetting.mockResolvedValue("0");
    workflowService.findFor.mockResolvedValue({ workflowId: 3, versionId: 11, name: "W" });
    expect(await approvalService.submit(hr, input)).toEqual({ direct: true });
    expect(repo.insertRequest).not.toHaveBeenCalled();
  });

  it("refuses a contract renewal with 'No workflow created' when approval is required and no workflow matches", async () => {
    workflowService.findFor.mockResolvedValue(null);
    await expect(approvalService.submit(hr, { documentType: "CONTRACT_RENEWAL", subjectId: 55, payload: { action: "CLOSE" } })).rejects.toThrow(/No workflow created for Contract renewal/);
    expect(repo.insertRequest).not.toHaveBeenCalled();
  });

  it("goes direct for a contract renewal when its Approval required switch is off, even if a workflow exists", async () => {
    appSettings.getSetting.mockImplementation(async (key) => (key === "approval.required.CONTRACT_RENEWAL" ? "0" : null));
    workflowService.findFor.mockResolvedValue({ workflowId: 3, versionId: 11, name: "W" });
    expect(await approvalService.submit(hr, { documentType: "CONTRACT_RENEWAL", subjectId: 55, payload: null })).toEqual({ direct: true });
    expect(repo.insertRequest).not.toHaveBeenCalled();
    // the probation switch is its own: still required
    await expect(approvalService.isRequired("PROBATION_CONFIRMATION")).resolves.toBe(true);
  });

  it("the two switches are independent: switching contract renewal off writes its own key", async () => {
    await approvalService.setApprovalRequired(admin, "CONTRACT_RENEWAL", false);
    expect(appSettings.upsertSetting).toHaveBeenCalledWith({ key: "approval.required.CONTRACT_RENEWAL", value: "0", updatedBy: 1 }, TX);
  });

  it("returns { direct: true } and writes nothing for a kind without the switch when no workflow matches", async () => {
    workflowService.findFor.mockResolvedValue(null);
    expect(await approvalService.submit(hr, { documentType: "EMPLOYEE_PROFILE", subjectId: 55 })).toEqual({ direct: true });
    expect(repo.insertRequest).not.toHaveBeenCalled();
  });

  it("copies the stages of the matching version, opens stage 1 for the incharges and notifies them", async () => {
    workflowService.findFor.mockResolvedValue({ workflowId: 3, versionId: 11, name: "W" });
    workflowService.loadVersionById.mockResolvedValue({ stages: [stageDef(1), stageDef(2, { name: "HR", approvers: [{ source: "ROLE", roleId: 4 }] })] });
    repo.listStages.mockResolvedValue([stageRow(1), stageRow(2)]);
    const result = await approvalService.submit(hr, input);
    expect(result).toEqual({ requestId: 90, requestNo: 7 });
    expect(repo.insertStage).toHaveBeenCalledTimes(2);
    expect(repo.activateStage).toHaveBeenCalledWith(101, { neededCount: 1, dueDays: null }, TX);
    expect(repo.insertAssignment).toHaveBeenCalledWith(101, 31, TX);
    expect(repo.insertAssignment).toHaveBeenCalledWith(101, 32, TX);
  });

  it("holds the first stage when nobody can approve it", async () => {
    workflowService.findFor.mockResolvedValue({ workflowId: 3, versionId: 11, name: "W" });
    workflowService.loadVersionById.mockResolvedValue({ stages: [stageDef(1)] });
    repo.listStages.mockResolvedValue([stageRow(1)]);
    lookup.liveRows.mockResolvedValue([]);
    await approvalService.submit(hr, input);
    expect(repo.holdStage).toHaveBeenCalledWith(101, expect.stringContaining("Nobody found"), TX);
    expect(repo.activateStage).not.toHaveBeenCalled();
  });

  describe("a stage flagged to skip when nobody can act", () => {
    const head = (patch = {}) => stageDef(1, { name: "HoD", approvers: [{ source: "DEPT_HEAD" }], skipIfNoApprover: true, ...patch });
    const waitingRows = (flags) => flags.map((skip, i) => stageRow(i + 1, { skip_if_no_approver: skip ? 1 : 0 }));
    beforeEach(() => {
      workflowService.findFor.mockResolvedValue({ workflowId: 3, versionId: 11, name: "W" });
      lookup.liveRows.mockImplementation(async (_d, kind) => (kind === "HEAD" ? [{ userId: 500, sourceDepartmentId: null }] : kind === "INCHARGE" ? [{ userId: 31, sourceDepartmentId: null }] : []));
    });

    it("skips the stage when the only approver is the applicant, records why, and opens the next stage", async () => {
      workflowService.loadVersionById.mockResolvedValue({ stages: [head(), stageDef(2, { name: "HR" })] });
      repo.listStages.mockResolvedValue(waitingRows([true, false]));
      await approvalService.submit(hr, input);
      expect(repo.skipStage).toHaveBeenCalledWith(101, expect.stringContaining("Skipped: nobody could act"), TX);
      expect(repo.holdStage).not.toHaveBeenCalled();
      expect(repo.activateStage).toHaveBeenCalledWith(102, { neededCount: 1, dueDays: null }, TX);
      expect(repo.insertAssignment).toHaveBeenCalledWith(102, 31, TX);
      expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: expect.stringContaining("stage 1 (Stage 1) skipped") }), TX);
    });

    it("does not skip when somebody else can approve", async () => {
      lookup.liveRows.mockImplementation(async (_d, kind) => (kind === "HEAD" ? [{ userId: 31, sourceDepartmentId: null }] : []));
      workflowService.loadVersionById.mockResolvedValue({ stages: [head(), stageDef(2, { name: "HR" })] });
      repo.listStages.mockResolvedValue(waitingRows([true, false]));
      await approvalService.submit(hr, input);
      expect(repo.skipStage).not.toHaveBeenCalled();
      expect(repo.activateStage).toHaveBeenCalledWith(101, { neededCount: 1, dueDays: null }, TX);
    });

    it("skips two skippable stages in a row and opens the third", async () => {
      workflowService.loadVersionById.mockResolvedValue({ stages: [head(), head({ name: "Director" }), stageDef(3, { name: "HR" })] });
      repo.listStages.mockResolvedValue(waitingRows([true, true, false]));
      await approvalService.submit(hr, input);
      expect(repo.skipStage).toHaveBeenCalledTimes(2);
      expect(repo.activateStage).toHaveBeenCalledWith(103, { neededCount: 1, dueDays: null }, TX);
      expect(repo.setRequestState).not.toHaveBeenCalledWith(90, expect.objectContaining({ status: "APPROVED" }), TX);
    });

    it("holds (never skips) a flagged stage that is the last one", async () => {
      workflowService.loadVersionById.mockResolvedValue({ stages: [head()] });
      repo.listStages.mockResolvedValue(waitingRows([true]));
      await approvalService.submit(hr, input);
      expect(repo.skipStage).not.toHaveBeenCalled();
      expect(repo.holdStage).toHaveBeenCalledWith(101, expect.stringContaining("Nobody found"), TX);
    });

    it("still holds an unflagged stage nobody can act on", async () => {
      workflowService.loadVersionById.mockResolvedValue({ stages: [head({ skipIfNoApprover: false }), stageDef(2, { name: "HR" })] });
      repo.listStages.mockResolvedValue(waitingRows([false, false]));
      await approvalService.submit(hr, input);
      expect(repo.skipStage).not.toHaveBeenCalled();
      expect(repo.holdStage).toHaveBeenCalledWith(101, expect.any(String), TX);
    });
  });

  it("refuses a document that already has an open request", async () => {
    workflowService.findFor.mockResolvedValue({ workflowId: 3, versionId: 11, name: "W" });
    repo.findOpenForSubject.mockResolvedValue({ id: 80 });
    await expect(approvalService.submit(hr, input)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("refuses a caller without the document's own right", async () => {
    await expect(approvalService.submit(makeActor({ id: 11 }), input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.insertRequest).not.toHaveBeenCalled();
  });
});

describe("the Approval required switch", () => {
  it("lists every kind and says which can be switched, and where each stands", async () => {
    appSettings.getSetting.mockResolvedValue("0");
    const list = await approvalService.approvalSwitches(admin);
    expect(list.find((k) => k.code === "PROBATION_CONFIRMATION")).toMatchObject({ switchable: true, required: false });
    expect(list.find((k) => k.code === "EMPLOYEE_PROFILE")).toMatchObject({ switchable: false, required: true });
    expect(list.find((k) => k.code === "CONTRACT_RENEWAL")).toMatchObject({ switchable: true, required: false });
  });

  it("switches it off with an audit row, needing the workflow Edit right campus-wide", async () => {
    await approvalService.setApprovalRequired(admin, "PROBATION_CONFIRMATION", false);
    expect(appSettings.upsertSetting).toHaveBeenCalledWith({ key: "approval.required.PROBATION_CONFIRMATION", value: "0", updatedBy: 1 }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SETTINGS_UPDATED", entityType: "app_settings" }), TX);
    await expect(approvalService.setApprovalRequired(hr, "PROBATION_CONFIRMATION", false)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses a kind that has no switch", async () => {
    await expect(approvalService.setApprovalRequired(admin, "EMPLOYEE_PROFILE", false)).rejects.toThrow(/cannot skip approval/);
    expect(appSettings.upsertSetting).not.toHaveBeenCalled();
  });

  it("isRequired follows the stored switch", async () => {
    expect(await approvalService.isRequired("PROBATION_CONFIRMATION")).toBe(true);
    appSettings.getSetting.mockResolvedValue("0");
    expect(await approvalService.isRequired("PROBATION_CONFIRMATION")).toBe(false);
  });
});

describe("approvalService.decide - decision fields and the after hook", () => {
  const baseSetup = () => {
    repo.getAssignmentRef.mockResolvedValue({ user_id: 31, request_id: 90, request_stage_id: 101 });
    repo.getRequestForUpdate.mockResolvedValue(request({ payload: { startedOn: "2026-08-24", endsOn: "2026-11-24" } }));
    repo.getAssignmentForUpdate.mockResolvedValue({ id: 5, status: "PENDING", user_id: 31 });
    repo.getStageForUpdate.mockResolvedValue(stageRow(1, { status: "ACTIVE", needed_count: 1 }));
    repo.countDecided.mockResolvedValue(0);
  };
  beforeEach(baseSetup);

  it("keeps the confirmation date the approver chose on the request with the approval", async () => {
    await approvalService.decide(approver, 5, { outcome: "APPROVED", fields: { confirmedOn: "2026-11-30" } });
    expect(repo.mergePayload).toHaveBeenCalledWith(90, { confirmedOn: "2026-11-30" }, TX);
  });

  it("refuses a date before the probation started, a made-up date, an unknown field, and fields on a return", async () => {
    await expect(approvalService.decide(approver, 5, { outcome: "APPROVED", fields: { confirmedOn: "2026-08-01" } })).rejects.toThrow(/before the probation started/);
    await expect(approvalService.decide(approver, 5, { outcome: "APPROVED", fields: { confirmedOn: "2026-02-31" } })).rejects.toThrow(/real date/);
    await expect(approvalService.decide(approver, 5, { outcome: "APPROVED", fields: { salary: "1" } })).rejects.toThrow(/cannot be set/);
    await expect(approvalService.decide(approver, 5, { outcome: "RETURNED", comment: "no", fields: { confirmedOn: "2026-11-30" } })).rejects.toThrow(/only taken with an approval/);
    expect(repo.mergePayload).not.toHaveBeenCalled();
  });

  it("runs the caller's action inside the same transaction as a RETURNED decision, and lets it undo the decision by failing", async () => {
    const after = vi.fn();
    const result = await approvalService.decide(approver, 5, { outcome: "RETURNED", comment: "Probation extended" }, after);
    expect(after).toHaveBeenCalledWith(TX, expect.objectContaining({ id: 90, document_type: "PROBATION_CONFIRMATION" }));
    expect(result.status).toBe("RETURNED");
    await expect(approvalService.decide(approver, 5, { outcome: "RETURNED", comment: "x" }, async () => { throw new Error("limit reached"); })).rejects.toThrow("limit reached");
  });

  it("does not run the hook for an approval", async () => {
    const after = vi.fn();
    await approvalService.decide(approver, 5, { outcome: "APPROVED" }, after);
    expect(after).not.toHaveBeenCalled();
  });
});

describe("approvalService.decide", () => {
  const setup = ({ stage = {}, req = {}, assignment = {}, decided = 1 } = {}) => {
    repo.getAssignmentRef.mockResolvedValue({ id: 1, user_id: 31, status: "PENDING", request_stage_id: 101, request_id: 90 });
    repo.getRequestForUpdate.mockResolvedValue(request(req));
    repo.getAssignmentForUpdate.mockResolvedValue({ id: 1, user_id: 31, status: "PENDING", request_stage_id: 101, ...assignment });
    repo.getStageForUpdate.mockResolvedValue(stageRow(1, { status: "ACTIVE", needed_count: 1, ...stage }));
    repo.countDecided.mockResolvedValue(decided);
    repo.listStages.mockResolvedValue([stageRow(1, { status: "DONE" }), stageRow(2)]);
    workflowService.loadVersionById.mockResolvedValue({ stages: [stageDef(1), stageDef(2, { approvers: [{ source: "ROLE", roleId: 4 }] })] });
    lookup.roleUsers.mockResolvedValue([60]);
  };

  it("ANY: the first approval closes the stage, cancels the other assignment and opens stage 2", async () => {
    setup();
    const result = await approvalService.decide(approver, 1, { outcome: "APPROVED" });
    expect(repo.cancelPendingAssignments).toHaveBeenCalledWith(101, TX);
    expect(repo.closeStage).toHaveBeenCalledWith(101, TX);
    expect(repo.insertAssignment).toHaveBeenCalledWith(102, 60, TX);
    expect(result).toMatchObject({ status: "PENDING", executionId: null });
  });

  it("the last stage completing approves the request and queues its execution", async () => {
    setup();
    repo.listStages.mockResolvedValue([stageRow(1, { status: "DONE" })]);
    const result = await approvalService.decide(approver, 1, { outcome: "APPROVED" });
    expect(repo.setRequestState).toHaveBeenCalledWith(90, { status: "APPROVED", currentStageNo: 1 }, TX);
    expect(result).toMatchObject({ requestId: 90, status: "APPROVED", executionId: 5 });
  });

  it("COUNT 2 of 3: the first approval leaves the stage open, the second closes it", async () => {
    setup({ stage: { completion_rule: "COUNT", required_count: 2, needed_count: 2 }, decided: 1 });
    await approvalService.decide(approver, 1, { outcome: "APPROVED" });
    expect(repo.closeStage).not.toHaveBeenCalled();
    setup({ stage: { completion_rule: "COUNT", required_count: 2, needed_count: 2 }, decided: 2 });
    await approvalService.decide(approver, 1, { outcome: "APPROVED" });
    expect(repo.closeStage).toHaveBeenCalledWith(101, TX);
  });

  it("a REVIEW stage refuses REJECTED", async () => {
    setup({ stage: { stage_type: "REVIEW" } });
    await expect(approvalService.decide(approver, 1, { outcome: "REJECTED", comment: "no" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("an ACKNOWLEDGEMENT stage accepts only ACKNOWLEDGED", async () => {
    setup({ stage: { stage_type: "ACKNOWLEDGEMENT" } });
    await expect(approvalService.decide(approver, 1, { outcome: "APPROVED" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await approvalService.decide(approver, 1, { outcome: "ACKNOWLEDGED" });
    expect(repo.markAssignmentDecided).toHaveBeenCalledWith(1, TX);
  });

  it("a reject needs a comment, ends the request and opens no later stage", async () => {
    setup();
    await expect(approvalService.decide(approver, 1, { outcome: "REJECTED" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const result = await approvalService.decide(approver, 1, { outcome: "REJECTED", comment: "Not ready" });
    expect(repo.setRequestState).toHaveBeenCalledWith(90, { status: "REJECTED", currentStageNo: 1 }, TX);
    expect(repo.activateStage).not.toHaveBeenCalled();
    expect(result.status).toBe("REJECTED");
  });

  it("tells the kind's close handler, in the same transaction, when its request is rejected; a kind without one is untouched", async () => {
    setup({ req: { document_type: "LEAVE" } });
    await approvalService.decide(approver, 1, { outcome: "REJECTED", comment: "Not now" });
    expect(closeHandlers.LEAVE).toHaveBeenCalledTimes(1);
    expect(closeHandlers.LEAVE).toHaveBeenCalledWith(TX, approver, expect.objectContaining({ id: 90, document_type: "LEAVE" }), "REJECTED");
    closeHandlers.LEAVE.mockClear();
    setup(); // PROBATION_CONFIRMATION has no handler
    await approvalService.decide(approver, 1, { outcome: "REJECTED", comment: "Not ready" });
    expect(closeHandlers.LEAVE).not.toHaveBeenCalled();
  });

  it("tells the close handler RETURNED too, and a handler that throws undoes the decision", async () => {
    setup({ req: { document_type: "LEAVE" } });
    await approvalService.decide(approver, 1, { outcome: "RETURNED", comment: "Add the dates" });
    expect(closeHandlers.LEAVE).toHaveBeenCalledWith(TX, approver, expect.anything(), "RETURNED");
    closeHandlers.LEAVE.mockRejectedValueOnce(new Error("cannot free the days"));
    await expect(approvalService.decide(approver, 1, { outcome: "REJECTED", comment: "No" })).rejects.toThrow("cannot free the days");
  });

  it("does not call the close handler when a stage is approved", async () => {
    setup({ req: { document_type: "LEAVE" } });
    await approvalService.decide(approver, 1, { outcome: "APPROVED" });
    expect(closeHandlers.LEAVE).not.toHaveBeenCalled();
  });

  it("a second decision on a stage someone already closed fails with 'already decided'", async () => {
    setup({ stage: { status: "DONE" }, assignment: { status: "CANCELLED" } });
    await expect(approvalService.decide(approver, 1, { outcome: "APPROVED" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.insertAction).not.toHaveBeenCalled();
  });

  it("another person's assignment is not found for you", async () => {
    setup();
    await expect(approvalService.decide(makeActor({ id: 77 }), 1, { outcome: "APPROVED" })).rejects.toMatchObject({ code: "APPROVAL_REQUEST_NOT_FOUND" });
  });

  it("opens stage 2 from the version the request started with, not the newest", async () => {
    setup();
    await approvalService.decide(approver, 1, { outcome: "APPROVED" });
    expect(workflowService.loadVersionById).toHaveBeenCalledWith(11, TX);
  });
});

describe("delegation inside a stage", () => {
  const input = { documentType: "PROBATION_CONFIRMATION", subjectId: 55 };
  it("gives the delegate an extra assignment beside the delegator's own when a hand-over is in force", async () => {
    workflowService.findFor.mockResolvedValue({ workflowId: 3, versionId: 11, name: "W" });
    workflowService.loadVersionById.mockResolvedValue({ stages: [stageDef(1)] });
    repo.listStages.mockResolvedValue([stageRow(1)]);
    delegationRepo.listInForce.mockResolvedValueOnce([{ id: 4, delegator_user_id: 31, delegate_user_id: 88 }]);
    await approvalService.submit(hr, input);
    expect(repo.insertAssignment).toHaveBeenCalledWith(101, 88, TX, 4);
  });

  it("never hands an approval to the person the document is about", async () => {
    workflowService.findFor.mockResolvedValue({ workflowId: 3, versionId: 11, name: "W" });
    workflowService.loadVersionById.mockResolvedValue({ stages: [stageDef(1)] });
    repo.listStages.mockResolvedValue([stageRow(1)]);
    delegationRepo.listInForce.mockResolvedValueOnce([{ id: 4, delegator_user_id: 31, delegate_user_id: 500 }]);
    await approvalService.submit(hr, input);
    expect(repo.insertAssignment).not.toHaveBeenCalledWith(101, 500, TX, 4);
  });

  it("cancels the other half of the pair when one of them approves", async () => {
    repo.getAssignmentRef.mockResolvedValue({ id: 1, user_id: 88, status: "PENDING", request_stage_id: 101, request_id: 90 });
    repo.getRequestForUpdate.mockResolvedValue(request());
    repo.getAssignmentForUpdate.mockResolvedValue({ id: 1, user_id: 88, via_delegation_id: 4, status: "PENDING", request_stage_id: 101 });
    repo.getStageForUpdate.mockResolvedValue(stageRow(1, { status: "ACTIVE", needed_count: 2 }));
    repo.countDecided.mockResolvedValue(1);
    await approvalService.decide(makeActor({ id: 88 }), 1, { outcome: "APPROVED" });
    expect(repo.cancelCounterpart).toHaveBeenCalledWith(101, expect.objectContaining({ user_id: 88, via_delegation_id: 4 }), TX);
  });
});

describe("approvalService.cancel and get", () => {
  it("lets the requester withdraw an open request and cancels what is pending", async () => {
    repo.getRequestForUpdate.mockResolvedValue(request());
    repo.listStages.mockResolvedValue([stageRow(1, { status: "ACTIVE" })]);
    await approvalService.cancel(hr, 90);
    expect(repo.setRequestState).toHaveBeenCalledWith(90, { status: "CANCELLED", currentStageNo: 1 }, TX);
  });

  it("tells the kind's close handler that the request was withdrawn (CANCELLED), in the same transaction", async () => {
    repo.getRequestForUpdate.mockResolvedValue(request({ document_type: "LEAVE" }));
    repo.listStages.mockResolvedValue([stageRow(1, { status: "ACTIVE" })]);
    await approvalService.cancel(hr, 90);
    expect(closeHandlers.LEAVE).toHaveBeenCalledWith(TX, hr, expect.objectContaining({ id: 90 }), "CANCELLED");
  });

  it("refuses to withdraw somebody else's request without the workflow Edit right", async () => {
    repo.getRequestForUpdate.mockResolvedValue(request({ requested_by: 99 }));
    await expect(approvalService.cancel(hr, 90)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("hides a request from someone who is neither the requester nor named on it", async () => {
    repo.userIsAssigned.mockResolvedValue(false);
    await expect(approvalService.get(makeActor({ id: 77 }), 90)).rejects.toMatchObject({ code: "APPROVAL_REQUEST_NOT_FOUND" });
  });
});
