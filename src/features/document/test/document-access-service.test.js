import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.6" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/document/repositories/documentAccessRepository", () => ({
  findRights: vi.fn(),
  listUsersWithRights: vi.fn(),
  countUsersWithRights: vi.fn(),
  userInCampus: vi.fn(async () => true),
  upsertRights: vi.fn(),
}));

const repo = await import("@/features/document/repositories/documentAccessRepository");
const { auditService } = await import("@/services/auditService");
const { documentAccessService } = await import("@/features/document/services/documentAccessService");

const row = (patch = {}) => ({ can_view: 0, can_print: 0, can_download: 0, can_send_email: 0, can_send_whatsapp: 0, ...patch });
const none = { canView: false, canPrint: false, canDownload: false, canSendEmail: false, canSendWhatsapp: false };
const manager = makeActor({ id: 4, permissions: ["DOC.RIGHTS.ACCESS", "DOC.RIGHTS.MANAGE"] }); // not an administrator role
const admin = makeActor({ id: 1, permissions: ["DOC.RIGHTS.ACCESS", "DOC.RIGHTS.MANAGE"], campusWideRoleCodes: ["ADMIN"] });
const reader = makeActor({ id: 8, permissions: ["DOC.DOCUMENT.VIEW"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.findRights.mockResolvedValue(null);
  repo.userInCampus.mockResolvedValue(true);
});

describe("assertFileRight", () => {
  it("everything is off for a user without a row", async () => {
    for (const right of ["view", "print", "download", "sendEmail", "sendWhatsapp"]) {
      await expect(documentAccessService.assertFileRight(reader, right)).rejects.toMatchObject({ status: 403 });
    }
  });

  it("allows exactly the rights that are on", async () => {
    repo.findRights.mockResolvedValue(row({ can_view: 1, can_download: 1 }));
    await expect(documentAccessService.assertFileRight(reader, "view")).resolves.toBeUndefined();
    await expect(documentAccessService.assertFileRight(reader, "download")).resolves.toBeUndefined();
    await expect(documentAccessService.assertFileRight(reader, "print")).rejects.toMatchObject({ status: 403 });
    await expect(documentAccessService.assertFileRight(reader, "sendWhatsapp")).rejects.toMatchObject({ status: 403 });
  });

  it("Administrators hold view, print, download and e-mail implicitly, but never WhatsApp without the switch", async () => {
    for (const right of ["view", "print", "download", "sendEmail"]) {
      await expect(documentAccessService.assertFileRight(admin, right)).resolves.toBeUndefined();
    }
    await expect(documentAccessService.assertFileRight(admin, "sendWhatsapp")).rejects.toMatchObject({ status: 403 });
  });

  it("rejects an unknown right name instead of allowing it", async () => {
    await expect(documentAccessService.assertFileRight(admin, "delete")).rejects.toThrow(/Unknown document right/);
  });
});

describe("saveRights", () => {
  it("refuses an actor without DOC.RIGHTS.MANAGE", async () => {
    await expect(documentAccessService.saveRights(reader, 9, { ...none, canView: true })).rejects.toMatchObject({ status: 403 });
    expect(repo.upsertRights).not.toHaveBeenCalled();
  });

  it("refuses a user who is not in the actor's campus", async () => {
    repo.userInCampus.mockResolvedValue(false);
    await expect(documentAccessService.saveRights(manager, 9, { ...none, canView: true })).rejects.toMatchObject({ status: 404 });
  });

  it("saves and audits only what changed, in one transaction", async () => {
    repo.findRights.mockResolvedValue(row({ can_view: 1 }));
    await expect(documentAccessService.saveRights(manager, 9, { ...none, canView: true, canDownload: true })).resolves.toEqual({ changed: ["canDownload"] });
    expect(repo.upsertRights).toHaveBeenCalledWith({ userId: 9, rights: { ...none, canView: true, canDownload: true }, updatedBy: 4 }, TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "DOC_RIGHTS_UPDATED", entityId: 9, oldValues: { canDownload: false }, newValues: { canDownload: true } }),
      TX,
    );
  });

  it("a rights manager who is not an administrator cannot switch WhatsApp on or off", async () => {
    await expect(documentAccessService.saveRights(manager, 9, { ...none, canSendWhatsapp: true })).rejects.toMatchObject({ status: 403 });
    repo.findRights.mockResolvedValue(row({ can_send_whatsapp: 1 }));
    await expect(documentAccessService.saveRights(manager, 9, { ...none })).rejects.toMatchObject({ status: 403 });
    expect(repo.upsertRights).not.toHaveBeenCalled();
  });

  it("an Administrator can allow WhatsApp for a user", async () => {
    await expect(documentAccessService.saveRights(admin, 9, { ...none, canSendWhatsapp: true })).resolves.toEqual({ changed: ["canSendWhatsapp"] });
  });

  it("a manager can still change other rights while WhatsApp stays as it is", async () => {
    repo.findRights.mockResolvedValue(row({ can_send_whatsapp: 1 }));
    await expect(documentAccessService.saveRights(manager, 9, { ...none, canSendWhatsapp: true, canView: true })).resolves.toEqual({ changed: ["canView"] });
  });

  it("does nothing and writes no audit row when nothing changed", async () => {
    await expect(documentAccessService.saveRights(manager, 9, none)).resolves.toEqual({ changed: [] });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("rejects a non-boolean right", async () => {
    await expect(documentAccessService.saveRights(manager, 9, { ...none, canView: "yes" })).rejects.toThrow();
  });
});
