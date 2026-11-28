import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, makeActor } from "../../../../test-support/actors.js";

// What each document kind does once its request is APPROVED: the handlers call the employee module's approved-path methods.
vi.mock("@/features/employee/services/employmentService", () => ({ employmentService: { issueNextTerm: vi.fn(), endEmployment: vi.fn() } }));
vi.mock("@/features/employee/services/probationService", () => ({ probationService: { confirmApproved: vi.fn() } }));

const { employmentService } = await import("@/features/employee/services/employmentService");
const { probationService } = await import("@/features/employee/services/probationService");
const { executionHandlers } = await import("@/features/approval/services/executionHandlers");

const approver = makeActor({ id: 31 });
const request = (payload, extra = {}) => ({ subject_id: 40, payload, ...extra });

beforeEach(() => vi.clearAllMocks());

describe("CONTRACT_RENEWAL handler", () => {
  it("renews or converts: issues the next term with the category and start the request carried", async () => {
    for (const action of ["RENEW", "CONVERT"]) {
      employmentService.issueNextTerm.mockClear();
      await executionHandlers.CONTRACT_RENEWAL(approver, request({ action, categoryId: 4, termStart: "2026-12-02" }), TX);
      expect(employmentService.issueNextTerm).toHaveBeenCalledWith(TX, approver, { employeeId: 40, action, categoryId: 4, termStart: "2026-12-02" });
    }
    expect(employmentService.endEmployment).not.toHaveBeenCalled();
  });

  it("closes: ends the employment on the day the request carried, reason contract completed, and issues no term", async () => {
    await executionHandlers.CONTRACT_RENEWAL(approver, request({ action: "CLOSE", termEnd: "2026-12-01", leftOn: "2026-12-01" }), TX);
    expect(employmentService.endEmployment).toHaveBeenCalledWith(TX, approver, { employeeId: 40, leftOn: "2026-12-01", reason: "COMPLETED" });
    expect(employmentService.issueNextTerm).not.toHaveBeenCalled();
  });

  it("lets a failure of the action reach the execution service (it records it and offers a retry)", async () => {
    employmentService.endEmployment.mockRejectedValue(new Error("This term was already changed. Refresh and check."));
    await expect(executionHandlers.CONTRACT_RENEWAL(approver, request({ action: "CLOSE", leftOn: "2026-12-01" }), TX)).rejects.toThrow(/already changed/);
  });
});

describe("PROBATION_CONFIRMATION handler", () => {
  it("confirms on the approver's date, else on the probation end date the request carried", async () => {
    await executionHandlers.PROBATION_CONFIRMATION(approver, request({ endsOn: "2026-11-24", confirmedOn: "2026-11-30" }), TX);
    expect(probationService.confirmApproved).toHaveBeenLastCalledWith(TX, approver, { employeeId: 40, confirmedOn: "2026-11-30" });
    await executionHandlers.PROBATION_CONFIRMATION(approver, request({ endsOn: "2026-11-24" }), TX);
    expect(probationService.confirmApproved).toHaveBeenLastCalledWith(TX, approver, { employeeId: 40, confirmedOn: "2026-11-24" });
  });
});
