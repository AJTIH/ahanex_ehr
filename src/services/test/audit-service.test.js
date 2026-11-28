import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/repositories/auditRepository", () => ({ insertAuditEvent: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }));

const { insertAuditEvent } = await import("@/repositories/auditRepository");
const { logger } = await import("@/lib/logger");
const { auditService } = await import("@/services/auditService");

describe("auditService", () => {
  beforeEach(() => insertAuditEvent.mockResolvedValue(undefined));

  it("writes in the caller's transaction connection", async () => {
    const conn = { id: "tx" };
    await auditService.record({ eventType: "UPDATE", entityType: "roles" }, conn);
    expect(insertAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: "UPDATE" }), conn);
  });

  it("never stores secrets in old/new values", async () => {
    await auditService.record({
      eventType: "UPDATE",
      oldValues: { name: "A", password: "x", passwordHash: "h", resetToken: "t", apiSecret: "s" },
      newValues: { name: "B", cookie: "c", authorization: "Bearer z" },
    });
    const [entry] = insertAuditEvent.mock.calls[0];
    expect(entry.oldValues).toEqual({ name: "A" });
    expect(entry.newValues).toEqual({ name: "B" });
  });

  it("recordSafe logs instead of throwing when the audit write fails", async () => {
    insertAuditEvent.mockRejectedValueOnce(new Error("db down"));
    await expect(auditService.recordSafe({ eventType: "LOGIN_FAILED" })).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith("Audit write failed", expect.objectContaining({ eventType: "LOGIN_FAILED" }));
  });
});
