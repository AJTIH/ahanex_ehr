import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/auth/repositories/appSettingsRepository", () => ({ getSetting: vi.fn(), upsertSetting: vi.fn() }));

const repo = await import("@/features/auth/repositories/appSettingsRepository");
const { auditService } = await import("@/services/auditService");
const { appSettingsService } = await import("@/features/auth/services/appSettingsService");

const admin = makeActor({ id: 3, permissions: ["SECURITY.ACCESS", "SECURITY.MANAGE"] });
const viewer = makeActor({ id: 4, permissions: ["SECURITY.ACCESS"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getSetting.mockResolvedValue(null);
  appSettingsService.invalidateCache();
});

describe("reading", () => {
  it("defaults to 15 minutes when nothing is saved", async () => {
    expect(await appSettingsService.getDocUnlockMinutes()).toBe(15);
  });

  it("treats an unknown stored value as 15 rather than failing", async () => {
    repo.getSetting.mockResolvedValue("garbage");
    expect(await appSettingsService.getDocUnlockMinutes()).toBe(15);
  });

  it("no longer has a sign-in two-factor mode (it is a per-user switch now)", () => {
    expect(appSettingsService.getMfaMode).toBeUndefined();
    expect(appSettingsService.saveMfaMode).toBeUndefined();
  });
});

describe("saveDocUnlockMinutes", () => {
  it("refuses an actor without SECURITY.MANAGE", async () => {
    await expect(appSettingsService.saveDocUnlockMinutes(viewer, { minutes: 30 })).rejects.toMatchObject({ status: 403 });
    expect(repo.upsertSetting).not.toHaveBeenCalled();
  });

  it.each([0, 121, 1.5, "abc"])("rejects %s", async (minutes) => {
    await expect(appSettingsService.saveDocUnlockMinutes(admin, { minutes })).rejects.toThrow();
  });

  it("saves a valid value and audits it", async () => {
    await expect(appSettingsService.saveDocUnlockMinutes(admin, { minutes: 30 })).resolves.toEqual({ changed: true });
    expect(repo.upsertSetting).toHaveBeenCalledWith({ key: "doc.unlock_minutes", value: 30, updatedBy: 3 }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: { docUnlockMinutes: 30 } }), TX);
  });
});
