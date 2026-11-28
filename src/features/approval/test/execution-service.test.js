import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";
import { AppError } from "@/lib/errors";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: (...a) => vi.fn()(...a), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/approval/repositories/executionRepository", () => ({ getByRequest: vi.fn(), getById: vi.fn(), getForUpdate: vi.fn(), markDone: vi.fn(), markFailed: vi.fn(), listFailed: vi.fn(), countFailed: vi.fn() }));
vi.mock("@/features/approval/repositories/requestRepository", () => ({ getRequest: vi.fn() }));
vi.mock("@/features/approval/services/executionHandlers", () => ({ executionHandlers: { PROBATION_CONFIRMATION: vi.fn(), CONTRACT_RENEWAL: vi.fn(), EMPLOYEE_PROFILE: vi.fn() } }));

const executionRepo = await import("@/features/approval/repositories/executionRepository");
const requestRepo = await import("@/features/approval/repositories/requestRepository");
const { executionHandlers } = await import("@/features/approval/services/executionHandlers");
const { executionService } = await import("@/features/approval/services/executionService");

const actor = makeActor({ id: 31 });
const admin = makeActor({ id: 10, permissions: ["APPROVAL_EXECUTION.VIEW", "APPROVAL_EXECUTION.EDIT"] });
const execution = (patch = {}) => ({ id: 5, request_id: 90, status: "PENDING", attempts: 0, last_error: null, ...patch });
const request = (patch = {}) => ({ id: 90, campus_id: 1, request_no: 7, document_type: "PROBATION_CONFIRMATION", subject_id: 55, status: "APPROVED", payload: { confirmedOn: "2026-12-01" }, ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  executionRepo.getByRequest.mockResolvedValue(execution());
  executionRepo.getForUpdate.mockResolvedValue(execution());
  executionRepo.getById.mockResolvedValue(execution({ status: "FAILED", attempts: 1 }));
  requestRepo.getRequest.mockResolvedValue(request());
  executionHandlers.PROBATION_CONFIRMATION.mockReset(); // an earlier test's rejection must not leak into the next
  executionRepo.listFailed.mockResolvedValue([]);
  executionRepo.countFailed.mockResolvedValue(0);
});

describe("executionService.run", () => {
  it("runs the kind's handler in the execution transaction and marks the execution DONE", async () => {
    const result = await executionService.run(actor, 90);
    expect(executionHandlers.PROBATION_CONFIRMATION).toHaveBeenCalledWith(actor, expect.objectContaining({ id: 90 }), TX);
    expect(executionRepo.markDone).toHaveBeenCalledWith(5, TX);
    expect(result).toEqual({ status: "DONE" });
  });

  it("marks the execution FAILED with the readable message when the action fails, and does not throw", async () => {
    executionHandlers.PROBATION_CONFIRMATION.mockRejectedValue(new AppError("The term was closed after the request was approved.", { code: "VALIDATION_ERROR", status: 400 }));
    const result = await executionService.run(actor, 90);
    expect(result).toEqual({ status: "FAILED", error: "The term was closed after the request was approved." });
    expect(executionRepo.markFailed).toHaveBeenCalledWith(5, "The term was closed after the request was approved.", TX);
    expect(executionRepo.markDone).not.toHaveBeenCalled();
  });

  it("never stores the text of an unexpected error (it could be SQL)", async () => {
    executionHandlers.PROBATION_CONFIRMATION.mockRejectedValue(new Error("Table 'chams.employees' doesn't exist"));
    const result = await executionService.run(actor, 90);
    expect(result.error).toBe("The action failed unexpectedly. See the server log.");
    expect(executionRepo.markFailed).toHaveBeenCalledWith(5, "The action failed unexpectedly. See the server log.", TX);
  });

  it("does not run an execution that is already DONE", async () => {
    executionRepo.getByRequest.mockResolvedValue(execution({ status: "DONE" }));
    expect(await executionService.run(actor, 90)).toEqual({ status: "DONE" });
    expect(executionHandlers.PROBATION_CONFIRMATION).not.toHaveBeenCalled();
  });

  it("does not run twice when another run finished it while this one waited for the lock", async () => {
    executionRepo.getForUpdate.mockResolvedValue(execution({ status: "DONE" }));
    await executionService.run(actor, 90);
    expect(executionHandlers.PROBATION_CONFIRMATION).not.toHaveBeenCalled();
  });

  it("refuses to run the action of a request that is not approved", async () => {
    requestRepo.getRequest.mockResolvedValue(request({ status: "REJECTED" }));
    const result = await executionService.run(actor, 90);
    expect(result.status).toBe("FAILED");
    expect(executionHandlers.PROBATION_CONFIRMATION).not.toHaveBeenCalled();
  });
});

describe("executionService.retry", () => {
  it("runs a FAILED execution again", async () => {
    requestRepo.getRequest.mockResolvedValue(request());
    executionRepo.getByRequest.mockResolvedValue(execution({ status: "FAILED", attempts: 1 }));
    expect(await executionService.retry(admin, 5)).toEqual({ status: "DONE" });
    expect(executionHandlers.PROBATION_CONFIRMATION).toHaveBeenCalledOnce();
  });

  it("refuses to retry an execution that did not fail", async () => {
    executionRepo.getById.mockResolvedValue(execution({ status: "DONE" }));
    await expect(executionService.retry(admin, 5)).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

authorizationCases({
  name: "executionService.retry",
  right: "APPROVAL_EXECUTION.EDIT",
  call: (a) => executionService.retry(a, 5),
  untouched: () => expect(executionHandlers.PROBATION_CONFIRMATION).not.toHaveBeenCalled(),
});
authorizationCases({
  name: "executionService.listFailed",
  right: "APPROVAL_EXECUTION.VIEW",
  call: (a) => executionService.listFailed(a),
  untouched: () => expect(executionRepo.listFailed).not.toHaveBeenCalled(),
});
