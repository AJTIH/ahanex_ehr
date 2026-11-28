import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { errors } from "@/lib/errors";

// The payroll month lock (Task 5) is tested in src/features/payroll/test/payroll-guard-wiring.test.js; here every month is open.
vi.mock("@/features/payroll/services/payrollLockGuard", () => ({
  assertRangeOpen: vi.fn(async () => {}),
  assertCampusRangeOpen: vi.fn(async () => {}),
  assertRangeOpenForEmployee: vi.fn(async () => {}),
  assertRangeOpenForEmployment: vi.fn(async () => {}),
  isMonthLockedError: (error) => Boolean(error?.payrollLocked),
  throughToday: (date) => date,
}));
vi.mock("@/lib/auth/authorization", () => ({ requireScope: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextNumber: vi.fn(async () => 7) } }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ findLatestEmployment: vi.fn() }));
vi.mock("@/features/approval/services/approvalService", () => ({ approvalService: { start: vi.fn(), cancel: vi.fn() } }));
vi.mock("@/features/approval/services/workflowService", () => ({ workflowService: { findFor: vi.fn(), loadVersionById: vi.fn() } }));
vi.mock("@/features/notification/services/notificationService", () => ({ notificationService: { existsSince: vi.fn(), notifyMany: vi.fn() } }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/leave-balance/repositories/leaveCreditRepository", () => ({ lockEmployment: vi.fn() }));
vi.mock("@/features/leave-balance/services/leaveLedgerService", () => ({ leaveLedgerService: { postDebits: vi.fn(), reverseDebits: vi.fn() } }));
vi.mock("@/features/leave-application/lib/build-leave-context", () => ({ buildLeaveContext: vi.fn(), campusToday: vi.fn(() => "2027-03-10") }));
vi.mock("@/features/leave-application/repositories/leaveApplicationRepository", () => ({
  insertApplication: vi.fn(), insertDays: vi.fn(), setApprovalRequest: vi.fn(), getApplication: vi.fn(), getApplicationForUpdate: vi.fn(), setStatus: vi.fn(),
  deactivateDays: vi.fn(), sumDaysByTypeOfApplication: vi.fn(), getEmploymentContext: vi.fn(), getWaitingStep: vi.fn(),
}));

const { requireScope } = await import("@/lib/auth/authorization");
const { auditService } = await import("@/services/auditService");
const employmentRepository = await import("@/features/employee/repositories/employmentRepository");
const { approvalService } = await import("@/features/approval/services/approvalService");
const { notificationService } = await import("@/features/notification/services/notificationService");
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");
const { workflowService } = await import("@/features/approval/services/workflowService");
const { leaveLedgerService } = await import("@/features/leave-balance/services/leaveLedgerService");
const { buildLeaveContext, campusToday } = await import("@/features/leave-application/lib/build-leave-context");
const repo = await import("@/features/leave-application/repositories/leaveApplicationRepository");
const { leaveApplicationService, applicationLabel } = await import("@/features/leave-application/services/leaveApplicationService");

const employee = { ...makeActor({ id: 10 }), personId: 100 };
const stranger = { ...makeActor({ id: 11 }), personId: 101 };
const hr = { ...makeActor({ id: 12 }), personId: 102 };
const CL = 1;
const ctx = { employmentId: 55, personId: 100, campusId: 1, startedOn: "2025-01-01", endedOn: null, employeeId: 60, empNo: 4516, fullName: "Anil K", categoryId: 7, organizationId: 2, departmentId: 10, userId: 10 };
const input = (patch = {}) => ({ leaveTypeId: CL, from: "2027-03-15", to: "2027-03-15", session: "FULL", reason: "Family event", ...patch });

// What buildLeaveContext returns, with a one-day request on a working Monday and 10.0 days of casual leave.
const built = ({ type = {}, from = "2027-03-15", to = from, existing = {}, ctxPatch = {}, inService = true } = {}) => ({
  ctx: { ...ctx, ...ctxPatch },
  typeRow: { counts_for_weekly_off: 1 },
  names: new Map([[CL, { code: "CL", name: "Casual" }]]),
  inService,
  today: "2027-03-10",
  planInput: {
    today: "2027-03-10",
    nowIso: "2027-03-10T06:00:00.000Z",
    from,
    to,
    session: "FULL",
    type: { id: CL, code: "CL", isActive: true, halfDayAllowed: true, genderRestriction: "ANY", doctorsOnly: false, exemptFromDayLimits: false, requiresDirector: false, ...type },
    rule: { creditMode: "MONTHLY", daysPerYear: 12, minServiceMonths: 0 },
    person: { gender: "FEMALE", isDoctor: false, serviceMonths: 24 },
    holidays: new Map(),
    roster: new Map([[from, "WORK"]]),
    existing: { liveDates: new Set(), adjoining: [], windowRows: [], pendingByType: new Map(), balanceByType: new Map([[CL, 100]]), hasLedgerByType: new Set(), lastSickDate: null, ...existing },
    codes: { casual: CL, annual: 2, lwp: 3, sick: 4 },
    settings: { maxConsecutive: 5, maxConsecutiveEnabled: true, directorAbove: 4, directorEnabled: true, windowDays: 30, windowMax: 4, windowEnabled: true, lockDay: 1, lockTime: "18:00" },
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  campusToday.mockReturnValue("2027-03-10");
  requireScope.mockImplementation(async () => {
    throw errors.forbidden();
  });
  buildLeaveContext.mockImplementation(async () => built());
  employmentRepository.findLatestEmployment.mockResolvedValue({ id: 55 });
  workflowService.findFor.mockResolvedValue({ workflowId: 3, versionId: 11, name: "Leave" });
  workflowService.loadVersionById.mockResolvedValue({ stages: [{ stageNo: 1, name: "Head of department", skipIfNoApprover: true }, { stageNo: 2, name: "HR", skipIfNoApprover: false }] });
  approvalService.start.mockResolvedValue({ requestId: 90, requestNo: 12 });
  repo.insertApplication.mockResolvedValue(500);
});

describe("leaveApplicationService.submit", () => {
  it("sends one application: locks the employment, writes it with its days, starts the LEAVE approval in the same transaction and audits without the reason", async () => {
    await expect(leaveApplicationService.submit(employee, input())).resolves.toEqual({ applicationId: 500, applicationNo: "LV-2027-000007" });
    expect(repo.insertApplication).toHaveBeenCalledWith(expect.objectContaining({ campusId: 1, applicationNo: 7, applicationYear: 2027, employmentId: 55, employeeId: 60, organizationId: 2, departmentId: 10, leaveTypeId: CL, fromDate: "2027-03-15", toDate: "2027-03-15", leaveTenths: 10, needsDirector: false, flags: [], appliedBy: 10 }), TX);
    expect(repo.insertDays).toHaveBeenCalledWith(500, 55, [expect.objectContaining({ date: "2027-03-15", dayKind: "LEAVE", leaveTypeId: CL, tenths: 10 })], TX);
    expect(approvalService.start).toHaveBeenCalledTimes(1);
    expect(approvalService.start).toHaveBeenCalledWith(TX, employee, { documentType: "LEAVE", subjectId: 500, payload: { applicationNo: "LV-2027-000007", leaveType: "CL", from: "2027-03-15", to: "2027-03-15", leaveDays: "1.0", flags: "" } });
    expect(repo.setApprovalRequest).toHaveBeenCalledWith(500, 90, TX);
    const event = auditService.record.mock.calls.find(([entry]) => entry.eventType === "LEAVE_APPLIED")[0];
    expect(JSON.stringify(event)).not.toContain("Family event");
    expect(JSON.stringify(event)).not.toMatch(/gender|FEMALE|esi/i);
  });

  it("is refused for someone else's employment without the on-behalf right, and writes nothing", async () => {
    await expect(leaveApplicationService.submit(stranger, input({ employmentId: 55 }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.insertApplication).not.toHaveBeenCalled();
    expect(approvalService.start).not.toHaveBeenCalled();
  });

  it("lets HR with Apply in the employee's scope send it on behalf, and says so in the audit row", async () => {
    requireScope.mockResolvedValue({ all: false, organizationIds: [2], departmentIds: [], self: false });
    await leaveApplicationService.submit(hr, input({ employmentId: 55 }));
    const event = auditService.record.mock.calls.find(([entry]) => entry.eventType === "LEAVE_APPLIED")[0];
    expect(event.newValues.onBehalf).toBe(true);
    requireScope.mockResolvedValue({ all: false, organizationIds: [9], departmentIds: [], self: false }); // another organization
    await expect(leaveApplicationService.submit(hr, input({ employmentId: 55 }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("surfaces the first rule error and writes nothing", async () => {
    buildLeaveContext.mockImplementation(async () => built({ existing: { liveDates: new Set(["2027-03-15"]) } }));
    await expect(leaveApplicationService.submit(employee, input())).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "You already have leave applied for on 2027-03-15." });
    expect(repo.insertApplication).not.toHaveBeenCalled();
    expect(approvalService.start).not.toHaveBeenCalled();
  });

  it("refuses an employee who is not in service on every day", async () => {
    buildLeaveContext.mockImplementation(async () => built({ inService: false }));
    await expect(leaveApplicationService.submit(employee, input())).rejects.toThrow(/not in service/);
  });

  it("chooses the Director kind when a rule needs the Director", async () => {
    buildLeaveContext.mockImplementation(async () => built({ type: { requiresDirector: true } }));
    await leaveApplicationService.submit(employee, input());
    expect(approvalService.start).toHaveBeenCalledWith(TX, employee, expect.objectContaining({ documentType: "LEAVE_DIRECTOR" }));
    expect(repo.insertApplication).toHaveBeenCalledWith(expect.objectContaining({ needsDirector: true, flags: ["DIRECTOR_TYPE"] }), TX);
  });

  it("needs a sanction note for a leave that starts before today, and accepts it", async () => {
    buildLeaveContext.mockImplementation(async () => built({ from: "2027-03-08" }));
    const past = input({ from: "2027-03-08", to: "2027-03-08" });
    await expect(leaveApplicationService.submit(employee, past)).rejects.toThrow(/Say who sanctioned this leave/);
    await leaveApplicationService.submit(employee, { ...past, sanctionNote: "Sr. Mary by phone on the 8th" });
    expect(repo.insertApplication).toHaveBeenCalledWith(expect.objectContaining({ sanctionNote: "Sr. Mary by phone on the 8th", flags: ["PROVISIONAL"] }), TX);
  });

  it("refuses a login that is not linked to an employee", async () => {
    await expect(leaveApplicationService.submit({ ...employee, personId: null }, input())).rejects.toThrow(/not linked to an employee/);
  });
});

describe("leaveApplicationService.preview", () => {
  it("never writes, and says the kind, the approval steps, the balance after and the days", async () => {
    const result = await leaveApplicationService.preview(employee, input());
    expect(repo.insertApplication).not.toHaveBeenCalled();
    expect(approvalService.start).not.toHaveBeenCalled();
    expect(result).toMatchObject({ kind: "LEAVE", needsDirector: false, leaveDays: "1.0", errors: [], balanceAfter: [{ code: "CL", before: "10.0", after: "9.0" }] });
    expect(result.steps.map((s) => s.name)).toEqual(["Head of department", "HR"]);
    expect(result.days).toEqual([expect.objectContaining({ date: "2027-03-15", kind: "LEAVE", days: "1.0", leaveTypeCode: "CL" })]);
  });

  it("reports that no workflow has been created, so Send stays disabled", async () => {
    workflowService.findFor.mockResolvedValue(null);
    const result = await leaveApplicationService.preview(employee, input());
    expect(result.steps).toEqual([]);
    expect(result.errors).toContain("No approval workflow has been created for leave yet. Ask HR.");
  });

  it("is refused for someone else's employment", async () => {
    await expect(leaveApplicationService.preview(stranger, input({ employmentId: 55 }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("the approval result", () => {
  const pending = (patch = {}) => ({ id: 500, campusId: 1, applicationNo: 7, applicationYear: 2027, employmentId: 55, status: "PENDING", requestStatus: "PENDING", leaveDays: 20, fromDate: "2027-03-15", submittedAt: "2027-03-10T06:00:00.000Z", approvalRequestId: 90, appliedBy: 10, ...patch });
  const request = { id: 90, subject_id: 500, document_type: "LEAVE" };

  it("debits the ledger for the leave days by type and marks the application APPROVED; a second run debits nothing", async () => {
    repo.getApplicationForUpdate.mockResolvedValue(pending());
    repo.sumDaysByTypeOfApplication.mockResolvedValue([{ leaveTypeId: CL, tenths: 20, firstDate: "2027-03-15" }]);
    await leaveApplicationService.applyApproved(TX, hr, request);
    expect(leaveLedgerService.postDebits).toHaveBeenCalledWith(TX, hr, { employmentId: 55, applicationId: 500, applicationLabel: "LV-2027-000007", entries: [{ leaveTypeId: CL, tenths: 20, effectiveOn: "2027-03-15" }] });
    expect(repo.setStatus).toHaveBeenCalledWith(500, "APPROVED", { decided: true }, TX);
    leaveLedgerService.postDebits.mockClear();
    repo.getApplicationForUpdate.mockResolvedValue(pending({ status: "APPROVED" }));
    await leaveApplicationService.applyApproved(TX, hr, request);
    expect(leaveLedgerService.postDebits).not.toHaveBeenCalled();
  });

  it("fails, leaving the application pending, when the ledger refuses the debit; refuses an application that is not waiting", async () => {
    repo.getApplicationForUpdate.mockResolvedValue(pending());
    repo.sumDaysByTypeOfApplication.mockResolvedValue([{ leaveTypeId: CL, tenths: 20, firstDate: "2027-03-15" }]);
    leaveLedgerService.postDebits.mockRejectedValue(errors.conflict("The balance no longer covers this leave."));
    await expect(leaveApplicationService.applyApproved(TX, hr, request)).rejects.toThrow("The balance no longer covers this leave.");
    expect(repo.setStatus).not.toHaveBeenCalled();
    repo.getApplicationForUpdate.mockResolvedValue(pending({ status: "REJECTED" }));
    await expect(leaveApplicationService.applyApproved(TX, hr, request)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("follows a request that ended without approval: rejected, returned, withdrawn; the days are freed; a second call does nothing", async () => {
    for (const [outcome, status] of [["REJECTED", "REJECTED"], ["RETURNED", "RETURNED"], ["CANCELLED", "WITHDRAWN"]]) {
      repo.deactivateDays.mockClear();
      repo.setStatus.mockClear();
      repo.getApplicationForUpdate.mockResolvedValue(pending());
      await leaveApplicationService.onRequestClosed(TX, hr, request, outcome);
      expect(repo.deactivateDays).toHaveBeenCalledWith(500, TX);
      expect(repo.setStatus).toHaveBeenCalledWith(500, status, { decided: status !== "WITHDRAWN" }, TX);
    }
    repo.setStatus.mockClear();
    repo.getApplicationForUpdate.mockResolvedValue(pending({ status: "APPROVED" }));
    await leaveApplicationService.onRequestClosed(TX, hr, request, "REJECTED");
    expect(repo.setStatus).not.toHaveBeenCalled();
  });
});

describe("withdraw and cancel", () => {
  const app = (patch = {}) => ({ id: 500, campusId: 1, applicationNo: 7, applicationYear: 2027, employmentId: 55, status: "PENDING", requestStatus: "PENDING", leaveDays: 20, fromDate: "2027-03-15", submittedAt: "2027-03-10T06:00:00.000Z", approvalRequestId: 90, appliedBy: 10, ...patch });
  beforeEach(() => repo.getEmploymentContext.mockResolvedValue(ctx));

  it("lets the person who sent a waiting application withdraw it through the engine, and hides it from anyone else", async () => {
    repo.getApplication.mockResolvedValue(app());
    await leaveApplicationService.withdraw(employee, 500);
    expect(approvalService.cancel).toHaveBeenCalledWith(employee, 90);
    await expect(leaveApplicationService.withdraw(stranger, 500)).rejects.toMatchObject({ code: "NOT_FOUND" });
    repo.getApplication.mockResolvedValue(app({ status: "APPROVED" }));
    await expect(leaveApplicationService.withdraw(employee, 500)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("an application HR sent on someone's behalf is withdrawn by that HR user, not by the employee", async () => {
    repo.getApplication.mockResolvedValue(app({ appliedBy: 12 }));
    await expect(leaveApplicationService.withdraw(employee, 500)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await leaveApplicationService.withdraw(hr, 500);
    expect(approvalService.cancel).toHaveBeenCalledWith(hr, 90);
  });

  it("refuses to withdraw once the request was approved but the debit has not been taken (the application still reads pending)", async () => {
    repo.getApplication.mockResolvedValue(app({ requestStatus: "APPROVED" }));
    await expect(leaveApplicationService.withdraw(employee, 500)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(approvalService.cancel).not.toHaveBeenCalled();
  });

  it("lets HR close an application whose request was approved but whose debit failed, with a reason (nothing to reverse)", async () => {
    campusToday.mockReturnValue("2027-03-16");
    repo.getApplicationForUpdate.mockResolvedValue(app({ requestStatus: "APPROVED" }));
    requireScope.mockResolvedValue({ all: true, organizationIds: [], departmentIds: [], self: false });
    leaveLedgerService.reverseDebits.mockResolvedValue(0);
    await expect(leaveApplicationService.cancel(hr, 500, { reason: "Balance never recovered" })).resolves.toEqual({ ok: true, reversed: 0 });
    expect(repo.deactivateDays).toHaveBeenCalledWith(500, TX);
    expect(repo.setStatus).toHaveBeenCalledWith(500, "CANCELLED", expect.objectContaining({ cancelReason: "Balance never recovered" }), TX);
  });

  it("lets the employee cancel an approved leave before its first day, with no reason, reversing the debit", async () => {
    repo.getApplicationForUpdate.mockResolvedValue(app({ status: "APPROVED" }));
    leaveLedgerService.reverseDebits.mockResolvedValue(1);
    await expect(leaveApplicationService.cancel(employee, 500, {})).resolves.toEqual({ ok: true, reversed: 1 });
    expect(leaveLedgerService.reverseDebits).toHaveBeenCalledWith(TX, employee, { employmentId: 55, applicationId: 500 });
    expect(repo.deactivateDays).toHaveBeenCalledWith(500, TX);
    expect(repo.setStatus).toHaveBeenCalledWith(500, "CANCELLED", { cancelledAt: true, cancelledBy: 10, cancelReason: null }, TX);
  });

  it("refuses the employee once the leave has started; HR with the campus-wide cancel right may, but must give a reason", async () => {
    campusToday.mockReturnValue("2027-03-16"); // the leave started on the 15th
    repo.getApplicationForUpdate.mockResolvedValue(app({ status: "APPROVED" }));
    await expect(leaveApplicationService.cancel(employee, 500, { reason: "I changed my mind" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    requireScope.mockResolvedValue({ all: true, organizationIds: [], departmentIds: [], self: false });
    await expect(leaveApplicationService.cancel(hr, 500, {})).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(leaveLedgerService.reverseDebits).not.toHaveBeenCalled();
    leaveLedgerService.reverseDebits.mockResolvedValue(1);
    await expect(leaveApplicationService.cancel(hr, 500, { reason: "Called back on duty" })).resolves.toMatchObject({ ok: true });
    expect(repo.setStatus).toHaveBeenCalledWith(500, "CANCELLED", { cancelledAt: true, cancelledBy: 12, cancelReason: "Called back on duty" }, TX);
  });

  it("only an approved leave can be cancelled; a scoped holder of the cancel right is refused", async () => {
    repo.getApplicationForUpdate.mockResolvedValue(app({ status: "PENDING" }));
    await expect(leaveApplicationService.cancel(employee, 500, {})).rejects.toMatchObject({ code: "CONFLICT" });
    campusToday.mockReturnValue("2027-03-16");
    repo.getApplicationForUpdate.mockResolvedValue(app({ status: "APPROVED" }));
    requireScope.mockResolvedValue({ all: false, organizationIds: [2], departmentIds: [], self: false });
    await expect(leaveApplicationService.cancel(hr, 500, { reason: "Called back" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("applicationLabel", () => {
  it("shows LV, the year the number was issued in (stored with it) and six digits", () => {
    expect(applicationLabel(7, 2027)).toBe("LV-2027-000007");
    expect(applicationLabel(123456, 2028)).toBe("LV-2028-123456");
  });
});

describe("remind", () => {
  const app = (patch = {}) => ({ id: 500, campusId: 1, applicationNo: 7, applicationYear: 2027, employmentId: 55, organizationId: 2, departmentId: 10, status: "PENDING", requestStatus: "PENDING", fromDate: "2027-03-15", toDate: "2027-03-16", approvalRequestId: 90, appliedBy: 10, reason: "Chest pain", ...patch });
  const step = (patch = {}) => ({ requestId: 90, stageNo: 1, stageName: "Head of department", status: "ACTIVE", openedOn: "2027-03-05", dueOn: "2027-03-08", approverUserIds: [21, 22], ...patch });
  const orgTwo = { all: false, organizationIds: [2], departmentIds: [], self: false };

  beforeEach(() => {
    repo.getApplicationForUpdate.mockResolvedValue(app());
    repo.getWaitingStep.mockResolvedValue(step());
    repo.getEmploymentContext.mockResolvedValue(ctx);
    hrPolicyService.getPolicy.mockResolvedValue({ hodApprovalDays: 3 });
    requireScope.mockResolvedValue(orgTwo);
    notificationService.existsSince.mockResolvedValue(false);
    notificationService.notifyMany.mockResolvedValue(2);
  });

  it("sends the bell note and the e-mail copy to the people the step waits for, with the number, Emp No and dates only, and audits it", async () => {
    await expect(leaveApplicationService.remind(hr, 500)).resolves.toEqual({ reminded: 2 });
    expect(requireScope).toHaveBeenCalledWith(hr, "HR.LEAVE.VIEW");
    const [conn, ids, note] = notificationService.notifyMany.mock.calls[0];
    expect(conn).toBe(TX);
    expect(ids).toEqual([21, 22]);
    expect(note).toMatchObject({ campusId: 1, kind: "LEAVE_REMINDER", href: "/approvals/90", email: true, source: { module: "leave_application", id: 500 } });
    expect(note.title).toContain("LV-2027-000007");
    expect(note.body).toContain("Emp No 4516");
    expect(note.body).toContain("15-03-2027 to 16-03-2027");
    expect(note.body).toContain("since 05-03-2027");
    expect(`${note.title} ${note.body}`).not.toMatch(/chest|pain|casual|\bCL\b/i); // no reason, no leave type
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "LEAVE_REMINDED", entityId: 500, entityType: "leave_applications" }), TX);
  });

  it("looks for an earlier reminder since the start of today in India time, and refuses a second one that day", async () => {
    await leaveApplicationService.remind(hr, 500);
    const { since, kind, source } = notificationService.existsSince.mock.calls[0][1];
    expect(since.toISOString()).toBe("2027-03-09T18:30:00.000Z"); // 10 March 00:00 in India
    expect(kind).toBe("LEAVE_REMINDER");
    expect(source).toEqual({ module: "leave_application", id: 500 });
    vi.clearAllMocks();
    notificationService.existsSince.mockResolvedValue(true);
    await expect(leaveApplicationService.remind(hr, 500)).rejects.toMatchObject({ code: "CONFLICT", message: "Already reminded today." });
    expect(notificationService.notifyMany).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("is 'not found' for someone without the view right or whose scope does not cover the application, and for another campus", async () => {
    requireScope.mockRejectedValue(errors.forbidden());
    await expect(leaveApplicationService.remind(stranger, 500)).rejects.toMatchObject({ code: "NOT_FOUND" });
    requireScope.mockResolvedValue({ all: false, organizationIds: [9], departmentIds: [], self: false });
    await expect(leaveApplicationService.remind(hr, 500)).rejects.toMatchObject({ code: "NOT_FOUND" });
    requireScope.mockResolvedValue(orgTwo);
    repo.getApplicationForUpdate.mockResolvedValue(app({ campusId: 2 }));
    await expect(leaveApplicationService.remind(hr, 500)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(notificationService.notifyMany).not.toHaveBeenCalled();
  });

  it("refuses an application that is not waiting at a step", async () => {
    repo.getApplicationForUpdate.mockResolvedValue(app({ status: "APPROVED" }));
    await expect(leaveApplicationService.remind(hr, 500)).rejects.toMatchObject({ code: "CONFLICT", message: "Nothing is waiting on this application." });
    expect(repo.getWaitingStep).not.toHaveBeenCalled();
    repo.getApplicationForUpdate.mockResolvedValue(app());
    repo.getWaitingStep.mockResolvedValue(null);
    await expect(leaveApplicationService.remind(hr, 500)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("asks for the step with the policy's approval days, and refuses a reminder until the day AFTER the due day (the same rule as Overdue)", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ hodApprovalDays: 5 });
    await leaveApplicationService.remind(hr, 500);
    expect(repo.getWaitingStep).toHaveBeenCalledWith(500, 5, TX);
    vi.clearAllMocks();
    hrPolicyService.getPolicy.mockResolvedValue({ hodApprovalDays: 3 });
    repo.getApplicationForUpdate.mockResolvedValue(app());
    requireScope.mockResolvedValue(orgTwo);
    repo.getEmploymentContext.mockResolvedValue(ctx);
    notificationService.existsSince.mockResolvedValue(false);
    notificationService.notifyMany.mockResolvedValue(2);
    repo.getWaitingStep.mockResolvedValue(step({ dueOn: "2027-03-10" })); // due today (10 March): not overdue yet
    await expect(leaveApplicationService.remind(hr, 500)).rejects.toThrow(/not overdue yet/);
    expect(notificationService.notifyMany).not.toHaveBeenCalled();
    repo.getWaitingStep.mockResolvedValue(step({ dueOn: "2027-03-09" })); // due yesterday: overdue
    await expect(leaveApplicationService.remind(hr, 500)).resolves.toEqual({ reminded: 2 });
    repo.getWaitingStep.mockResolvedValue(step({ dueOn: null }));
    await expect(leaveApplicationService.remind(hr, 500)).rejects.toThrow(/not overdue yet/);
  });

  it("refuses a step that nobody was found for (held), saying who to ask", async () => {
    repo.getWaitingStep.mockResolvedValue(step({ status: "HELD", approverUserIds: [] }));
    await expect(leaveApplicationService.remind(hr, 500)).rejects.toThrow(/Nobody is assigned to this step/);
    expect(notificationService.notifyMany).not.toHaveBeenCalled();
  });
});
