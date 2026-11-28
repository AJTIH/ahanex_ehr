import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/profile/repositories/profileRepository", () => ({ getPerson: vi.fn(), getCurrentTerm: vi.fn(), lockPerson: vi.fn() }));
vi.mock("@/features/profile/repositories/relativeRepository", () => ({
  relativeRepository: { list: vi.fn(), getForUpdate: vi.fn(), countActive: vi.fn(), insert: vi.fn(), update: vi.fn(), setActive: vi.fn() },
}));

const { withTransaction } = await import("@/lib/db/transaction");
const { auditService } = await import("@/services/auditService");
const profileRepo = await import("@/features/profile/repositories/profileRepository");
const { relativeRepository: repo } = await import("@/features/profile/repositories/relativeRepository");
const { relativeService } = await import("@/features/profile/services/relativeService");

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";
const T1 = "2026-11-20T09:00:00.000Z";
const T2 = "2026-11-22T10:00:00.123Z";

const editor = makeActor({ permissions: [EDIT] });
const viewer = makeActor({ permissions: [VIEW] });

const input = (patch = {}) => ({ relation: "Mother", name: "Lakshmi Nair", sex: "FEMALE", dateOfBirth: "1960-03-04", approxAge: "", mobile: "9847012345", address: "12 Lake View", mrdNumber: " mrd-1234 ", ...patch });
const updateInput = (patch = {}) => ({ ...input(), expectedUpdatedAt: T1, ...patch });
const stored = (patch = {}) => ({
  id: 9, personId: 70, isActive: true, updatedAt: T1, relation: "Mother", name: "Lakshmi Nair", sex: "FEMALE", dateOfBirth: "1960-03-04", approxAge: null,
  mobile: "9847012345", address: "12 Lake View", mrdNumber: "MRD-1234", mrdVerified: false, ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(repo)) fn.mockReset();
  profileRepo.getPerson.mockResolvedValue({ id: 70, campus_id: 1, full_name: "Asha Nair" });
  profileRepo.getCurrentTerm.mockResolvedValue({ employee_id: 41, organization_id: 3, department_id: 30 });
  profileRepo.lockPerson.mockResolvedValue({ id: 70 });
  repo.list.mockResolvedValue([]);
  repo.countActive.mockResolvedValue(0);
  repo.getForUpdate.mockResolvedValue(stored());
  repo.insert.mockResolvedValue({ id: 9, updatedAt: T2 });
  repo.update.mockResolvedValue(T2);
  repo.setActive.mockResolvedValue(T2);
});

const noWrites = () => {
  expect(repo.insert).not.toHaveBeenCalled();
  expect(repo.update).not.toHaveBeenCalled();
  expect(repo.setActive).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};
const auditArg = () => auditService.record.mock.calls[0][0];

authorizationCases({
  name: "relativeService.list (person 70, term in organization 3 / department 30)",
  right: VIEW,
  call: (actor) => relativeService.list(actor, 70),
  untouched: () => expect(repo.list).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "relativeService.add",
  right: EDIT,
  call: (actor) => relativeService.add(actor, 70, input()),
  untouched: noWrites,
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "relativeService.update",
  right: EDIT,
  call: (actor) => relativeService.update(actor, 70, 9, updateInput({ name: "Other Name" })),
  untouched: noWrites,
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "relativeService.deactivate",
  right: EDIT,
  call: (actor) => relativeService.deactivate(actor, 70, 9, { expectedUpdatedAt: T1 }),
  untouched: noWrites,
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});

describe("relativeService.list", () => {
  it("returns the rows of the person on the transaction connection, active only by default", async () => {
    repo.list.mockResolvedValue([stored()]);
    expect(await relativeService.list(viewer, 70)).toEqual([stored()]);
    expect(repo.list).toHaveBeenCalledWith(70, { includeInactive: false }, TX);
  });
  it("can include removed rows", async () => {
    await relativeService.list(viewer, 70, { includeInactive: true });
    expect(repo.list).toHaveBeenCalledWith(70, { includeInactive: true }, TX);
  });
});

