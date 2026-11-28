import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/leave-balance/repositories/leaveCreditLookupRepository", () => ({ findEmploymentByEmpNo: vi.fn() }));

const repository = await import("@/features/leave-balance/repositories/leaveCreditLookupRepository");
const { leaveCreditLookupService } = await import("@/features/leave-balance/services/leaveCreditLookupService");

const PROCESSOR = makeActor({ permissions: ["HR.LEAVE.ACCESS", "HR.LEAVE.PROCESS"] });
const FOUND = { employmentId: 41, empNo: 1001, fullName: "Anu Thomas" };

beforeEach(() => {
  vi.clearAllMocks();
  repository.findEmploymentByEmpNo.mockResolvedValue(FOUND);
});

describe("leaveCreditLookupService.findByEmpNo", () => {
  it("refuses a caller with no session and reads nothing", async () => {
    await expect(leaveCreditLookupService.findByEmpNo(null, "1001")).rejects.toBeTruthy();
    expect(repository.findEmploymentByEmpNo).not.toHaveBeenCalled();
  });

  it("refuses a user without HR.LEAVE.PROCESS (FORBIDDEN), including one who holds only the other leave rights", async () => {
    const actor = makeActor({ permissions: ["HR.LEAVE.ACCESS", "HR.LEAVE.VIEW", "HR.LEAVE.ADJUST"] });
    await expect(leaveCreditLookupService.findByEmpNo(actor, "1001")).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(repository.findEmploymentByEmpNo).not.toHaveBeenCalled();
  });

  it("refuses a user who holds the right only at another campus", async () => {
    const actor = makeActor({ permissions: [], elsewhere: ["HR.LEAVE.PROCESS"] });
    await expect(leaveCreditLookupService.findByEmpNo(actor, "1001")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repository.findEmploymentByEmpNo).not.toHaveBeenCalled();
  });

  it("returns the employment of the Emp No, looked up in the actor's campus", async () => {
    await expect(leaveCreditLookupService.findByEmpNo(PROCESSOR, " 1001 ")).resolves.toEqual(FOUND);
    expect(repository.findEmploymentByEmpNo).toHaveBeenCalledTimes(1);
    const [campusId, empNo, options] = repository.findEmploymentByEmpNo.mock.calls[0];
    expect(campusId).toBe(1);
    expect(empNo).toBe(1001);
    expect(options.scope).toMatchObject({ all: true });
    expect(options.user).toBe(PROCESSOR);
  });

  it("hands the actor's data scope to SQL, so a scoped user can only find employees of their own part", async () => {
    const actor = makeActor({ permissions: [], scoped: { "HR.LEAVE.PROCESS": { organizationIds: [3] } } });
    await leaveCreditLookupService.findByEmpNo(actor, "1001");
    const [, , options] = repository.findEmploymentByEmpNo.mock.calls[0];
    expect(options.scope).toMatchObject({ all: false, organizationIds: [3], departmentIds: [] });
  });

  it("answers an Emp No outside the scope (or nobody) with the same validation message", async () => {
    repository.findEmploymentByEmpNo.mockResolvedValue(null);
    await expect(leaveCreditLookupService.findByEmpNo(PROCESSOR, "9999")).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      message: "No employee with this Emp No in the part of the campus you can process.",
    });
  });

  it("rejects text, zero, negative and fractional Emp Nos before any query", async () => {
    // A 10-digit Emp No is real: employee_no is a BIGINT, so only a number JavaScript cannot hold exactly is refused.
    for (const bad of ["", "abc", "0", "-5", "12.5", "99999999999999999999", undefined, null]) {
      await expect(leaveCreditLookupService.findByEmpNo(PROCESSOR, bad), String(bad)).rejects.toMatchObject({ message: "Enter the Emp No as a number." });
    }
    expect(repository.findEmploymentByEmpNo).not.toHaveBeenCalled();
  });
});
