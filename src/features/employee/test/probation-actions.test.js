import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, makeActor } from "../../../../test-support/actors.js";

// The Server Actions of the probation: a thin shell over the services (mocked here) inside the real runAction. What they own is the one rule that
// while "Approval required" is on for Probation confirmation, HR cannot review / extend / confirm by hand and can only send for approval.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/authorization", () => ({ requireUserOrThrow: vi.fn() }));
vi.mock("@/lib/security/same-origin-guard", () => ({ assertSameOrigin: vi.fn(async () => {}) }));
vi.mock("@/features/employee/services/probationService", () => ({
  probationService: { recordReview: vi.fn(), extend: vi.fn(), confirm: vi.fn(), snapshotForRequest: vi.fn(), extendByApprover: vi.fn() },
}));
vi.mock("@/features/approval/services/approvalService", () => ({ approvalService: { isRequired: vi.fn(), submit: vi.fn(), decide: vi.fn() } }));

const { revalidatePath } = await import("next/cache");
const { requireUserOrThrow } = await import("@/lib/auth/authorization");
const { errors } = await import("@/lib/errors");
const { isActionError } = await import("@/lib/action-result");
const { probationService } = await import("@/features/employee/services/probationService");
const { approvalService } = await import("@/features/approval/services/approvalService");
const actions = await import("@/features/employee/actions/probation-actions");

const actor = makeActor({ id: 7, permissions: ["HR.PROBATION.EDIT"] });
const message = (result) => result.__actionError;
const REFUSED = /Approval is required/;

beforeEach(() => {
  vi.clearAllMocks();
  requireUserOrThrow.mockResolvedValue(actor);
  approvalService.isRequired.mockResolvedValue(true);
});

describe("while approval is required, HR cannot change the probation by hand", () => {
  const BY_HAND = [
    { name: "recordProbationReviewAction", call: () => actions.recordProbationReviewAction(40, { kind: "MID", doneOn: "2026-08-25" }), service: () => probationService.recordReview },
    { name: "extendProbationAction", call: () => actions.extendProbationAction(40, { days: 30, reasonCode: "OTHER", note: null }), service: () => probationService.extend },
    { name: "confirmProbationAction", call: () => actions.confirmProbationAction(40, { confirmedOn: "2026-11-24" }), service: () => probationService.confirm },
  ];

  for (const a of BY_HAND) {
    it(`${a.name} is refused with a message and never reaches the service`, async () => {
      const result = await a.call();
      expect(isActionError(result)).toBe(true);
      expect(message(result)).toMatch(REFUSED);
      expect(message(result)).toMatch(/Send for approval - probation/);
      expect(a.service()).not.toHaveBeenCalled();
      expect(approvalService.isRequired).toHaveBeenCalledWith("PROBATION_CONFIRMATION");
    });

    it(`${a.name} works when approval is not required`, async () => {
      approvalService.isRequired.mockResolvedValue(false);
      const result = await a.call();
      expect(result).toEqual({ ok: true });
      expect(a.service()).toHaveBeenCalledWith(actor, 40, expect.any(Object));
      expect(revalidatePath).toHaveBeenCalledWith("/hr/employees/40/edit");
    });
  }

  it("a made-up confirmation date is still refused when approval is not required", async () => {
    approvalService.isRequired.mockResolvedValue(false);
    const result = await actions.confirmProbationAction(40, { confirmedOn: "2026-02-31" });
    expect(isActionError(result)).toBe(true);
    expect(probationService.confirm).not.toHaveBeenCalled();
  });
});

