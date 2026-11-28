import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn() }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextNumber: vi.fn() } }));
vi.mock("@/features/notification/services/notificationService", () => ({ notificationService: { notifyMany: vi.fn() } }));
vi.mock("@/features/approval/services/workflowService", () => ({ workflowService: { findFor: vi.fn(), loadVersionById: vi.fn() } }));
vi.mock("@/features/auth/repositories/appSettingsRepository", () => ({ getSetting: vi.fn(), upsertSetting: vi.fn() }));
vi.mock("@/features/approval/repositories/subjectRepository", () => ({ getEmployeeSubject: vi.fn() }));
vi.mock("@/features/approval/repositories/delegationRepository", () => ({ listInForce: vi.fn(async () => []) }));
vi.mock("@/features/approval/repositories/approverLookupRepository", () => ({ liveRows: vi.fn(), departmentHeadUser: vi.fn(), roleUsers: vi.fn(), activeUserAtCampus: vi.fn() }));
vi.mock("@/features/approval/repositories/requestRepository", () => ({
  inboxFigures: vi.fn(), listInbox: vi.fn(), listOverdue: vi.fn(), listSentBy: vi.fn(), countSentBy: vi.fn(), listDecidedBy: vi.fn(), countInbox: vi.fn(),
}));

const repo = await import("@/features/approval/repositories/requestRepository");
const { approvalService } = await import("@/features/approval/services/approvalService");

const user = makeActor({ id: 31 });
const raw = { waiting: "2", overdue: "1", returned: "0", others: "3", decided: "7" };
const row = {
  assignment_id: "4", request_id: "90", request_no: "7", document_type: "PROBATION_CONFIRMATION", subject_summary: "Emp No 1204 - Asha K", requested_at: "2026-11-20T10:00:00Z",
  stage_name: "HR approval", stage_type: "APPROVAL", due_at: null, requested_by_name: "Ajith",
};

beforeEach(() => vi.clearAllMocks());

describe("approvalService.centre", () => {
  it("returns the figures as numbers and the waiting list by default", async () => {
    repo.inboxFigures.mockResolvedValue(raw);
    repo.listInbox.mockResolvedValue([row]);
    const result = await approvalService.centre(user, {});
    expect(result.figures).toEqual({ waiting: 2, overdue: 1, returned: 0, others: 3, decided: 7 });
    expect(result).toMatchObject({ tab: "waiting", total: 2, page: 1, pageSize: 25 });
    expect(repo.listInbox).toHaveBeenCalledWith(31, user.activeCampusId, { limit: 25, offset: 0 });
    expect(result.items[0]).toMatchObject({ requestId: 90, requestNo: 7, kindLabel: "Probation confirmation", status: "PENDING", assignmentId: 4 });
  });

  it("reads the list that belongs to the chosen tab", async () => {
    repo.inboxFigures.mockResolvedValue(raw);
    repo.listOverdue.mockResolvedValue([]);
    repo.listDecidedBy.mockResolvedValue([]);
    repo.listSentBy.mockResolvedValue([]);
    for (const tab of ["overdue", "decided", "returned", "others"]) await approvalService.centre(user, { tab });
    expect(repo.listOverdue).toHaveBeenCalledTimes(1);
    expect(repo.listDecidedBy).toHaveBeenCalledTimes(1);
    expect(repo.listSentBy.mock.calls.map((call) => call[2])).toEqual(["RETURNED", "PENDING"]);
  });

  it("falls back to the waiting tab for an unknown tab and clamps the page and page size", async () => {
    repo.inboxFigures.mockResolvedValue(raw);
    repo.listInbox.mockResolvedValue([]);
    const result = await approvalService.centre(user, { tab: "constructor", page: -4, pageSize: 100000 });
    expect(result).toMatchObject({ tab: "waiting", page: 1, pageSize: 100 });
    expect(repo.listInbox).toHaveBeenCalledWith(31, user.activeCampusId, { limit: 100, offset: 0 });
  });

  it("shows an empty centre, not an error, when the tables are missing (before migration 0063)", async () => {
    repo.inboxFigures.mockRejectedValue(new Error("ER_NO_SUCH_TABLE"));
    const result = await approvalService.centre(user, { tab: "decided" });
    expect(result.figures).toEqual({ waiting: 0, overdue: 0, returned: 0, others: 0, decided: 0 });
    expect(result.items).toEqual([]);
    expect(repo.listDecidedBy).not.toHaveBeenCalled();
  });

  it("only ever asks for the signed-in user's own rows, one page at a time", async () => {
    repo.inboxFigures.mockResolvedValue(raw);
    repo.listDecidedBy.mockResolvedValue([]);
    await approvalService.centre(user, { tab: "decided", page: 3 });
    expect(repo.inboxFigures).toHaveBeenCalledWith(31, user.activeCampusId);
    expect(repo.listDecidedBy).toHaveBeenCalledWith(31, user.activeCampusId, { limit: 25, offset: 50 });
  });
});

describe("approvalService.myRequests", () => {
  it("lists the requests the actor sent in any state, newest first, with the total", async () => {
    repo.listSentBy.mockResolvedValue([
      { request_id: "91", request_no: "8", document_type: "CONTRACT_RENEWAL", subject_summary: "Emp No 1204 - Asha K", requested_at: "2026-11-21T10:00:00Z", status: "RETURNED", stage_name: null, stage_type: null },
    ]);
    repo.countSentBy.mockResolvedValue(1);
    const result = await approvalService.myRequests(user, { page: 1 });
    expect(repo.listSentBy).toHaveBeenCalledWith(31, user.activeCampusId, null, { limit: 25, offset: 0 });
    expect(result).toMatchObject({ total: 1, page: 1, pageSize: 25 });
    expect(result.items[0]).toMatchObject({ requestId: 91, status: "RETURNED", assignmentId: null });
  });
});
