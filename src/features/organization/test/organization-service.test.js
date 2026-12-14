import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/organization/repositories/organizationRepository", () => ({
  listOrganizations: vi.fn(),
  getOrganization: vi.fn(),
  findOrganizationByName: vi.fn(),
  updateOrganization: vi.fn(),
  countActiveDependents: vi.fn(),
  getCampus: vi.fn(),
  updateCampus: vi.fn(),
}));

const repo = await import("@/features/organization/repositories/organizationRepository");
const { auditService } = await import("@/services/auditService");
const { organizationService } = await import("@/features/organization/services/organizationService");

const ORG = 3;
const org = (patch = {}) => ({ id: ORG, campus_id: 1, code: "TDC", name: "Dental College", is_active: 1, ...patch });
const campus = (patch = {}) => ({ id: 1, code: "TMC", name: "Travancore Medicity Campus", timezone: "Asia/Kolkata", is_active: 1, ...patch });

const manager = makeActor({
  permissions: ["ORGANIZATION.ACCESS", "ORGANIZATION.VIEW", "ORGANIZATION.EDIT", "CAMPUS_PROFILE.ACCESS", "CAMPUS_PROFILE.VIEW", "CAMPUS_PROFILE.EDIT"],
});
const validUpdate = { name: "Dental College", isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  repo.getOrganization.mockResolvedValue(org());
  repo.listOrganizations.mockResolvedValue([org()]);
  repo.findOrganizationByName.mockResolvedValue(null);
  repo.countActiveDependents.mockResolvedValue({ departments: 0, designations: 0, buildings: 0 });
  repo.getCampus.mockResolvedValue(campus());
});

authorizationCases({
  name: "organizationService.get (organization 3)",
  right: "ORGANIZATION.VIEW",
  call: (actor) => organizationService.get(actor, ORG),
  untouched: () => expect(repo.getOrganization).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
});

authorizationCases({
  name: "organizationService.update (organization 3)",
  right: "ORGANIZATION.EDIT",
  call: (actor) => organizationService.update(actor, ORG, validUpdate),
  untouched: () => expect(repo.updateOrganization).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
});

describe("organizationService.list / get", () => {
  it("lists the actor's campus, limited in SQL by the scope", async () => {
    await organizationService.list(manager);
    expect(repo.listOrganizations).toHaveBeenCalledWith({ sql: "1 = 1", params: [] }, 1);
    const scoped = makeActor({ permissions: [], scoped: { "ORGANIZATION.VIEW": { organizationIds: [3] } } });
    await organizationService.list(scoped);
    const [where] = repo.listOrganizations.mock.calls[1];
    expect(where.sql).toContain("o.id IN (?)");
    expect(where.params).toEqual([3]);
  });

  it("an organization of another campus is not found", async () => {
    repo.getOrganization.mockResolvedValue(org({ campus_id: 2 }));
    await expect(organizationService.get(manager, ORG)).rejects.toMatchObject({ code: "ORGANIZATION_NOT_FOUND" });
    await expect(organizationService.update(manager, ORG, validUpdate)).rejects.toMatchObject({ code: "ORGANIZATION_NOT_FOUND" });
    expect(repo.updateOrganization).not.toHaveBeenCalled();
  });
});

describe("organizationService.update", () => {
  it("renames and audits in the same transaction", async () => {
    await organizationService.update(manager, ORG, { name: "Dental College & Hospital", isActive: true });
    expect(repo.updateOrganization).toHaveBeenCalledWith(ORG, { name: "Dental College & Hospital", isActive: true, updatedBy: manager.id }, TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "UPDATE", entityType: "organizations", summary: "Organization TDC updated" }),
      TX,
    );
  });

  it("refuses a name another organization of the campus already has", async () => {
    repo.findOrganizationByName.mockResolvedValue({ id: 5 });
    await expect(organizationService.update(manager, ORG, { name: "Medical College", isActive: true })).rejects.toMatchObject({ status: 409 });
    expect(repo.updateOrganization).not.toHaveBeenCalled();
  });

  it("refuses to deactivate an organization that still has active departments or designations", async () => {
    repo.countActiveDependents.mockResolvedValue({ departments: 2, designations: 0 });
    await expect(organizationService.update(manager, ORG, { name: "Dental College", isActive: false })).rejects.toMatchObject({ status: 409 });
    expect(repo.updateOrganization).not.toHaveBeenCalled();
  });

  it("also counts active buildings that point at it", async () => {
    repo.countActiveDependents.mockResolvedValue({ departments: 0, designations: 0, buildings: 1 });
    await expect(organizationService.update(manager, ORG, { name: "Dental College", isActive: false })).rejects.toMatchObject({ status: 409 });
  });

  it("deactivates a clear organization and says so in the audit summary", async () => {
    await organizationService.update(manager, ORG, { name: "Dental College", isActive: false });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Organization TDC deactivated" }), TX);
  });

  it("rejects a blank name before touching the database", async () => {
    await expect(organizationService.update(manager, ORG, { name: " ", isActive: true })).rejects.toThrow();
    expect(repo.getOrganization).not.toHaveBeenCalled();
  });
});

