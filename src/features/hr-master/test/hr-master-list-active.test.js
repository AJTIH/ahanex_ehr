import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn() }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/hr-master/repositories/hrMasterRepository", () => ({
  listRows: vi.fn(),
  listActiveRows: vi.fn(),
  getRow: vi.fn(),
  findByName: vi.fn(),
  listParentOptions: vi.fn(),
  countActiveChildren: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
}));

const repo = await import("@/features/hr-master/repositories/hrMasterRepository");
const { HR_MASTERS } = await import("@/features/hr-master/constants/hr-masters");
const { hrMasterService } = await import("@/features/hr-master/services/hrMasterService");

const row = (patch = {}) => ({ id: 40, campus_id: 1, name: "Hindu", parent_id: null, parent_name: null, extra: null, is_active: 1, ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listActiveRows.mockResolvedValue([row(), row({ id: 41, name: "Muslim", parent_id: "7" })]);
});

describe("hrMasterService.listActive", () => {
  it("asks the repository for the active rows of the actor's campus only, and returns { id, name, parentId, inactive }", async () => {
    const actor = makeActor({ permissions: [] });
    const result = await hrMasterService.listActive(actor, "religions");
    expect(repo.listActiveRows).toHaveBeenCalledWith(expect.objectContaining({ key: "religions", table: HR_MASTERS.religions.table }), 1, []);
    expect(repo.listRows).not.toHaveBeenCalled();
    expect(result).toEqual([
      { id: 40, name: "Hindu", parentId: null, inactive: false },
      { id: 41, name: "Muslim", parentId: 7, inactive: false },
    ]);
  });

  it("needs no right: the calling screen authorized its user", async () => {
    await expect(hrMasterService.listActive(makeActor({ permissions: [] }), "religions")).resolves.toHaveLength(2);
  });

  it("is bound to the campus of the actor", async () => {
    await hrMasterService.listActive(makeActor({ permissions: [], campusId: 2 }), "religions");
    expect(repo.listActiveRows).toHaveBeenCalledWith(expect.anything(), 2, []);
  });

  it("treats an unknown list name as not found and never reaches the repository", async () => {
    await expect(hrMasterService.listActive(makeActor(), "users; DROP TABLE x")).rejects.toMatchObject({ code: "HR_MASTER_NOT_FOUND", status: 404 });
    expect(repo.listActiveRows).not.toHaveBeenCalled();
  });

  it("with includeIds, passes them on and flags a row that is no longer active", async () => {
    repo.listActiveRows.mockResolvedValue([row(), row({ id: 42, name: "Jain", is_active: 0 })]);
    const result = await hrMasterService.listActive(makeActor({ permissions: [] }), "religions", { includeIds: [42] });
    expect(repo.listActiveRows).toHaveBeenCalledWith(expect.anything(), 1, [42]);
    expect(result).toEqual([
      { id: 40, name: "Hindu", parentId: null, inactive: false },
      { id: 42, name: "Jain", parentId: null, inactive: true },
    ]);
  });

  it("an id of another campus never returns: the repository query is bound to the campus of the actor", async () => {
    repo.listActiveRows.mockResolvedValue([row()]);
    const result = await hrMasterService.listActive(makeActor({ permissions: [], campusId: 2 }), "religions", { includeIds: [999] });
    expect(repo.listActiveRows).toHaveBeenCalledWith(expect.anything(), 2, [999]);
    expect(result.map((entry) => entry.id)).not.toContain(999);
  });

  it("without includeIds it behaves as before: active rows only", async () => {
    await hrMasterService.listActive(makeActor({ permissions: [] }), "religions", {});
    expect(repo.listActiveRows).toHaveBeenCalledWith(expect.anything(), 1, []);
  });
});
