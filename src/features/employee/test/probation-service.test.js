import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/employee/repositories/employeeRepository", () => ({ getEmployee: vi.fn() }));
vi.mock("@/features/employee/repositories/probationRepository", () => ({ getProbation: vi.fn(), setReview: vi.fn(), addExtension: vi.fn(), setConfirmed: vi.fn(), setAutoConfirmed: vi.fn() }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ getTermForUpdate: vi.fn() }));

const employees = await import("@/features/employee/repositories/employeeRepository");
const repo = await import("@/features/employee/repositories/probationRepository");
const employments = await import("@/features/employee/repositories/employmentRepository");
const { auditService } = await import("@/services/auditService");
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");
const { probationService } = await import("@/features/employee/services/probationService");

const ORG = 3;
const DEPT = 30;
const POLICY = { reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60 };
const employee = (patch = {}) => ({ id: 40, campus_id: 1, organization_id: ORG, department_id: DEPT, employee_no: 310, status: "ACTIVE", ...patch });
const row = (patch = {}) => ({ employee_id: 40, started_on: "2026-06-01", base_days: 180, extension_days: 0, mid_review_done_on: null, final_review_done_on: null, confirmed_on: null, ...patch });
const editor = makeActor({ permissions: ["HR.PROBATION.VIEW", "HR.PROBATION.EDIT"] });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-10T06:00:00Z"));
  hrPolicyService.getPolicy.mockResolvedValue(POLICY);
  employees.getEmployee.mockResolvedValue(employee());
  repo.getProbation.mockResolvedValue(row());
});
afterEach(() => vi.useRealTimers());

const scoped = { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } };
authorizationCases({ name: "probationService.get", right: "HR.PROBATION.VIEW", call: (a) => probationService.get(a, 40), untouched: () => expect(repo.getProbation).not.toHaveBeenCalled(), scoped });
authorizationCases({ name: "probationService.recordReview", right: "HR.PROBATION.EDIT", call: (a) => probationService.recordReview(a, 40, { kind: "MID", doneOn: "2026-08-25" }), untouched: () => expect(repo.setReview).not.toHaveBeenCalled(), scoped });
authorizationCases({ name: "probationService.extend", right: "HR.PROBATION.EDIT", call: (a) => probationService.extend(a, 40, { days: 30, reasonCode: "TRAINING_PENDING" }), untouched: () => expect(repo.addExtension).not.toHaveBeenCalled(), scoped });
authorizationCases({ name: "probationService.snapshotForRequest", right: "HR.PROBATION.EDIT", call: (a) => probationService.snapshotForRequest(a, 40), untouched: () => expect(repo.getProbation).not.toHaveBeenCalled(), scoped });
authorizationCases({ name: "probationService.confirm", right: "HR.PROBATION.EDIT", call: (a) => probationService.confirm(a, 40, { confirmedOn: "2026-11-30" }), untouched: () => expect(repo.setConfirmed).not.toHaveBeenCalled(), scoped });

