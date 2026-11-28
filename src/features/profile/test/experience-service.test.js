import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/profile/repositories/profileRepository", () => ({ getPerson: vi.fn(), getCurrentTerm: vi.fn(), lockPerson: vi.fn() }));
vi.mock("@/features/profile/repositories/experienceRepository", () => ({
  experienceRepository: { list: vi.fn(), getForUpdate: vi.fn(), countActive: vi.fn(), insert: vi.fn(), update: vi.fn(), setActive: vi.fn() },
}));

const { auditService } = await import("@/services/auditService");
const profileRepo = await import("@/features/profile/repositories/profileRepository");
const { experienceRepository: repo } = await import("@/features/profile/repositories/experienceRepository");
const { experienceService } = await import("@/features/profile/services/experienceService");

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";
const T1 = "2026-11-20T09:00:00.000Z";
const T2 = "2026-11-22T10:00:00.123Z";
const editor = makeActor({ permissions: [EDIT] });

const input = (patch = {}) => ({ institution: "City Hospital", isOwnHospital: false, designation: "Staff nurse", fromOn: "2020-01-01", toOn: "2021-07-01", ...patch });
const stored = (patch = {}) => ({ id: 9, personId: 70, isActive: true, updatedAt: T1, institution: "City Hospital", isOwnHospital: false, designation: "Staff nurse", fromOn: "2020-01-01", toOn: "2021-07-01", totalYears: 1.5, ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(repo)) fn.mockReset();
  repo.list.mockResolvedValue([]);
  repo.countActive.mockResolvedValue(0);
  repo.getForUpdate.mockResolvedValue(stored());
  repo.insert.mockResolvedValue({ id: 9, updatedAt: T2 });
  repo.update.mockResolvedValue(T2);
  repo.setActive.mockResolvedValue(T2);
  profileRepo.getPerson.mockResolvedValue({ id: 70, campus_id: 1, full_name: "Asha Nair" });
  profileRepo.getCurrentTerm.mockResolvedValue({ employee_id: 41, organization_id: 3, department_id: 30 });
  profileRepo.lockPerson.mockResolvedValue({ id: 70 });
});

authorizationCases({
  name: "experienceService.list",
  right: VIEW,
  call: (actor) => experienceService.list(actor, 70),
  untouched: () => expect(repo.list).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "experienceService.add",
  right: EDIT,
  call: (actor) => experienceService.add(actor, 70, input()),
  untouched: () => expect(repo.insert).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});

describe("experienceService", () => {
  it("computes total years on the server from the two dates (2020-01-01 to 2021-07-01 = 1.5)", async () => {
    await experienceService.add(editor, 70, input());
    expect(repo.insert).toHaveBeenCalledWith(70, expect.objectContaining({ institution: "City Hospital", fromOn: "2020-01-01", toOn: "2021-07-01" }), 10, TX, { total_years: 1.5 });
  });

  it("a total sent by the client is ignored; a present-day row (no end date) has no total", async () => {
    await experienceService.add(editor, 70, { ...input({ toOn: "" }), totalYears: 40, salary: 1 });
    const [, data, , , extra] = repo.insert.mock.calls[0];
    expect(extra).toEqual({ total_years: null });
    expect(data).not.toHaveProperty("totalYears");
    expect(data).not.toHaveProperty("salary");
  });

  it("an end before the start is refused before any transaction", async () => {
    await expect(experienceService.add(editor, 70, input({ fromOn: "2021-07-01", toOn: "2020-01-01" }))).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it("changing the dates recomputes the total and audits the field names only", async () => {
    await experienceService.update(editor, 70, 9, { ...input({ toOn: "2022-01-01" }), expectedUpdatedAt: T1 });
    expect(repo.update).toHaveBeenCalledWith(70, 9, expect.objectContaining({ toOn: "2022-01-01" }), T1, 10, TX, { total_years: 2 });
    const entry = auditService.record.mock.calls[0][0];
    expect(entry).toMatchObject({ entityType: "person_experience", entityId: 9, newValues: { personId: 70, changed: ["toOn"] } });
    expect(JSON.stringify(entry)).not.toContain("City Hospital");
  });

  it("a stale save, a forged id, the 101st row and an unchanged save", async () => {
    repo.getForUpdate.mockResolvedValue(stored({ updatedAt: T2 }));
    await expect(experienceService.update(editor, 70, 9, { ...input({ designation: "Lead" }), expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "CONFLICT" });
    repo.getForUpdate.mockResolvedValue(null);
    await expect(experienceService.update(editor, 70, 4444, { ...input({ designation: "Lead" }), expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    repo.getForUpdate.mockResolvedValue(stored());
    expect(await experienceService.update(editor, 70, 9, { ...input(), expectedUpdatedAt: T1 })).toEqual({ id: 9, updatedAt: T1 });
    repo.countActive.mockResolvedValue(100);
    await expect(experienceService.add(editor, 70, input())).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.update).not.toHaveBeenCalled();
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it("removing uses the row token", async () => {
    await experienceService.deactivate(editor, 70, 9, { expectedUpdatedAt: T1 });
    expect(repo.setActive).toHaveBeenCalledWith(70, 9, false, T1, 10, TX);
  });
});
