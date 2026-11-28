import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.6" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/session/repositories/sessionAdminRepository", () => ({ listLive: vi.fn(), countLive: vi.fn(), getLive: vi.fn() }));
vi.mock("@/features/auth/repositories/sessionRepository", () => ({ revokeById: vi.fn() }));

const repo = await import("@/features/session/repositories/sessionAdminRepository");
const sessions = await import("@/features/auth/repositories/sessionRepository");
const { auditService } = await import("@/services/auditService");
const { sessionAdminService } = await import("@/features/session/services/sessionAdminService");

const admin = makeActor({ id: 1, permissions: ["SESSION.VIEW", "SESSION.REVOKE"] }); // sessionId 501
const viewerOnly = makeActor({ id: 2, permissions: ["SESSION.VIEW"] });

const ROW = {
  id: 77,
  user_id: 8,
  username: "nurse.anu",
  display_name: "Anu Thomas",
  ip_address: "10.2.2.2",
  user_agent: "Chrome",
  created_at: new Date("2026-10-27T01:00:00Z"),
  last_seen_at: new Date("2026-10-27T03:00:00Z"),
  mfa_verified_at: null,
};

beforeEach(() => {
  repo.listLive.mockResolvedValue([ROW, { ...ROW, id: 501, user_id: 1, username: "admin" }]);
  repo.countLive.mockResolvedValue(2);
  repo.getLive.mockResolvedValue({ id: 77, user_id: 8, username: "nurse.anu" });
});

describe("sessionAdminService.list", () => {
  it("needs SESSION.VIEW", async () => {
    await expect(sessionAdminService.list(makeActor({ permissions: ["USER.VIEW"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listLive).not.toHaveBeenCalled();
  });

  it("returns plain rows, marks the administrator's own session, and pages 50 at a time", async () => {
    const result = await sessionAdminService.list(admin, { q: " anu ", page: "2" });
    expect(repo.listLive).toHaveBeenCalledWith({ search: "anu", limit: 50, offset: 50 });
    expect(repo.countLive).toHaveBeenCalledWith({ search: "anu" });
    expect(result).toMatchObject({ q: "anu", page: 2, pageSize: 50, total: 2 });
    expect(result.items[0]).toMatchObject({ id: 77, username: "nurse.anu", displayName: "Anu Thomas", ipAddress: "10.2.2.2", isCurrent: false });
    expect(result.items[1]).toMatchObject({ id: 501, isCurrent: true });
  });

  it("never returns a token or its hash", async () => {
    repo.listLive.mockResolvedValue([{ ...ROW, token_hash: "secret" }]);
    expect(JSON.stringify(await sessionAdminService.list(admin))).not.toMatch(/token|secret/);
  });
});

describe("sessionAdminService.revoke", () => {
  it("needs SESSION.REVOKE: viewing alone cannot end a session", async () => {
    await expect(sessionAdminService.revoke(viewerOnly, 77)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(sessions.revokeById).not.toHaveBeenCalled();
  });

  it("ends the session and writes the audit row in the same transaction", async () => {
    await sessionAdminService.revoke(admin, "77");
    expect(sessions.revokeById).toHaveBeenCalledWith(77, "ADMIN", TX);
    const [entry, conn] = auditService.record.mock.calls[0];
    expect(conn).toBe(TX);
    expect(entry).toMatchObject({ actorUserId: 1, eventType: "SESSION_REVOKED", entityType: "user_sessions", entityId: 77, summary: "Session of nurse.anu ended by an administrator" });
  });

  it("refuses the administrator's own session (that is Sign out)", async () => {
    await expect(sessionAdminService.revoke(admin, 501)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/Sign out/) });
    expect(sessions.revokeById).not.toHaveBeenCalled();
  });

  it("a session that already ended or expired is a 404, and nothing is written", async () => {
    repo.getLive.mockResolvedValue(null);
    await expect(sessionAdminService.revoke(admin, 77)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    expect(sessions.revokeById).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("a right held only for one organization cannot end sessions", async () => {
    const scoped = makeActor({ scoped: { "SESSION.REVOKE": { organizationIds: [1] } } });
    await expect(sessionAdminService.revoke(scoped, 77)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects an id that is not a positive whole number before any query", async () => {
    for (const bad of ["abc", -1, 0, 1.5]) await expect(sessionAdminService.revoke(admin, bad)).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.getLive).not.toHaveBeenCalled();
  });
});
