import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/seniority-level/repositories/seniorityLevelRepository", () => ({
  listRows: vi.fn(),
  getRow: vi.fn(),
  getRowForUpdate: vi.fn(),
  getRowForShare: vi.fn(),
  listActive: vi.fn(),
  findByName: vi.fn(),
  findByRank: vi.fn(),
  countDesignations: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
}));

const repo = await import("@/features/seniority-level/repositories/seniorityLevelRepository");
const { auditService } = await import("@/services/auditService");
const { seniorityLevelService } = await import("@/features/seniority-level/services/seniorityLevelService");

const row = (patch = {}) => ({ id: 40, campus_id: 1, name: "Assistant Manager", level_rank: 40, is_active: 1, ...patch });
const input = { name: "Deputy Manager", levelRank: 45 };
const manager = makeActor({ permissions: ["HR.SENIORITY.ACCESS", "HR.SENIORITY.VIEW", "HR.SENIORITY.ADD", "HR.SENIORITY.EDIT"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRows.mockResolvedValue([row()]);
  repo.getRow.mockResolvedValue(row());
  repo.getRowForUpdate.mockResolvedValue(row());
  repo.getRowForShare.mockResolvedValue(row());
  repo.listActive.mockResolvedValue([row(), row({ id: 50, name: "Manager", level_rank: 50 })]);
  repo.findByName.mockResolvedValue(null);
  repo.findByRank.mockResolvedValue(null);
  repo.countDesignations.mockResolvedValue(0);
  repo.insertRow.mockResolvedValue(41);
  repo.updateRow.mockResolvedValue(undefined);
});

authorizationCases({ name: "seniorityLevelService.list", right: "HR.SENIORITY.VIEW", call: (a) => seniorityLevelService.list(a), untouched: () => expect(repo.listRows).not.toHaveBeenCalled() });
authorizationCases({ name: "seniorityLevelService.get (row 40)", right: "HR.SENIORITY.VIEW", call: (a) => seniorityLevelService.get(a, 40), untouched: () => expect(repo.getRow).not.toHaveBeenCalled() });
authorizationCases({ name: "seniorityLevelService.create", right: "HR.SENIORITY.ADD", call: (a) => seniorityLevelService.create(a, input), untouched: () => expect(repo.insertRow).not.toHaveBeenCalled() });
authorizationCases({
  name: "seniorityLevelService.update (row 40)",
  right: "HR.SENIORITY.EDIT",
  call: (a) => seniorityLevelService.update(a, 40, { name: "Assistant Manager", levelRank: 40, isActive: true }),
  untouched: () => expect(repo.updateRow).not.toHaveBeenCalled(),
});

describe("seniorityLevelService.create", () => {
  it("creates in one transaction with one audit event", async () => {
    await expect(seniorityLevelService.create(manager, input)).resolves.toEqual({ id: 41, name: "Deputy Manager" });
    expect(repo.insertRow).toHaveBeenCalledWith(expect.objectContaining({ name: "Deputy Manager", levelRank: 45, campusId: 1, createdBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityType: "seniority_levels", entityId: 41 }), TX);
  });

  it("refuses a duplicate name and a duplicate rank before writing, and turns a duplicate-key error into a conflict", async () => {
    repo.findByName.mockResolvedValue({ id: 3 });
    await expect(seniorityLevelService.create(manager, input)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("name") });
    repo.findByName.mockResolvedValue(null);
    repo.findByRank.mockResolvedValue({ id: 3 });
    await expect(seniorityLevelService.create(manager, input)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("rank") });
    expect(repo.insertRow).not.toHaveBeenCalled();
    repo.findByRank.mockResolvedValue(null);
    repo.insertRow.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", errno: 1062 }));
    await expect(seniorityLevelService.create(manager, input)).rejects.toMatchObject({ status: 409 });
  });

  it("rejects an invalid rank before touching anything", async () => {
    await expect(seniorityLevelService.create(manager, { ...input, levelRank: 0 })).rejects.toBeTruthy();
    expect(repo.findByName).not.toHaveBeenCalled();
  });
});