describe("probationService.get", () => {
  it("returns the dates the policy derives, and IN_PROGRESS before the end date", async () => {
    await expect(probationService.get(editor, 40)).resolves.toEqual({
      startedOn: "2026-06-01",
      baseDays: 180,
      extensionDays: 0,
      extensionReason: null,
      extensionNote: null,
      endsOn: "2026-11-27",
      midReview: { from: "2026-08-24", to: "2026-09-03", doneOn: null },
      finalReview: { from: "2026-10-23", to: "2026-11-02", doneOn: null },
      confirmedOn: null,
      autoConfirmed: false,
      status: "IN_PROGRESS",
    });
  });

  it("says when the worker confirmed the probation (auto_confirmed = 1)", async () => {
    repo.getProbation.mockResolvedValue(row({ confirmed_on: "2026-11-27", auto_confirmed: 1 }));
    expect(await probationService.get(editor, 40)).toMatchObject({ confirmedOn: "2026-11-27", autoConfirmed: true });
    repo.getProbation.mockResolvedValue(row({ confirmed_on: "2026-11-20", auto_confirmed: 0 }));
    expect((await probationService.get(editor, 40)).autoConfirmed).toBe(false);
  });

  it("moves the end date by the extension, and is OVERDUE after it when not confirmed", async () => {
    repo.getProbation.mockResolvedValue(row({ extension_days: 60 }));
    expect((await probationService.get(editor, 40)).endsOn).toBe("2027-01-26");
    vi.setSystemTime(new Date("2026-12-01T06:00:00Z"));
    repo.getProbation.mockResolvedValue(row());
    expect((await probationService.get(editor, 40)).status).toBe("OVERDUE");
  });

  it("is CONFIRMED once confirmed, whatever the date", async () => {
    vi.setSystemTime(new Date("2027-03-01T06:00:00Z"));
    repo.getProbation.mockResolvedValue(row({ confirmed_on: "2026-11-20" }));
    expect((await probationService.get(editor, 40)).status).toBe("CONFIRMED");
  });

  it("returns null when the term has no probation (a move from contract to permanent)", async () => {
    repo.getProbation.mockResolvedValue(null);
    await expect(probationService.get(editor, 40)).resolves.toBeNull();
  });

  it("treats a missing employee or one of another campus as not found", async () => {
    employees.getEmployee.mockResolvedValue(null);
    await expect(probationService.get(editor, 40)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND" });
    employees.getEmployee.mockResolvedValue(employee({ campus_id: 2 }));
    await expect(probationService.get(editor, 40)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND" });
  });
});

describe("probationService.extend", () => {
  const extend = (days, reasonCode = "TRAINING_PENDING", note = "Needs more time") => probationService.extend(editor, 40, { days, reasonCode, note });

  it("accepts 60 days, locks the row, keeps the note on the record and audits only the reason code", async () => {
    await extend(60);
    expect(repo.getProbation).toHaveBeenCalledWith(40, { forUpdate: true }, TX);
    expect(repo.addExtension).toHaveBeenCalledWith(40, 60, "TRAINING_PENDING", "Needs more time", 10, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ entityType: "employee_probations", oldValues: { extensionDays: 0 }, newValues: { extensionDays: 60, reasonCode: "TRAINING_PENDING" } }), TX);
    expect(JSON.stringify(auditService.record.mock.calls)).not.toContain("Needs more time"); // free text never reaches the audit trail
  });

  it("refuses 61 days, and a second extension that takes the total past 60", async () => {
    await expect(extend(61)).rejects.toMatchObject({ status: 400, message: expect.stringContaining("60") });
    repo.getProbation.mockResolvedValue(row({ extension_days: 30 }));
    await expect(extend(31)).rejects.toMatchObject({ status: 400 });
    await expect(extend(30)).resolves.toBeUndefined();
    expect(repo.addExtension).toHaveBeenCalledTimes(1);
  });

  it("refuses zero, negative and fractional days and a missing reason before touching anything", async () => {
    for (const bad of [{ days: 0, reasonCode: "OTHER" }, { days: -5, reasonCode: "OTHER" }, { days: 1.5, reasonCode: "OTHER" }, { days: 10, reasonCode: "  " }, { days: 10, reasonCode: "MADE_UP" }, { days: 10 }, { reasonCode: "OTHER" }, { days: 10, reasonCode: "OTHER", note: "x".repeat(201) }]) {
      await expect(probationService.extend(editor, 40, bad), JSON.stringify(bad)).rejects.toBeTruthy();
    }
    expect(repo.getProbation).not.toHaveBeenCalled();
  });

  it("follows the policy setting: a longer base with the same total leaves less room", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...POLICY, probationTotalMaxDays: 200 });
    repo.getProbation.mockResolvedValue(row({ base_days: 180 }));
    await expect(extend(21)).rejects.toMatchObject({ status: 400, message: expect.stringContaining("200") });
    await expect(extend(20)).resolves.toBeUndefined();
  });
});

