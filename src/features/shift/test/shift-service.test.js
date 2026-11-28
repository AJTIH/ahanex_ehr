import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/department/repositories/departmentRepository", () => ({ listDepartments: vi.fn() }));
vi.mock("@/features/shift/repositories/shiftRepository", () => ({
  listRows: vi.fn(),
  countRows: vi.fn(),
  getRow: vi.fn(),
  getRowForUpdate: vi.fn(),
  listActive: vi.fn(),
  findByCode: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
  setActive: vi.fn(),
  bumpToken: vi.fn(),
  listDepartmentIds: vi.fn(),
  insertDepartments: vi.fn(),
  deleteDepartments: vi.fn(),
}));

const repo = await import("@/features/shift/repositories/shiftRepository");
const departmentRepository = await import("@/features/department/repositories/departmentRepository");
const { auditService } = await import("@/services/auditService");
const { shiftService } = await import("@/features/shift/services/shiftService");

const TOKEN = "2026-11-22T10:00:00.000Z";
const NEW_TOKEN = "2026-11-22T10:05:00.000Z";
const row = (patch = {}) => ({
  id: 7, campus_id: 1, code: "M", name: "Morning", kind: "WORK", start_time: "07:00", end_time: "15:00", crosses_midnight: 0, break_start: null, break_end: null,
  in_window_start: null, in_window_end: null, out_window_start: null, out_window_end: null, is_night_shift: 0, is_active: 1, updated_token: TOKEN, ...patch,
});
const dept = (id, patch = {}) => ({ id, name: `Dept ${id}`, code: `D${id}`, organization_name: "Org", is_active: 1, ...patch });
const input = { code: "n1", name: "Night", kind: "WORK", startTime: "19:00", endTime: "07:00", crossesMidnight: true, breakStart: "", breakEnd: "", inWindowStart: "", inWindowEnd: "", outWindowStart: "", outWindowEnd: "", isNightShift: true };
const { code: _code, ...editBase } = input;
const editInput = { ...editBase, name: "Morning", startTime: "07:00", endTime: "15:00", crossesMidnight: false, isNightShift: false, isActive: true };
const RIGHTS = ["HR.SHIFT.ACCESS", "HR.SHIFT.VIEW", "HR.SHIFT.ADD", "HR.SHIFT.EDIT"];
const manager = makeActor({ permissions: RIGHTS });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRows.mockResolvedValue([row()]);
  repo.countRows.mockResolvedValue(1);
  repo.getRow.mockResolvedValue(row());
  repo.getRowForUpdate.mockResolvedValue(row());
  repo.listActive.mockResolvedValue([row()]);
  repo.findByCode.mockResolvedValue(null);
  repo.insertRow.mockResolvedValue(8);
  repo.bumpToken.mockResolvedValue(NEW_TOKEN);
  repo.listDepartmentIds.mockResolvedValue([1, 2]);
  departmentRepository.listDepartments.mockResolvedValue([dept(1), dept(2), dept(3), dept(4, { is_active: 0 })]);
});

authorizationCases({ name: "shiftService.list", right: "HR.SHIFT.VIEW", call: (a) => shiftService.list(a), untouched: () => expect(repo.listRows).not.toHaveBeenCalled() });
authorizationCases({ name: "shiftService.get (row 7)", right: "HR.SHIFT.VIEW", call: (a) => shiftService.get(a, 7), untouched: () => expect(repo.getRow).not.toHaveBeenCalled() });
authorizationCases({ name: "shiftService.create", right: "HR.SHIFT.ADD", call: (a) => shiftService.create(a, input), untouched: () => expect(repo.insertRow).not.toHaveBeenCalled() });
authorizationCases({ name: "shiftService.update (row 7)", right: "HR.SHIFT.EDIT", call: (a) => shiftService.update(a, 7, editInput), untouched: () => expect(repo.updateRow).not.toHaveBeenCalled() });
authorizationCases({ name: "shiftService.setActive (row 7)", right: "HR.SHIFT.EDIT", call: (a) => shiftService.setActive(a, 7, false), untouched: () => expect(repo.setActive).not.toHaveBeenCalled() });
authorizationCases({ name: "shiftService.getDepartments (row 7)", right: "HR.SHIFT.VIEW", call: (a) => shiftService.getDepartments(a, 7), untouched: () => expect(repo.listDepartmentIds).not.toHaveBeenCalled() });
authorizationCases({
  name: "shiftService.saveDepartments (row 7)",
  right: "HR.SHIFT.EDIT",
  call: (a) => shiftService.saveDepartments(a, 7, { departmentIds: [1, 3], expectedUpdatedAt: TOKEN }),
  untouched: () => expect(repo.insertDepartments).not.toHaveBeenCalled(),
});

