import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.5" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/repositories/auditRepository", () => ({
  searchEvents: vi.fn(),
  countEvents: vi.fn(),
  distinctTypes: vi.fn(),
  getEventValues: vi.fn(),
}));

const repo = await import("@/repositories/auditRepository");
const { auditService } = await import("@/services/auditService");
const { auditViewService } = await import("@/features/audit/services/auditViewService");

const reader = makeActor({ id: 3, permissions: ["AUDIT.VIEW"] });
const NOW = new Date("2026-10-27T04:30:00Z");

const ROW = {
  id: 9,
  event_time: new Date("2026-10-27T03:00:00Z"),
  event_type: "LOGIN_FAILED",
  entity_type: "users",
  entity_id: 4,
  summary: "Sign-in failed",
  ip_address: "10.1.1.1",
  actor_user_id: null,
  actor_username: null,
  actor_name: null,
  has_values: 0,
};

beforeEach(() => {
  repo.searchEvents.mockResolvedValue([ROW]);
  repo.countEvents.mockResolvedValue(1);
  repo.distinctTypes.mockResolvedValue({ eventTypes: ["LOGIN_FAILED"], entityTypes: ["users"] });
});

describe("auditViewService.list", () => {
  it("needs AUDIT.VIEW and reads nothing without it, auditing the denial", async () => {
    await expect(auditViewService.list(makeActor({ permissions: ["USER.VIEW"] }), {}, NOW)).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(repo.searchEvents).not.toHaveBeenCalled();
    expect(auditService.recordSafe.mock.calls[0][0]).toMatchObject({ eventType: "PERMISSION_DENIED", summary: "Denied AUDIT.VIEW" });
  });

  it("a right held only for one organization does not open the audit trail", async () => {
    const scoped = makeActor({ scoped: { "AUDIT.VIEW": { organizationIds: [1] } } });
    await expect(auditViewService.list(scoped, {}, NOW)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("always searches a bounded window: the last 7 days by default", async () => {
    const result = await auditViewService.list(reader, {}, NOW);
    const [filters] = repo.searchEvents.mock.calls[0];
    expect(filters.start.toISOString()).toBe("2026-10-20T18:30:00.000Z");
    expect(filters.end.toISOString()).toBe("2026-10-27T18:30:00.000Z");
    expect(result.filters).toMatchObject({ from: "2026-10-21", to: "2026-10-27" });
    expect(result.clamped).toBe(false);
  });

  it("caps a longer range at 90 days and says so", async () => {
    const result = await auditViewService.list(reader, { from: "2020-01-01" }, NOW);
    expect(result.clamped).toBe(true);
    expect(result.filters.from).toBe("2026-07-30");
  });

  it("passes the filters to the query as data and pages 50 at a time", async () => {
    await auditViewService.list(reader, { eventType: "LOGIN_FAILED", entityType: "users", actor: "anu", q: "role", page: "3" }, NOW);
    const [filters, paging] = repo.searchEvents.mock.calls[0];
    expect(filters).toMatchObject({ eventType: "LOGIN_FAILED", entityType: "users", actor: "anu", q: "role" });
    expect(paging).toEqual({ limit: 50, offset: 100 });
    expect(repo.countEvents.mock.calls[0][0]).toMatchObject({ eventType: "LOGIN_FAILED" });
  });

  it("returns plain rows, the filter options and the total", async () => {
    const result = await auditViewService.list(reader, {}, NOW);
    expect(result).toMatchObject({ total: 1, pageSize: 50, page: 1, eventTypes: ["LOGIN_FAILED"], entityTypes: ["users"] });
    expect(result.items[0]).toEqual({
      id: 9,
      time: ROW.event_time,
      eventType: "LOGIN_FAILED",
      entityType: "users",
      entityId: 4,
      summary: "Sign-in failed",
      ipAddress: "10.1.1.1",
      actorId: null,
      actorName: null,
      actorUsername: null,
      hasValues: false,
    });
  });

  it("an invalid filter is ignored rather than failing the page", async () => {
    await expect(auditViewService.list(reader, { from: "nope", eventType: "x; DROP TABLE", page: "abc" }, NOW)).resolves.toMatchObject({ page: 1 });
    expect(repo.searchEvents.mock.calls[0][0].eventType).toBeUndefined();
  });

  it("reading the trail is not itself written to the trail", async () => {
    await auditViewService.list(reader, {}, NOW);
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("auditViewService.detail", () => {
  it("needs AUDIT.VIEW", async () => {
    await expect(auditViewService.detail(makeActor(), 9)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.getEventValues).not.toHaveBeenCalled();
  });

  it("returns the before and after values, whether the driver gave objects or JSON text", async () => {
    repo.getEventValues.mockResolvedValue({ id: 9, event_type: "UPDATE", summary: "User updated", old_values: { email: null }, new_values: '{"email":"a@b.in"}' });
    await expect(auditViewService.detail(reader, "9")).resolves.toEqual({ id: 9, eventType: "UPDATE", summary: "User updated", oldValues: { email: null }, newValues: { email: "a@b.in" } });
    expect(repo.getEventValues).toHaveBeenCalledWith(9);
  });

  it("an entry with no values gives nulls; a missing entry is a 404; a bad id is refused before the query", async () => {
    repo.getEventValues.mockResolvedValueOnce({ id: 9, event_type: "LOGIN_SUCCESS", summary: "x", old_values: null, new_values: null });
    await expect(auditViewService.detail(reader, 9)).resolves.toMatchObject({ oldValues: null, newValues: null });
    repo.getEventValues.mockResolvedValueOnce(null);
    await expect(auditViewService.detail(reader, 99)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    repo.getEventValues.mockClear();
    await expect(auditViewService.detail(reader, "abc")).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.getEventValues).not.toHaveBeenCalled();
  });
});
