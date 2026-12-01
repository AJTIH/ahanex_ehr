import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/clinic-master/repositories/clinicMasterRepository", () => ({
  listRows: vi.fn(),
  getRow: vi.fn(),
  findByCode: vi.fn(),
  findByName: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
  getDepartmentOfCampus: vi.fn(),
  getSpecialityOfCampus: vi.fn(),
  listDepartmentChoices: vi.fn(),
  listSpecialityChoices: vi.fn(),
}));

const repo = await import("@/features/clinic-master/repositories/clinicMasterRepository");
const { auditService } = await import("@/services/auditService");
const { CLINIC_MASTERS } = await import("@/features/clinic-master/constants/clinic-masters");
const { clinicMasterService } = await import("@/features/clinic-master/services/clinicMasterService");

const row = (patch = {}) => ({ id: 40, campus_id: 1, code: "GENERAL", name: "General", flag: 0, is_active: 1, ...patch });
const RIGHTS = ["ACCESS", "VIEW", "ADD", "EDIT"];
const manager = makeActor({ permissions: Object.values(CLINIC_MASTERS).flatMap((m) => RIGHTS.map((right) => `${m.permission}.${right}`)) });
// departmentId / specialityId are used by the masters that have that link (Specialities / Specializations) and ignored by the others.
const validCreate = { code: "NEW", name: "New one", flag: false, departmentId: 3, specialityId: 4 };
const validUpdate = { code: "GENERAL", name: "General", flag: false, departmentId: 3, specialityId: 4, isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRows.mockResolvedValue([row()]);
  repo.getRow.mockResolvedValue(row());
  repo.findByCode.mockResolvedValue(null);
  repo.findByName.mockResolvedValue(null);
  repo.insertRow.mockResolvedValue(41);
  repo.updateRow.mockResolvedValue(undefined);
  repo.getDepartmentOfCampus.mockResolvedValue({ id: 3, isActive: true });
  repo.getSpecialityOfCampus.mockResolvedValue({ id: 4, isActive: true });
});

for (const { key, permission } of Object.values(CLINIC_MASTERS)) {
  authorizationCases({
    name: `clinicMasterService.list (${key})`,
    right: `${permission}.VIEW`,
    call: (actor) => clinicMasterService.list(actor, key),
    untouched: () => expect(repo.listRows).not.toHaveBeenCalled(),
  });
  authorizationCases({
    name: `clinicMasterService.create (${key})`,
    right: `${permission}.ADD`,
    call: (actor) => clinicMasterService.create(actor, key, validCreate),
    untouched: () => expect(repo.insertRow).not.toHaveBeenCalled(),
  });
  authorizationCases({
    name: `clinicMasterService.update (${key})`,
    right: `${permission}.EDIT`,
    call: (actor) => clinicMasterService.update(actor, key, 40, validUpdate),
    untouched: () => expect(repo.updateRow).not.toHaveBeenCalled(),
  });
}

describe("clinicMasterService", () => {
  it("treats an unknown list as not found", async () => {
    await expect(clinicMasterService.list(manager, "users")).rejects.toMatchObject({ code: "CLINIC_MASTER_NOT_FOUND", status: 404 });
    expect(repo.listRows).not.toHaveBeenCalled();
  });

  it("creates a row and audits it in the same transaction", async () => {
    const result = await clinicMasterService.create(manager, "relationships", validCreate);
    expect(result).toEqual({ id: 41, code: "NEW" });
    expect(repo.insertRow).toHaveBeenCalledWith(expect.objectContaining({ key: "relationships" }), expect.objectContaining({ code: "NEW" }), expect.anything());
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityType: "relationships" }), expect.anything());
  });

  it("refuses a duplicate code or name with a conflict", async () => {
    repo.findByCode.mockResolvedValue({ id: 5 });
    await expect(clinicMasterService.create(manager, "patient-categories", validCreate)).rejects.toMatchObject({ status: 409 });
    repo.findByCode.mockResolvedValue(null);
    repo.findByName.mockResolvedValue({ id: 5 });
    await expect(clinicMasterService.create(manager, "patient-categories", validCreate)).rejects.toMatchObject({ status: 409 });
    expect(repo.insertRow).not.toHaveBeenCalled();
  });

  it("does not show a row of another campus", async () => {
    repo.getRow.mockResolvedValue(row({ campus_id: 99 }));
    await expect(clinicMasterService.get(manager, "relationships", 40)).rejects.toMatchObject({ code: "CLINIC_MASTER_NOT_FOUND" });
  });

  it("deactivates by updating is_active and audits it", async () => {
    await clinicMasterService.update(manager, "patient-categories", 40, { ...validUpdate, isActive: false });
    expect(repo.updateRow).toHaveBeenCalledWith(expect.anything(), 40, expect.objectContaining({ isActive: false }), expect.anything());
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "UPDATE", summary: expect.stringContaining("deactivated") }), expect.anything());
  });
});