describe("shiftService.list", () => {
  it("returns a bounded page and clamps the page size", async () => {
    await expect(shiftService.list(manager, { page: 2, pageSize: 9999, search: " mor " })).resolves.toEqual({ items: [row()], total: 1, page: 2, pageSize: 200 });
    expect(repo.listRows).toHaveBeenCalledWith(1, { search: "mor", limit: 200, offset: 200 });
  });
});

describe("shiftService.create", () => {
  it("creates in one transaction with one audit event, the code upper-cased", async () => {
    await expect(shiftService.create(manager, input)).resolves.toEqual({ id: 8, code: "N1", name: "Night" });
    expect(repo.insertRow).toHaveBeenCalledWith(expect.objectContaining({ code: "N1", campusId: 1, createdBy: 10, kind: "WORK", crossesMidnight: true, breakStart: null }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityType: "shifts", entityId: 8 }), TX);
  });

  it("refuses a duplicate code before writing, and turns a duplicate-key error into a conflict", async () => {
    repo.findByCode.mockResolvedValue({ id: 1 });
    await expect(shiftService.create(manager, input)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("code") });
    expect(repo.insertRow).not.toHaveBeenCalled();
    repo.findByCode.mockResolvedValue(null);
    repo.insertRow.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", errno: 1062 }));
    await expect(shiftService.create(manager, input)).rejects.toMatchObject({ status: 409 });
  });

  it("rejects a work shift without times or with an end equal to the start, before touching anything", async () => {
    await expect(shiftService.create(manager, { ...input, startTime: "" })).rejects.toBeTruthy();
    await expect(shiftService.create(manager, { ...input, endTime: "19:00" })).rejects.toBeTruthy();
    expect(repo.findByCode).not.toHaveBeenCalled();
  });
});