describe("relativeService.add", () => {
  it("normalises the MRD number, locks the person, inserts and audits the row id with field NAMES only", async () => {
    const result = await relativeService.add(editor, 70, input());
    expect(result).toEqual({ id: 9, updatedAt: T2 });
    expect(profileRepo.lockPerson).toHaveBeenCalledWith(70, TX);
    expect(repo.insert).toHaveBeenCalledWith(70, expect.objectContaining({ mrdNumber: "MRD-1234", name: "Lakshmi Nair", dateOfBirth: "1960-03-04", approxAge: null }), 10, TX, {});
    expect(profileRepo.lockPerson.mock.invocationCallOrder[0]).toBeLessThan(repo.countActive.mock.invocationCallOrder[0]);
    expect(auditArg()).toMatchObject({ entityType: "person_relatives", entityId: 9, eventType: "CREATE" });
  });

  it("the audit row never contains the name, MRD number, mobile or address", async () => {
    await relativeService.add(editor, 70, input());
    const text = JSON.stringify(auditArg());
    for (const secret of ["Lakshmi", "MRD-1234", "9847012345", "Lake View"]) expect(text).not.toContain(secret);
    expect(auditArg().newValues.changed).toEqual(expect.arrayContaining(["name", "mrdNumber", "mobile", "address"]));
  });

  it("a duplicate MRD number is a conflict that names no personal data, and nothing is audited", async () => {
    repo.insert.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(relativeService.add(editor, 70, input())).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: "This MRD number is already listed for this person." });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("the 101st active row is refused", async () => {
    repo.countActive.mockResolvedValue(100);
    await expect(relativeService.add(editor, 70, input())).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    noWrites();
  });

  it("a missing MRD number is refused before any transaction", async () => {
    await expect(relativeService.add(editor, 70, input({ mrdNumber: "  " }))).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it("a deadlock or lock timeout is the same conflict as a stale row", async () => {
    for (const code of ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"]) {
      repo.insert.mockRejectedValueOnce(Object.assign(new Error("lock"), { code }));
      await expect(relativeService.add(editor, 70, input())).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    }
  });
});

describe("relativeService.update", () => {
  it("saves a change with the row's token, returns the new token and audits the changed field NAME", async () => {
    const result = await relativeService.update(editor, 70, 9, updateInput({ name: "Lakshmi K Nair" }));
    expect(result).toEqual({ id: 9, updatedAt: T2 });
    expect(repo.getForUpdate).toHaveBeenCalledWith(70, 9, TX);
    expect(repo.update).toHaveBeenCalledWith(70, 9, expect.objectContaining({ name: "Lakshmi K Nair" }), T1, 10, TX, {});
    expect(auditArg()).toMatchObject({ entityType: "person_relatives", entityId: 9, eventType: "UPDATE", newValues: { personId: 70, changed: ["name"] } });
    expect(JSON.stringify(auditArg())).not.toContain("Lakshmi");
  });

  it("the same values write nothing and record no audit (the token stays)", async () => {
    expect(await relativeService.update(editor, 70, 9, updateInput())).toEqual({ id: 9, updatedAt: T1 });
    noWrites();
  });

  it("a stale token is refused with no write and no audit", async () => {
    repo.getForUpdate.mockResolvedValue(stored({ updatedAt: T2 }));
    await expect(relativeService.update(editor, 70, 9, updateInput({ name: "X Y" }))).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: "This entry was changed by someone else. Reload and try again." });
    noWrites();
  });

  it("a forged id (a row of ANOTHER person) is not found: nothing is written even though the actor may edit this person", async () => {
    repo.getForUpdate.mockResolvedValue(null);
    await expect(relativeService.update(editor, 70, 4444, updateInput({ name: "X Y" }))).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    expect(repo.getForUpdate).toHaveBeenCalledWith(70, 4444, TX);
    noWrites();
  });

  it("a removed row cannot be edited until it is brought back", async () => {
    repo.getForUpdate.mockResolvedValue(stored({ isActive: false }));
    await expect(relativeService.update(editor, 70, 9, updateInput({ name: "X Y" }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    noWrites();
  });

  it("a duplicate MRD number on edit is the same conflict", async () => {
    repo.update.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(relativeService.update(editor, 70, 9, updateInput({ mrdNumber: "MRD-9999" }))).rejects.toMatchObject({ message: "This MRD number is already listed for this person." });
  });

  it("a malformed id or a missing token is refused before any transaction", async () => {
    await expect(relativeService.update(editor, 70, "5abc", updateInput())).rejects.toMatchObject({ name: "ZodError" });
    await expect(relativeService.update(editor, 70, 9, { ...input(), expectedUpdatedAt: undefined })).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
  });
});

describe("relativeService.deactivate / reactivate", () => {
  it("removing sets the row inactive with the token and audits only 'isActive'", async () => {
    expect(await relativeService.deactivate(editor, 70, 9, { expectedUpdatedAt: T1 })).toEqual({ id: 9, updatedAt: T2 });
    expect(repo.setActive).toHaveBeenCalledWith(70, 9, false, T1, 10, TX);
    expect(auditArg()).toMatchObject({ entityType: "person_relatives", entityId: 9, newValues: { personId: 70, changed: ["isActive"] } });
  });

  it("removing a row of another person (forged id) is not found; a stale token is refused", async () => {
    repo.getForUpdate.mockResolvedValue(null);
    await expect(relativeService.deactivate(editor, 70, 4444, { expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    repo.getForUpdate.mockResolvedValue(stored({ updatedAt: T2 }));
    await expect(relativeService.deactivate(editor, 70, 9, { expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "CONFLICT" });
    noWrites();
  });

  it("removing an already removed row changes nothing", async () => {
    repo.getForUpdate.mockResolvedValue(stored({ isActive: false }));
    await relativeService.deactivate(editor, 70, 9, { expectedUpdatedAt: T1 });
    noWrites();
  });

  it("restoring brings it back and respects the 100-row bound", async () => {
    repo.getForUpdate.mockResolvedValue(stored({ isActive: false }));
    await relativeService.reactivate(editor, 70, 9, { expectedUpdatedAt: T1 });
    expect(repo.setActive).toHaveBeenCalledWith(70, 9, true, T1, 10, TX);
    vi.clearAllMocks();
    repo.getForUpdate.mockResolvedValue(stored({ isActive: false }));
    repo.countActive.mockResolvedValue(100);
    await expect(relativeService.reactivate(editor, 70, 9, { expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.setActive).not.toHaveBeenCalled();
  });
});