describe("seniorityLevelService.update", () => {
  const update = (patch = {}) => seniorityLevelService.update(manager, 40, { name: "Assistant Manager", levelRank: 40, isActive: true, ...patch });

  it("locks the row inside the transaction before it checks anything", async () => {
    await update({ name: "Assistant Manager (HR)" });
    expect(repo.getRowForUpdate).toHaveBeenCalledWith(40, TX);
    expect(repo.getRow).not.toHaveBeenCalled();
  });

  it("changes the rank and audits both the old and the new rank (Review Focus 3)", async () => {
    await update({ levelRank: 45 });
    expect(repo.updateRow).toHaveBeenCalledWith(40, expect.objectContaining({ levelRank: 45, updatedBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "UPDATE", entityId: 40, oldValues: expect.objectContaining({ levelRank: 40 }), newValues: expect.objectContaining({ levelRank: 45 }) }),
      TX,
    );
  });

  it("refuses a rank another level already has, and a name another level already has", async () => {
    repo.findByRank.mockResolvedValue({ id: 99 });
    await expect(update({ levelRank: 50 })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("rank") });
    repo.findByRank.mockResolvedValue({ id: 40 }); // itself: not a clash
    await expect(update({ levelRank: 50 })).resolves.toBeUndefined();
    repo.findByName.mockResolvedValue({ id: 99 });
    await expect(update({ name: "Manager" })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("name") });
  });

  it("does not look for a clash when the name and rank are unchanged", async () => {
    await update();
    expect(repo.findByName).not.toHaveBeenCalled();
    expect(repo.findByRank).not.toHaveBeenCalled();
  });

  it("refuses to deactivate a level that an active designation uses, counted on the same connection", async () => {
    repo.countDesignations.mockResolvedValue(3);
    await expect(update({ isActive: false })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Designations still use") });
    expect(repo.countDesignations).toHaveBeenCalledWith(40, { onlyActive: true }, TX);
    expect(repo.updateRow).not.toHaveBeenCalled();
    repo.countDesignations.mockResolvedValue(0);
    await expect(update({ isActive: false })).resolves.toBeUndefined();
  });

  it("treats a missing row or a row of another campus as not found", async () => {
    repo.getRowForUpdate.mockResolvedValue(null);
    await expect(update()).rejects.toMatchObject({ code: "SENIORITY_LEVEL_NOT_FOUND" });
    repo.getRowForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(update()).rejects.toMatchObject({ code: "SENIORITY_LEVEL_NOT_FOUND" });
  });
});

describe("seniorityLevelService.assertActiveForUse", () => {
  const caller = makeActor({ permissions: ["DESIGNATION.EDIT"] }); // the calling screen's own right: no HR.SENIORITY right is needed

  it("reads the level with a shared lock on the caller's connection and accepts an active level of the campus", async () => {
    await expect(seniorityLevelService.assertActiveForUse(caller, 40, TX)).resolves.toBeUndefined();
    expect(repo.getRowForShare).toHaveBeenCalledWith(40, TX);
  });

  it("refuses a missing, inactive or other-campus level (Review Focus 4)", async () => {
    repo.getRowForShare.mockResolvedValue(null);
    await expect(seniorityLevelService.assertActiveForUse(caller, 99, TX)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringContaining("active seniority level") });
    repo.getRowForShare.mockResolvedValue(row({ is_active: 0 }));
    await expect(seniorityLevelService.assertActiveForUse(caller, 40, TX)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    repo.getRowForShare.mockResolvedValue(row({ campus_id: 2 }));
    await expect(seniorityLevelService.assertActiveForUse(caller, 40, TX)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("seniorityLevelService.listActive", () => {
  it("returns the active levels of the campus as plain numbers, needing no right", async () => {
    const nobody = makeActor({ permissions: [] });
    await expect(seniorityLevelService.listActive(nobody)).resolves.toEqual([
      { id: 40, name: "Assistant Manager", levelRank: 40 },
      { id: 50, name: "Manager", levelRank: 50 },
    ]);
    expect(repo.listActive).toHaveBeenCalledWith(1);
  });
});