describe("shiftService.update / setActive", () => {
  it("locks the row, updates and audits only the changed fields", async () => {
    await shiftService.update(manager, 7, { ...editInput, endTime: "16:00" });
    expect(repo.getRowForUpdate).toHaveBeenCalledWith(7, TX);
    expect(repo.updateRow).toHaveBeenCalledWith(7, expect.objectContaining({ endTime: "16:00", updatedBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "UPDATE", entityId: 7, oldValues: { endTime: "15:00" }, newValues: { endTime: "16:00" } }), TX);
  });

  it("treats a row of another campus or a missing row as not found", async () => {
    repo.getRowForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(shiftService.update(manager, 7, editInput)).rejects.toMatchObject({ code: "SHIFT_NOT_FOUND" });
    repo.getRowForUpdate.mockResolvedValue(null);
    await expect(shiftService.setActive(manager, 7, false)).rejects.toMatchObject({ code: "SHIFT_NOT_FOUND" });
  });

  it("deactivation changes only the flag and keeps the department matrix", async () => {
    await shiftService.setActive(manager, 7, false);
    expect(repo.setActive).toHaveBeenCalledWith(7, false, 10, TX);
    expect(repo.deleteDepartments).not.toHaveBeenCalled();
    expect(repo.insertDepartments).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledTimes(1);
  });

  it("does nothing, and audits nothing, when the flag already has that value", async () => {
    await shiftService.setActive(manager, 7, true);
    expect(repo.setActive).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("shiftService.listActive", () => {
  it("returns the active shifts as plain values, needing no right", async () => {
    const nobody = makeActor({ permissions: [] });
    await expect(shiftService.listActive(nobody)).resolves.toEqual([expect.objectContaining({ id: 7, code: "M", kind: "WORK", startTime: "07:00", crossesMidnight: false })]);
    expect(repo.listActive).toHaveBeenCalledWith(1);
  });
});

describe("shiftService.getDepartments", () => {
  it("returns every department of the campus (inactive too), the mapped ids and the token", async () => {
    const result = await shiftService.getDepartments(manager, 7);
    expect(result.updatedAt).toBe(TOKEN);
    expect(result.departmentIds).toEqual([1, 2]);
    expect(result.departments).toHaveLength(4);
    expect(result.departments[3]).toMatchObject({ id: 4, isActive: false });
    expect(departmentRepository.listDepartments).toHaveBeenCalledWith({ sql: "1 = 1", params: [] }, 1);
  });
});

describe("shiftService.saveDepartments", () => {
  const save = (departmentIds, token = TOKEN) => shiftService.saveDepartments(manager, 7, { departmentIds, expectedUpdatedAt: token });

  it("replaces the set in one transaction: deletes the removed, inserts the added, moves the token and audits once", async () => {
    await expect(save([2, 3])).resolves.toEqual({ updatedAt: NEW_TOKEN, changed: 2 });
    expect(repo.getRowForUpdate).toHaveBeenCalledWith(7, TX);
    expect(repo.deleteDepartments).toHaveBeenCalledWith(7, [1], TX);
    expect(repo.insertDepartments).toHaveBeenCalledWith(7, [3], 10, TX);
    expect(repo.bumpToken).toHaveBeenCalledWith(7, 10, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: "department_shifts", entityId: 7, oldValues: { removedDepartmentIds: [1] }, newValues: { addedDepartmentIds: [3] } }),
      TX,
    );
  });

  it("writes nothing and keeps the token when the set is unchanged", async () => {
    await expect(save([2, 1])).resolves.toEqual({ updatedAt: TOKEN, changed: 0 });
    expect(repo.deleteDepartments).not.toHaveBeenCalled();
    expect(repo.insertDepartments).not.toHaveBeenCalled();
    expect(repo.bumpToken).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("can clear the whole set, and can map a deactivated department", async () => {
    await save([]);
    expect(repo.deleteDepartments).toHaveBeenCalledWith(7, [1, 2], TX);
    vi.clearAllMocks();
    repo.getRowForUpdate.mockResolvedValue(row());
    repo.listDepartmentIds.mockResolvedValue([]);
    repo.bumpToken.mockResolvedValue(NEW_TOKEN);
    departmentRepository.listDepartments.mockResolvedValue([dept(4, { is_active: 0 })]);
    await save([4]);
    expect(repo.insertDepartments).toHaveBeenCalledWith(7, [4], 10, TX);
  });

  it("refuses a stale expectedUpdatedAt and writes nothing", async () => {
    await expect(save([3], "2026-11-22T09:00:00.000Z")).rejects.toMatchObject({ status: 409, message: expect.stringContaining("changed by someone else") });
    expect(repo.deleteDepartments).not.toHaveBeenCalled();
    expect(repo.insertDepartments).not.toHaveBeenCalled();
    expect(repo.bumpToken).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a department that is not of the campus, before any write", async () => {
    await expect(save([3, 99])).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.getRowForUpdate).not.toHaveBeenCalled();
    expect(repo.insertDepartments).not.toHaveBeenCalled();
  });

  it("refuses more than 300 departments before reading anything", async () => {
    await expect(save(Array.from({ length: 301 }, (_, i) => i + 1))).rejects.toBeTruthy();
    expect(departmentRepository.listDepartments).not.toHaveBeenCalled();
  });

  it("treats a missing row or a row of another campus as not found", async () => {
    repo.getRowForUpdate.mockResolvedValue(null);
    await expect(save([3])).rejects.toMatchObject({ code: "SHIFT_NOT_FOUND" });
    repo.getRowForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(save([3])).rejects.toMatchObject({ code: "SHIFT_NOT_FOUND" });
  });
});
