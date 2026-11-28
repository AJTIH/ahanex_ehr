import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.6" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/document/repositories/documentAccessRepository", () => ({
  findRights: vi.fn(),
  findDocument: vi.fn(),
  findDocumentIdOfFile: vi.fn(),
  findUserByUsername: vi.fn(),
  insertGrant: vi.fn(async () => 31),
  findGrant: vi.fn(),
  revokeGrant: vi.fn(async () => true),
  listGrants: vi.fn(async () => []),
  consumeGrant: vi.fn(),
}));

const repo = await import("@/features/document/repositories/documentAccessRepository");
const { auditService } = await import("@/services/auditService");
const { documentAccessService } = await import("@/features/document/services/documentAccessService");

const manager = makeActor({ id: 4, permissions: ["DOC.RIGHTS.ACCESS", "DOC.RIGHTS.MANAGE"] });
const admin = makeActor({ id: 1, permissions: ["DOC.RIGHTS.ACCESS", "DOC.RIGHTS.MANAGE"], campusWideRoleCodes: ["ADMIN"] });
const reader = makeActor({ id: 8, permissions: ["DOC.DOCUMENT.VIEW"] });
const secureDoc = { id: 5, campus_id: 1, is_secure: 1, document_no: "DOC-0005" };
const soon = () => new Date(Date.now() + 3600 * 1000).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  repo.findDocument.mockResolvedValue(secureDoc);
  repo.findUserByUsername.mockResolvedValue({ id: 9, username: "meera", display_name: "Meera" });
  repo.insertGrant.mockResolvedValue(31);
  repo.revokeGrant.mockResolvedValue(true);
});

describe("grant", () => {
  it("a ONCE grant is stored without an end time and audited in the same transaction", async () => {
    await expect(documentAccessService.grant(manager, { documentId: 5, username: "meera", mode: "ONCE" })).resolves.toEqual({ id: 31 });
    expect(repo.insertGrant).toHaveBeenCalledWith({ documentId: 5, userId: 9, mode: "ONCE", expiresAt: null, grantedBy: 4 }, TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "DOC_GRANT_CREATED", entityType: "document_access_grants", entityId: 31 }),
      TX,
    );
  });

  it("an UNTIL grant needs a future end time, at most a year away", async () => {
    await expect(documentAccessService.grant(manager, { documentId: 5, username: "meera", mode: "UNTIL" })).rejects.toThrow();
    await expect(documentAccessService.grant(manager, { documentId: 5, username: "meera", mode: "UNTIL", expiresAt: "2020-01-01T00:00:00Z" })).rejects.toThrow();
    await expect(documentAccessService.grant(manager, { documentId: 5, username: "meera", mode: "UNTIL", expiresAt: "2999-01-01T00:00:00Z" })).rejects.toThrow();
    await expect(documentAccessService.grant(manager, { documentId: 5, username: "meera", mode: "UNTIL", expiresAt: soon() })).resolves.toEqual({ id: 31 });
  });

  it("refuses without DOC.RIGHTS.MANAGE, for a document of another campus, and for a document that is not secure", async () => {
    await expect(documentAccessService.grant(reader, { documentId: 5, username: "meera", mode: "ONCE" })).rejects.toMatchObject({ status: 403 });
    repo.findDocument.mockResolvedValueOnce({ ...secureDoc, campus_id: 2 });
    await expect(documentAccessService.grant(manager, { documentId: 5, username: "meera", mode: "ONCE" })).rejects.toMatchObject({ status: 404 });
    repo.findDocument.mockResolvedValueOnce({ ...secureDoc, is_secure: 0 });
    await expect(documentAccessService.grant(manager, { documentId: 5, username: "meera", mode: "ONCE" })).rejects.toMatchObject({ status: 400 });
    expect(repo.insertGrant).not.toHaveBeenCalled();
  });

  it("refuses an unknown username", async () => {
    repo.findUserByUsername.mockResolvedValue(null);
    await expect(documentAccessService.grant(manager, { documentId: 5, username: "nobody", mode: "ONCE" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("revoke", () => {
  it("stamps the grant and audits it; a second revoke is a conflict", async () => {
    repo.findGrant.mockResolvedValue({ id: 31, document_id: 5, user_id: 9 });
    await expect(documentAccessService.revoke(manager, 31)).resolves.toEqual({ ok: true });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "DOC_GRANT_REVOKED" }), TX);
    repo.revokeGrant.mockResolvedValueOnce(false);
    await expect(documentAccessService.revoke(manager, 31)).rejects.toMatchObject({ status: 409 });
  });

  it("refuses a grant on a document of another campus", async () => {
    repo.findGrant.mockResolvedValue({ id: 31, document_id: 5, user_id: 9 });
    repo.findDocument.mockResolvedValue({ ...secureDoc, campus_id: 2 });
    await expect(documentAccessService.revoke(manager, 31)).rejects.toMatchObject({ status: 404 });
    expect(repo.revokeGrant).not.toHaveBeenCalled();
  });
});

describe("consumeGrantForFile (called by the file engine when a secure file is opened)", () => {
  it("a live grant passes and is consumed in the callers transaction", async () => {
    repo.findDocumentIdOfFile.mockResolvedValue(5);
    repo.consumeGrant.mockResolvedValue(true);
    await expect(documentAccessService.consumeGrantForFile(reader, 41, TX)).resolves.toBeUndefined();
    expect(repo.consumeGrant).toHaveBeenCalledWith({ documentId: 5, userId: 8 }, TX);
  });

  it("no live grant (none, used, expired or revoked) refuses", async () => {
    repo.findDocumentIdOfFile.mockResolvedValue(5);
    repo.consumeGrant.mockResolvedValue(false);
    await expect(documentAccessService.consumeGrantForFile(reader, 41, TX)).rejects.toMatchObject({ status: 403 });
  });

  it("a file that belongs to no document is refused, not allowed", async () => {
    repo.findDocumentIdOfFile.mockResolvedValue(null);
    await expect(documentAccessService.consumeGrantForFile(reader, 41, TX)).rejects.toMatchObject({ status: 403 });
    expect(repo.consumeGrant).not.toHaveBeenCalled();
  });

  it("Administrators need no grant and consume nothing", async () => {
    await expect(documentAccessService.consumeGrantForFile(admin, 41, TX)).resolves.toBeUndefined();
    expect(repo.consumeGrant).not.toHaveBeenCalled();
  });
});