describe("organizationService campus", () => {
  it("returns the actor's own campus", async () => {
    expect(await organizationService.getCampus(manager)).toMatchObject({ code: "TMC" });
    expect(repo.getCampus).toHaveBeenCalledWith(1);
  });

  it("is refused to a holder whose right is limited to one organization", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "CAMPUS_PROFILE.VIEW": { organizationIds: [3] }, "CAMPUS_PROFILE.EDIT": { organizationIds: [3] } } });
    await expect(organizationService.getCampus(scoped)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(organizationService.updateCampus(scoped, { name: "X", timezone: "Asia/Kolkata" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.updateCampus).not.toHaveBeenCalled();
  });

  it("is refused without the right", async () => {
    const nobody = makeActor({ permissions: ["CAMPUS_PROFILE.ACCESS"] });
    await expect(organizationService.updateCampus(nobody, { name: "X", timezone: "Asia/Kolkata" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("updates name and time zone and audits both values (no GST registration given: both stay empty)", async () => {
    await organizationService.updateCampus(manager, { name: "Travancore Medicity", timezone: "Asia/Dubai" });
    expect(repo.updateCampus).toHaveBeenCalledWith(1, { name: "Travancore Medicity", timezone: "Asia/Dubai", gstin: null, stateCode: null, updatedBy: manager.id }, TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: "campuses",
        summary: "Campus TMC updated",
        oldValues: { name: "Travancore Medicity Campus", timezone: "Asia/Kolkata", gstin: null, stateCode: null },
        newValues: { name: "Travancore Medicity", timezone: "Asia/Dubai", gstin: null, stateCode: null },
      }),
      TX,
    );
  });

  it("saves the clinic's GSTIN and state code (upper-cased) and audits them in the same transaction", async () => {
    await organizationService.updateCampus(manager, { name: "Travancore Medicity Campus", timezone: "Asia/Kolkata", gstin: "32aabcu9603r1zm", stateCode: "32" });
    expect(repo.updateCampus).toHaveBeenCalledWith(
      1,
      { name: "Travancore Medicity Campus", timezone: "Asia/Kolkata", gstin: "32AABCU9603R1ZM", stateCode: "32", updatedBy: manager.id },
      TX,
    );
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: "campuses", newValues: { name: "Travancore Medicity Campus", timezone: "Asia/Kolkata", gstin: "32AABCU9603R1ZM", stateCode: "32" } }),
      TX,
    );
  });

  it("rejects a bad GSTIN and a state code that does not match the GSTIN, and writes nothing", async () => {
    await expect(organizationService.updateCampus(manager, { name: "X", timezone: "Asia/Kolkata", gstin: "32AABCU9603R1Z" })).rejects.toThrow(/valid 15-character GSTIN/);
    await expect(organizationService.updateCampus(manager, { name: "X", timezone: "Asia/Kolkata", gstin: "32AABCU9603R1ZM", stateCode: "29" })).rejects.toThrow(/must match the GSTIN/);
    expect(repo.updateCampus).not.toHaveBeenCalled();
  });

  it("rejects an invalid time zone", async () => {
    await expect(organizationService.updateCampus(manager, { name: "X", timezone: "Mars/Olympus" })).rejects.toThrow();
    expect(repo.updateCampus).not.toHaveBeenCalled();
  });
});
