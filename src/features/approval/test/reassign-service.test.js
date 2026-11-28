import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/notification/services/notificationService", () => ({ notificationService: { notifyMany: vi.fn() } }));
vi.mock("@/features/approval/repositories/approverLookupRepository", () => ({ activeUserAtCampus: vi.fn(), listActivePeople: vi.fn() }));
vi.mock("@/features/approval/repositories/subjectRepository", () => ({ getEmployeeSubject: vi.fn() }));
vi.mock("@/features/approval/repositories/requestRepository", () => ({
  listHeld: vi.fn(), countHeld: vi.fn(), getStageForUpdate: vi.fn(), getRequestForUpdate: vi.fn(), activateStage: vi.fn(), insertAssignment: vi.fn(), insertAction: vi.fn(),
}));

const lookup = await import("@/features/approval/repositories/approverLookupRepository");
const subjectRepo = await import("@/features/approval/repositories/subjectRepository");
const repo = await import("@/features/approval/repositories/requestRepository");
const { reassignService } = await import("@/features/approval/services/reassignService");

const admin = makeActor({ id: 10, permissions: ["APPROVAL_REASSIGN.ACCESS", "APPROVAL_REASSIGN.VIEW", "APPROVAL_REASSIGN.EDIT"] });
const stage = (patch = {}) => ({ id: 101, request_id: 90, stage_no: 1, name: "HoD", completion_rule: "ANY", required_count: null, due_days: null, status: "HELD", ...patch });
const request = (patch = {}) => ({ id: 90, campus_id: 1, request_no: 7, status: "PENDING", subject_summary: "Emp No 1204 - Asha K", subject_employee_id: 55, ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getStageForUpdate.mockResolvedValue(stage());
  repo.getRequestForUpdate.mockResolvedValue(request());
  subjectRepo.getEmployeeSubject.mockResolvedValue({ user_id: 500 });
  lookup.activeUserAtCampus.mockResolvedValue(true);
  lookup.listActivePeople.mockResolvedValue([]);
  repo.listHeld.mockResolvedValue([]);
  repo.countHeld.mockResolvedValue(0);
});

describe("reassignService.assign", () => {
  it("opens a held stage for the named people and records who named them", async () => {
    await reassignService.assign(admin, 101, [31, 32]);
    expect(repo.activateStage).toHaveBeenCalledWith(101, { neededCount: 1, dueDays: null }, TX);
    expect(repo.insertAssignment).toHaveBeenCalledWith(101, 31, TX);
    expect(repo.insertAssignment).toHaveBeenCalledWith(101, 32, TX);
    expect(repo.insertAction).toHaveBeenCalledWith(expect.objectContaining({ outcome: "ASSIGNED", actorUserId: 10 }), TX);
  });

  it("COUNT 2: refuses a single named person, accepts two", async () => {
    repo.getStageForUpdate.mockResolvedValue(stage({ completion_rule: "COUNT", required_count: 2 }));
    await expect(reassignService.assign(admin, 101, [31])).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await reassignService.assign(admin, 101, [31, 32]);
    expect(repo.activateStage).toHaveBeenCalledWith(101, { neededCount: 2, dueDays: null }, TX);
  });

  it("refuses the person the document is about and a person who is not active", async () => {
    await expect(reassignService.assign(admin, 101, [500])).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    lookup.activeUserAtCampus.mockResolvedValue(false);
    await expect(reassignService.assign(admin, 101, [31])).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("is not found when the stage is no longer held or belongs to another campus", async () => {
    repo.getStageForUpdate.mockResolvedValue(stage({ status: "ACTIVE" }));
    await expect(reassignService.assign(admin, 101, [31])).rejects.toMatchObject({ code: "APPROVAL_STAGE_NOT_FOUND" });
    repo.getStageForUpdate.mockResolvedValue(stage());
    repo.getRequestForUpdate.mockResolvedValue(request({ campus_id: 2 }));
    await expect(reassignService.assign(admin, 101, [31])).rejects.toMatchObject({ code: "APPROVAL_STAGE_NOT_FOUND" });
  });

  it("refuses an empty choice", async () => {
    await expect(reassignService.assign(admin, 101, [])).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

authorizationCases({ name: "reassignService.listHeld", right: "APPROVAL_REASSIGN.VIEW", call: (a) => reassignService.listHeld(a), untouched: () => expect(repo.listHeld).not.toHaveBeenCalled() });
authorizationCases({ name: "reassignService.assign", right: "APPROVAL_REASSIGN.EDIT", call: (a) => reassignService.assign(a, 101, [31]), untouched: () => expect(repo.activateStage).not.toHaveBeenCalled() });