describe("probationService.confirm and recordReview", () => {
  it("confirms on a day on or after the start, and audits it", async () => {
    await probationService.confirm(editor, 40, { confirmedOn: "2026-06-01" });
    expect(repo.setConfirmed).toHaveBeenCalledWith(40, "2026-06-01", 10, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Employee 310 confirmed" }), TX);
  });

  it("refuses a confirmation or a review before the probation started", async () => {
    await expect(probationService.confirm(editor, 40, { confirmedOn: "2026-05-31" })).rejects.toMatchObject({ status: 400 });
    await expect(probationService.recordReview(editor, 40, { kind: "MID", doneOn: "2026-05-31" })).rejects.toMatchObject({ status: 400 });
    expect(repo.setConfirmed).not.toHaveBeenCalled();
    expect(repo.setReview).not.toHaveBeenCalled();
  });

  it("records the mid and the final review in their own column", async () => {
    await probationService.recordReview(editor, 40, { kind: "MID", doneOn: "2026-08-25" });
    await probationService.recordReview(editor, 40, { kind: "FINAL", doneOn: "2026-10-25" });
    expect(repo.setReview).toHaveBeenNthCalledWith(1, 40, "MID", "2026-08-25", 10, TX);
    expect(repo.setReview).toHaveBeenNthCalledWith(2, 40, "FINAL", "2026-10-25", 10, TX);
    await expect(probationService.recordReview(editor, 40, { kind: "OTHER", doneOn: "2026-10-25" })).rejects.toBeTruthy();
  });

  it("changes nothing after confirmation, for a left or closed term, or when the term has no probation", async () => {
    repo.getProbation.mockResolvedValue(row({ confirmed_on: "2026-11-20" }));
    await expect(probationService.extend(editor, 40, { days: 10, reasonCode: "OTHER" })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("confirmed") });
    await expect(probationService.confirm(editor, 40, { confirmedOn: "2026-11-25" })).rejects.toMatchObject({ status: 400 });
    repo.getProbation.mockResolvedValue(row());
    employees.getEmployee.mockResolvedValue(employee({ status: "CLOSED" }));
    await expect(probationService.recordReview(editor, 40, { kind: "MID", doneOn: "2026-08-25" })).rejects.toMatchObject({ status: 400 });
    employees.getEmployee.mockResolvedValue(employee());
    repo.getProbation.mockResolvedValue(null);
    await expect(probationService.confirm(editor, 40, { confirmedOn: "2026-11-25" })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("no probation") });
    expect(repo.setConfirmed).not.toHaveBeenCalled();
  });
});

