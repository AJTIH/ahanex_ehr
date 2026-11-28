import { beforeEach, vi, expect } from "vitest";
import { TX, fakeWithTransaction } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.6" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/session/repositories/sessionAdminRepository", () => ({ listLive: vi.fn(), countLive: vi.fn(), getLive: vi.fn() }));
vi.mock("@/features/auth/repositories/sessionRepository", () => ({ revokeById: vi.fn() }));

const repo = await import("@/features/session/repositories/sessionAdminRepository");
const sessions = await import("@/features/auth/repositories/sessionRepository");
const { sessionAdminService } = await import("@/features/session/services/sessionAdminService");

beforeEach(() => {
  repo.listLive.mockResolvedValue([]);
  repo.countLive.mockResolvedValue(0);
  repo.getLive.mockResolvedValue({ id: 77, user_id: 8, username: "nurse.anu" });
  sessions.revokeById.mockResolvedValue(undefined);
});

authorizationCases({
  name: "sessionAdminService.list",
  right: "SESSION.VIEW",
  call: (actor) => sessionAdminService.list(actor),
  untouched: () => expect(repo.listLive).not.toHaveBeenCalled(),
});

authorizationCases({
  name: "sessionAdminService.revoke",
  right: "SESSION.REVOKE",
  call: (actor) => sessionAdminService.revoke(actor, 77),
  untouched: () => {
    expect(repo.getLive).not.toHaveBeenCalled();
    expect(sessions.revokeById).not.toHaveBeenCalled();
  },
  extraAllowed: () => expect(sessions.revokeById).toHaveBeenCalledWith(77, "ADMIN", TX),
});
