import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

// The Server Actions of Renewal / Confirmation: a thin shell over the services (mocked here) inside the real runAction. What they own is the rule that
// a renewal, a conversion or a closure follows the "Approval required" switch of Contract renewal, and that nothing skips the workflow while it is on.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/authorization", () => ({ requireUserOrThrow: vi.fn() }));
vi.mock("@/lib/security/same-origin-guard", () => ({ assertSameOrigin: vi.fn(async () => {}) }));
vi.mock("@/features/employee/services/employeeService", () => ({ employeeService: { renewalRequestPayload: vi.fn(), closeContract: vi.fn(), issueNextTerm: vi.fn() } }));
vi.mock("@/features/employee/services/scheduledTermService", () => ({ scheduledTermService: { schedule: vi.fn(), cancel: vi.fn() } }));
vi.mock("@/features/approval/services/approvalService", () => ({ approvalService: { isRequired: vi.fn(), submit: vi.fn() } }));

const { revalidatePath } = await import("next/cache");
const { requireUserOrThrow } = await import("@/lib/auth/authorization");
const { errors } = await import("@/lib/errors");
const { isActionError } = await import("@/lib/action-result");
const { employeeService } = await import("@/features/employee/services/employeeService");
const { scheduledTermService } = await import("@/features/employee/services/scheduledTermService");
const { approvalService } = await import("@/features/approval/services/approvalService");
const { issueNextTermAction, scheduleNextTermAction } = await import("@/features/employee/actions/employee-actions");

const actor = makeActor({ id: 7, permissions: ["HR.RENEWAL.EDIT"] });
const message = (result) => result.__actionError;
const RENEW = { action: "RENEW", categoryId: 3, termStart: "2026-12-02" };

beforeEach(() => {
  vi.clearAllMocks();
  requireUserOrThrow.mockResolvedValue(actor);
  employeeService.renewalRequestPayload.mockImplementation(async (_actor, _id, input) => ({ ...input, stage: "CONTRACT", termEnd: "2026-12-01" }));
  approvalService.submit.mockResolvedValue({ requestId: 90, requestNo: 12 });
});

describe("issueNextTermAction - renew, convert or close", () => {
  it("sends the request with what is proposed and the term's end date, and does nothing itself", async () => {
    const result = await issueNextTermAction(40, RENEW);
    expect(result).toEqual({ pendingApproval: true, requestNo: 12 });
    expect(approvalService.submit).toHaveBeenCalledWith(actor, { documentType: "CONTRACT_RENEWAL", subjectId: 40, payload: expect.objectContaining({ action: "RENEW", categoryId: 3, termStart: "2026-12-02", termEnd: "2026-12-01" }) });
    expect(employeeService.issueNextTerm).not.toHaveBeenCalled();
    expect(employeeService.closeContract).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith("/approvals");
  });

  it("sends a closure the same way (no category, no start)", async () => {
    await issueNextTermAction(40, { action: "CLOSE" });
    expect(employeeService.renewalRequestPayload).toHaveBeenCalledWith(actor, 40, expect.objectContaining({ action: "CLOSE" }));
    expect(approvalService.submit.mock.calls[0][1].payload).toMatchObject({ action: "CLOSE" });
    expect(employeeService.closeContract).not.toHaveBeenCalled();
  });

  it("with approval switched off a renewal or a conversion is issued at once", async () => {
    approvalService.submit.mockResolvedValue({ direct: true });
    employeeService.issueNextTerm.mockResolvedValue({ employeeId: 41, employeeNo: 501 });
    for (const action of ["RENEW", "CONVERT"]) {
      employeeService.issueNextTerm.mockClear();
      const result = await issueNextTermAction(40, { action, categoryId: 4, termStart: "2026-12-02" });
      expect(result).toEqual({ employeeId: 41, employeeNo: 501 });
      expect(employeeService.issueNextTerm).toHaveBeenCalledWith(actor, 40, { action, categoryId: 4, termStart: "2026-12-02" });
    }
  });

  it("with approval switched off a closure ends the contract at once", async () => {
    approvalService.submit.mockResolvedValue({ direct: true });
    employeeService.closeContract.mockResolvedValue(undefined);
    expect(await issueNextTermAction(40, { action: "CLOSE" })).toEqual({ ok: true });
    expect(employeeService.closeContract).toHaveBeenCalledWith(actor, 40);
    expect(employeeService.issueNextTerm).not.toHaveBeenCalled();
  });

  it("passes on the 'No workflow created' refusal, and does nothing", async () => {
    approvalService.submit.mockRejectedValue(errors.validation("No workflow created for Contract renewal."));
    for (const input of [RENEW, { action: "CLOSE" }]) {
      expect(message(await issueNextTermAction(40, input))).toMatch(/No workflow created for Contract renewal/);
    }
    expect(employeeService.issueNextTerm).not.toHaveBeenCalled();
    expect(employeeService.closeContract).not.toHaveBeenCalled();
  });

  it("validates before anything is sent: an unknown condition, or a renewal with no category", async () => {
    expect(isActionError(await issueNextTermAction(40, { action: "EXTEND" }))).toBe(true);
    expect(isActionError(await issueNextTermAction(40, { action: "RENEW", termStart: "2026-12-02" }))).toBe(true);
    expect(employeeService.renewalRequestPayload).not.toHaveBeenCalled();
    expect(approvalService.submit).not.toHaveBeenCalled();
  });

  it("sends nothing when the term does not allow it", async () => {
    employeeService.renewalRequestPayload.mockRejectedValue(errors.validation("This kind of term has no contract to close."));
    expect(message(await issueNextTermAction(40, { action: "CLOSE" }))).toMatch(/no contract to close/);
    expect(approvalService.submit).not.toHaveBeenCalled();
  });
});

describe("scheduleNextTermAction - run on the start day", () => {
  it("is refused while approval is required for contract renewal, because it would skip the workflow", async () => {
    approvalService.isRequired.mockResolvedValue(true);
    const result = await scheduleNextTermAction(40, RENEW);
    expect(message(result)).toMatch(/Approval is required for contract renewal/);
    expect(approvalService.isRequired).toHaveBeenCalledWith("CONTRACT_RENEWAL");
    expect(scheduledTermService.schedule).not.toHaveBeenCalled();
  });

  it("works as before when approval is not required", async () => {
    approvalService.isRequired.mockResolvedValue(false);
    scheduledTermService.schedule.mockResolvedValue({ id: 5 });
    expect(await scheduleNextTermAction(40, RENEW)).toEqual({ id: 5 });
    expect(scheduledTermService.schedule).toHaveBeenCalledWith(actor, 40, RENEW);
  });
});