describe("probationService.autoConfirm (worker only, no permission check)", () => {
  const system = { id: null, activeCampusId: 1 };
  const ENDS_ON = "2026-11-27"; // started 2026-06-01, 180 days
  const run = (confirmedOn = ENDS_ON) => probationService.autoConfirm(TX, system, { employeeId: 40, confirmedOn });
  beforeEach(() => {
    employments.getTermForUpdate.mockResolvedValue({ id: 40, campus_id: 1, employee_no: 310, status: "ACTIVE" });
    repo.setAutoConfirmed.mockResolvedValue(true);
  });

  it("locks the term first and then the probation row, sets confirmed + auto_confirmed and writes ONE audit event with no actor", async () => {
    const order = [];
    employments.getTermForUpdate.mockImplementation(async () => (order.push("term"), { id: 40, campus_id: 1, employee_no: 310, status: "ACTIVE" }));
    repo.getProbation.mockImplementation(async () => (order.push("probation"), row()));
    await expect(run()).resolves.toBe(true);
    expect(order).toEqual(["term", "probation"]);
    expect(employments.getTermForUpdate).toHaveBeenCalledWith(40, TX);
    expect(repo.getProbation).toHaveBeenCalledWith(40, { forUpdate: true }, TX);
    expect(repo.setAutoConfirmed).toHaveBeenCalledWith(40, ENDS_ON, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ actorUserId: null, campusId: 1, eventType: "UPDATE", entityType: "employee_probations", entityId: 40, summary: "Employee 310 auto-confirmed after probation" }),
      TX,
    );
  });

  it("returns false and writes nothing when already confirmed, a final review exists, the term is gone / not ACTIVE / of another campus, or there is no probation", async () => {
    const attempts = [
      () => repo.getProbation.mockResolvedValue(row({ confirmed_on: "2026-11-20" })),
      () => repo.getProbation.mockResolvedValue(row({ final_review_done_on: "2026-10-25" })),
      () => employments.getTermForUpdate.mockResolvedValue(null),
      () => employments.getTermForUpdate.mockResolvedValue({ id: 40, campus_id: 1, employee_no: 310, status: "LEFT" }),
      () => employments.getTermForUpdate.mockResolvedValue({ id: 40, campus_id: 2, employee_no: 310, status: "ACTIVE" }),
      () => repo.getProbation.mockResolvedValue(null),
    ];
    for (const arrange of attempts) {
      employments.getTermForUpdate.mockResolvedValue({ id: 40, campus_id: 1, employee_no: 310, status: "ACTIVE" });
      repo.getProbation.mockResolvedValue(row());
      arrange();
      await expect(run()).resolves.toBe(false);
    }
    expect(repo.setAutoConfirmed).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("an extension recorded after the candidate list was read (day 6 of the grace period) pushes the end date out: nothing is confirmed", async () => {
    repo.getProbation.mockResolvedValue(row({ extension_days: 30 })); // end date now 2026-12-27, later than the date the worker holds
    await expect(run()).resolves.toBe(false);
    expect(repo.getProbation).toHaveBeenCalledTimes(1); // the term check passed and the row was read
    expect(repo.setAutoConfirmed).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("returns false and writes no audit event when the guarded UPDATE changed no row", async () => {
    repo.setAutoConfirmed.mockResolvedValue(false);
    await expect(run()).resolves.toBe(false);
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("probationService.snapshotForRequest", () => {
  it("returns the start date, the end date and the extension the request will carry", async () => {
    repo.getProbation.mockResolvedValue(row({ extension_days: 30 }));
    expect(await probationService.snapshotForRequest(editor, 40)).toEqual({ startedOn: "2026-06-01", endsOn: "2026-12-27", extensionDays: 30 });
  });

  it("refuses an employee with no open probation", async () => {
    repo.getProbation.mockResolvedValue(null);
    await expect(probationService.snapshotForRequest(editor, 40)).rejects.toThrow(/no probation/);
    repo.getProbation.mockResolvedValue(row({ confirmed_on: "2026-08-01" }));
    await expect(probationService.snapshotForRequest(editor, 40)).rejects.toThrow(/was confirmed on 2026-08-01/);
    repo.getProbation.mockResolvedValue(row());
    employees.getEmployee.mockResolvedValue(employee({ status: "CLOSED" }));
    await expect(probationService.snapshotForRequest(editor, 40)).rejects.toThrow(/current term/);
  });
});

describe("probationService.forApprover", () => {
  it("shows the probation of a probation-confirmation request without asking for the probation right", async () => {
    const view = await probationService.forApprover({ documentType: "PROBATION_CONFIRMATION", subjectId: 40 });
    expect(view).toMatchObject({ startedOn: "2026-06-01", endsOn: "2026-11-27", status: "IN_PROGRESS" });
  });

  it("returns nothing for another kind of request", async () => {
    expect(await probationService.forApprover({ documentType: "CONTRACT_RENEWAL", subjectId: 40 })).toBeNull();
    expect(repo.getProbation).not.toHaveBeenCalled();
  });
});

describe("probationService.extendByApprover", () => {
  const approver = makeActor({ id: 77, permissions: [] }); // no probation right at all: the assignment on the request is the authority
  beforeEach(() => employments.getTermForUpdate.mockResolvedValue({ id: 40, campus_id: 1, status: "ACTIVE", employee_no: 310 }));

  it("extends inside the caller's transaction and audits the reason code, not the note", async () => {
    await probationService.extendByApprover(TX, approver, { employeeId: 40, days: 30, reasonCode: "TRAINING_PENDING", note: "private note" });
    expect(repo.addExtension).toHaveBeenCalledWith(40, 30, "TRAINING_PENDING", "private note", 77, TX);
    const audited = JSON.stringify(auditService.record.mock.calls);
    expect(audited).toContain("TRAINING_PENDING");
    expect(audited).not.toContain("private note");
  });

  it("keeps the policy limits (60 days in all) and refuses a confirmed probation or a closed term", async () => {
    repo.getProbation.mockResolvedValue(row({ extension_days: 30 }));
    await expect(probationService.extendByApprover(TX, approver, { employeeId: 40, days: 31, reasonCode: "OTHER" })).rejects.toThrow(/at most 60 days/);
    repo.getProbation.mockResolvedValue(row({ confirmed_on: "2026-08-01" }));
    await expect(probationService.extendByApprover(TX, approver, { employeeId: 40, days: 10, reasonCode: "OTHER" })).rejects.toThrow(/confirmed on/);
    employments.getTermForUpdate.mockResolvedValue({ id: 40, campus_id: 1, status: "CLOSED" });
    await expect(probationService.extendByApprover(TX, approver, { employeeId: 40, days: 10, reasonCode: "OTHER" })).rejects.toThrow(/closed/);
    expect(repo.addExtension).not.toHaveBeenCalled();
  });

  it("does not reach a term of another campus", async () => {
    employments.getTermForUpdate.mockResolvedValue({ id: 40, campus_id: 2, status: "ACTIVE" });
    await expect(probationService.extendByApprover(TX, approver, { employeeId: 40, days: 10, reasonCode: "OTHER" })).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND" });
  });
});
