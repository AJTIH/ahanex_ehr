import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/features/profile/repositories/profileRepository", () => ({ getPerson: vi.fn(), getCurrentTerm: vi.fn(), listRecentChanges: vi.fn() }));

const { withTransaction } = await import("@/lib/db/transaction");
const repo = await import("@/features/profile/repositories/profileRepository");
const { profileActivityService } = await import("@/features/profile/services/profileActivityService");

const VIEW = "HR.PROFILE.VIEW";
const SENSITIVE = "HR.SENSITIVE.VIEW";

beforeEach(() => {
  vi.clearAllMocks();
  repo.getPerson.mockResolvedValue({ id: 70, campus_id: 1, full_name: "Asha Nair" });
  repo.getCurrentTerm.mockResolvedValue({ employee_id: 41, organization_id: 3, department_id: 30 });
  repo.listRecentChanges.mockResolvedValue([{ id: 1, summary: "Profile: personal details saved", at: "2026-11-22T10:00:00.000Z", actor: "Anu" }]);
});

authorizationCases({
  name: "profileActivityService.recentChanges (person 70, term in organization 3 / department 30)",
  right: VIEW,
  call: (actor) => profileActivityService.recentChanges(actor, 70),
  untouched: () => expect(repo.listRecentChanges).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});

describe("profileActivityService.recentChanges", () => {
  it("returns the changes of this person, read on the transaction connection", async () => {
    const viewer = makeActor({ permissions: [VIEW] });
    const result = await profileActivityService.recentChanges(viewer, 70, { limit: 5 });
    expect(result).toHaveLength(1);
    expect(repo.listRecentChanges).toHaveBeenCalledWith(70, { includeSensitive: false, limit: 5 }, TX);
  });

  describe("statutory and bank changes are listed only with BOTH sensitive keys for this person", () => {
    const cases = [
      ["no keys", makeActor({ permissions: [VIEW] }), false],
      ["the role right without the switch", makeActor({ permissions: [VIEW, SENSITIVE], sensitiveAccess: false }), false],
      ["the switch without the role right", makeActor({ permissions: [VIEW], sensitiveAccess: true }), false],
      ["the role right for another organization", makeActor({ permissions: [VIEW], sensitiveAccess: true, scoped: { [SENSITIVE]: { organizationIds: [9] } } }), false],
      ["both keys, campus-wide", makeActor({ permissions: [VIEW, SENSITIVE], sensitiveAccess: true }), true],
      ["both keys, for the person's organization", makeActor({ permissions: [VIEW], sensitiveAccess: true, scoped: { [SENSITIVE]: { organizationIds: [3] } } }), true],
    ];
    it.each(cases)("%s", async (_name, actor, expected) => {
      await profileActivityService.recentChanges(actor, 70);
      expect(repo.listRecentChanges.mock.calls[0][1].includeSensitive).toBe(expected);
    });

    it("a person with no term: only a campus-wide sensitive right counts", async () => {
      repo.getCurrentTerm.mockResolvedValue(null);
      const scopedOnly = makeActor({ permissions: [], sensitiveAccess: true, scoped: { [VIEW]: { organizationIds: [3] }, [SENSITIVE]: { organizationIds: [3] } } });
      // a scoped VIEW right cannot see a person with no term at all, so this is refused before any read
      await expect(profileActivityService.recentChanges(scopedOnly, 70)).rejects.toMatchObject({ code: "FORBIDDEN" });
      repo.listRecentChanges.mockClear();
      await profileActivityService.recentChanges(makeActor({ permissions: [VIEW, SENSITIVE], sensitiveAccess: true }), 70);
      expect(repo.listRecentChanges.mock.calls[0][1].includeSensitive).toBe(true);
    });
  });

  it("a malformed person id is refused before any transaction", async () => {
    await expect(profileActivityService.recentChanges(makeActor({ permissions: [VIEW] }), "5abc")).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
  });
});
