import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/request-context", () => ({
  getRequestContext: vi.fn(async () => ({ ip: "10.4.4.4", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36" })),
}));
vi.mock("geoip-lite", () => ({ default: { lookup: vi.fn() } }));
vi.mock("@/features/document/repositories/documentViewRepository", () => ({
  insertView: vi.fn(),
  findRoleNames: vi.fn(async () => ["Administrator"]),
}));

const repo = await import("@/features/document/repositories/documentViewRepository");
const { getRequestContext } = await import("@/lib/auth/request-context");
const { documentViewService } = await import("@/features/document/services/documentViewService");

const actor = makeActor({ id: 7, permissions: ["DOC.DOCUMENT.VIEW"] });
actor.displayName = "Meera Nair";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeEach(() => vi.clearAllMocks());

describe("documentViewService.record", () => {
  it("stores one row with the callers connection and returns five lines, the first carrying the UUID", async () => {
    const { viewUuid, lines } = await documentViewService.record(actor, { id: 41 }, TX, new Date("2026-11-19T04:30:00Z"));
    expect(viewUuid).toMatch(UUID_V4);
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe(`View ${viewUuid}`);
    expect(lines[1]).toBe("Meera Nair · Administrator");
    expect(lines[2]).toMatch(/IST$/);
    expect(lines[3]).toBe("IP 10.4.4.4 · Internal network");
    expect(lines[4]).toMatch(/^Chrome on Windows · /);
    expect(repo.insertView).toHaveBeenCalledTimes(1);
    expect(repo.insertView).toHaveBeenCalledWith(
      expect.objectContaining({ viewUuid, fileId: 41, userId: 7, sessionId: actor.sessionId, roleNames: "Administrator", ip: "10.4.4.4", location: "Internal network" }),
      TX,
    );
  });

  it("every view gets its own UUID", async () => {
    const a = await documentViewService.record(actor, { id: 41 }, TX);
    const b = await documentViewService.record(actor, { id: 41 }, TX);
    expect(a.viewUuid).not.toBe(b.viewUuid);
  });

  it("no line is longer than 120 characters, even for a very long name or user agent", async () => {
    getRequestContext.mockResolvedValueOnce({ ip: "10.4.4.4", userAgent: "Mozilla ".repeat(300) });
    const long = makeActor({ id: 8, permissions: [] });
    long.displayName = "N".repeat(500);
    const { lines } = await documentViewService.record(long, { id: 41 }, TX);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(120);
  });

  it("still renders when the IP is unknown (no trusted proxy)", async () => {
    getRequestContext.mockResolvedValueOnce({ ip: "unknown", userAgent: "" });
    const { lines } = await documentViewService.record(actor, { id: 41 }, TX);
    expect(lines[3]).toBe("IP unknown · Unknown location");
    expect(lines[4]).toMatch(/^Unknown device · /);
  });

  it("a user with no role still gets a name line", async () => {
    repo.findRoleNames.mockResolvedValueOnce([]);
    const { lines } = await documentViewService.record(actor, { id: 41 }, TX);
    expect(lines[1]).toBe("Meera Nair");
  });
});