describe("sendProbationForApprovalAction", () => {
  it("sends the request with the dates of the probation and no date chosen by the sender", async () => {
    const snapshot = { startedOn: "2026-08-24", endsOn: "2026-11-24", extensionDays: 0 };
    probationService.snapshotForRequest.mockResolvedValue(snapshot);
    approvalService.submit.mockResolvedValue({ requestId: 90, requestNo: 12 });
    const result = await actions.sendProbationForApprovalAction(40);
    expect(result).toEqual({ ok: true, requestNo: 12 });
    expect(approvalService.submit).toHaveBeenCalledWith(actor, { documentType: "PROBATION_CONFIRMATION", subjectId: 40, payload: snapshot });
    expect(revalidatePath).toHaveBeenCalledWith("/approvals");
  });

  it("passes on the 'No workflow created' refusal and sends nothing", async () => {
    probationService.snapshotForRequest.mockResolvedValue({ startedOn: "2026-08-24", endsOn: "2026-11-24", extensionDays: 0 });
    approvalService.submit.mockRejectedValue(errors.validation("No workflow created for Probation confirmation."));
    const result = await actions.sendProbationForApprovalAction(40);
    expect(message(result)).toMatch(/No workflow created for Probation confirmation/);
  });

  it("tells HR to confirm directly when approval has been switched off meanwhile", async () => {
    probationService.snapshotForRequest.mockResolvedValue({ startedOn: "2026-08-24", endsOn: "2026-11-24", extensionDays: 0 });
    approvalService.submit.mockResolvedValue({ direct: true });
    expect(message(await actions.sendProbationForApprovalAction(40))).toMatch(/Confirm the employee directly/);
  });

  it("does not submit when there is no open probation to send", async () => {
    probationService.snapshotForRequest.mockRejectedValue(errors.validation("This term has no probation."));
    expect(message(await actions.sendProbationForApprovalAction(40))).toMatch(/no probation/);
    expect(approvalService.submit).not.toHaveBeenCalled();
  });
});

describe("extendProbationOnRequestAction (the approver extends instead of confirming)", () => {
  const extension = { days: 30, reasonCode: "TRAINING_PENDING", note: "private" };

  it("returns the request with the reason as its comment, and extends the probation inside the same decision", async () => {
    approvalService.decide.mockImplementation(async (_actor, _assignmentId, _input, after) => {
      await after(TX, { document_type: "PROBATION_CONFIRMATION", subject_id: 40 });
      return { requestId: 90, status: "RETURNED", executionId: null };
    });
    const result = await actions.extendProbationOnRequestAction(5, extension);
    expect(result).toMatchObject({ status: "RETURNED" });
    const [calledActor, assignmentId, input] = approvalService.decide.mock.calls[0];
    expect(calledActor).toBe(actor);
    expect(assignmentId).toBe(5);
    expect(input.outcome).toBe("RETURNED");
    expect(input.comment).toMatch(/extended by 30 days/);
    expect(input.comment).toMatch(/Training or induction not yet complete/);
    expect(input.comment).not.toContain("private"); // the note stays with the probation
    expect(probationService.extendByApprover).toHaveBeenCalledWith(TX, actor, { employeeId: 40, ...extension });
    expect(revalidatePath).toHaveBeenCalledWith("/approvals/90");
  });

  it("refuses a request that is not a probation confirmation, and extends nothing", async () => {
    approvalService.decide.mockImplementation(async (_a, _b, _c, after) => {
      await after(TX, { document_type: "CONTRACT_RENEWAL", subject_id: 40 });
    });
    expect(message(await actions.extendProbationOnRequestAction(5, extension))).toMatch(/not a probation confirmation/);
    expect(probationService.extendByApprover).not.toHaveBeenCalled();
  });

  it("validates the days and the reason before anything is decided", async () => {
    expect(isActionError(await actions.extendProbationOnRequestAction(5, { days: 0, reasonCode: "OTHER", note: null }))).toBe(true);
    expect(isActionError(await actions.extendProbationOnRequestAction(5, { days: 10, reasonCode: "NOPE", note: null }))).toBe(true);
    expect(approvalService.decide).not.toHaveBeenCalled();
  });

  it("passes on a refusal of the extension (over the policy limit)", async () => {
    approvalService.decide.mockImplementation(async (_a, _b, _c, after) => {
      await after(TX, { document_type: "PROBATION_CONFIRMATION", subject_id: 40 });
    });
    probationService.extendByApprover.mockRejectedValue(errors.validation("Probation can be extended by at most 60 days in all (30 already used)."));
    expect(message(await actions.extendProbationOnRequestAction(5, { days: 31, reasonCode: "OTHER", note: null }))).toMatch(/at most 60 days/);
  });
});
