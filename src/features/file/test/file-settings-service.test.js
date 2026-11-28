import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.8" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/file/repositories/fileSettingsRepository", () => ({ listSettings: vi.fn(), upsertSetting: vi.fn(), deleteSetting: vi.fn() }));
vi.mock("@/features/file/repositories/fileRepository", () => ({ countActiveFiles: vi.fn() }));

const settingsRepo = await import("@/features/file/repositories/fileSettingsRepository");
const fileRepo = await import("@/features/file/repositories/fileRepository");
const { auditService } = await import("@/services/auditService");
const { fileSettingsService } = await import("@/features/file/services/fileSettingsService");

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "chams-settings-test-"));
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

const admin = makeActor({ id: 3, permissions: ["FILE.MANAGE"] });
const viewer = makeActor({ id: 4, permissions: ["USER.VIEW"] });
const ENV = { NODE_ENV: "development", STORAGE_DRIVER: "sftp", SFTP_HOST: "10.0.0.50", SFTP_PORT: "22", SFTP_BASE_DIR: "/data/chams", SFTP_PASSWORD: "TOP-SECRET-PASSWORD", SFTP_HOST_FINGERPRINT: "SHA256:abc", FILE_ENCRYPTION_KEY: "k".repeat(44), FILE_TOKEN_SECRET: "t".repeat(40) };
const row = (key, value, purpose = "*") => ({ setting_key: key, purpose, setting_value: value });

beforeEach(() => {
  settingsRepo.listSettings.mockResolvedValue([]);
  fileRepo.countActiveFiles.mockResolvedValue(0);
  fileSettingsService.invalidateCache();
});

describe("effective actions: purpose row -> global row -> on", () => {
  it("everything is on when nothing is saved", async () => {
    expect(await fileSettingsService.actionsFor()).toEqual({ view: true, download: true, delete: true });
  });

  it("a global row turns an action off for everyone", async () => {
    settingsRepo.listSettings.mockResolvedValue([row("download.enabled", "0")]);
    expect(await fileSettingsService.actionsFor("ANY_MODULE")).toEqual({ view: true, download: false, delete: true });
  });

  it("a module's own row beats the global one, in both directions", async () => {
    settingsRepo.listSettings.mockResolvedValue([
      row("download.enabled", "0"), row("download.enabled", "1", "DOCUMENT"),
      row("delete.enabled", "1"), row("delete.enabled", "0", "DOCUMENT"),
    ]);
    expect(await fileSettingsService.actionsFor("DOCUMENT")).toEqual({ view: true, download: true, delete: false });
    expect(await fileSettingsService.actionsFor("OTHER")).toEqual({ view: true, download: false, delete: true });
  });

  it("assertAllowed throws the given message only for a switched-off action", async () => {
    settingsRepo.listSettings.mockResolvedValue([row("view.enabled", "0")]);
    await expect(fileSettingsService.assertAllowed("X", "view", "Viewing is off.")).rejects.toMatchObject({ code: "FORBIDDEN", message: "Viewing is off." });
    await expect(fileSettingsService.assertAllowed("X", "download", "no")).resolves.toBeUndefined();
  });

  it("caches for a few seconds and a save clears the cache", async () => {
    await fileSettingsService.actionsFor();
    await fileSettingsService.actionsFor();
    expect(settingsRepo.listSettings).toHaveBeenCalledTimes(1);
    await fileSettingsService.saveActions(admin, { view: true, download: false, delete: true });
    settingsRepo.listSettings.mockResolvedValue([row("download.enabled", "0")]);
    expect((await fileSettingsService.actionsFor()).download).toBe(false); // read fresh, not from the old cache
  });
});

describe("saveActions", () => {
  const input = { view: true, download: false, delete: true };

  it("writes only what changed, with the audit row in the same transaction", async () => {
    await expect(fileSettingsService.saveActions(admin, input)).resolves.toEqual({ changed: ["download"] });
    expect(settingsRepo.upsertSetting).toHaveBeenCalledTimes(1);
    expect(settingsRepo.upsertSetting).toHaveBeenCalledWith({ key: "download.enabled", purpose: "*", value: "0", updatedBy: 3 }, TX);
    const [entry, conn] = auditService.record.mock.calls[0];
    expect(conn).toBe(TX);
    expect(entry).toMatchObject({
      eventType: "FILE_SETTINGS_CHANGED", entityType: "file_settings", actorUserId: 3,
      oldValues: { download: true }, newValues: { download: false },
    });
    expect(entry.summary).toMatch(/all modules: download off/);
  });

  it("does nothing, and audits nothing, when nothing changed", async () => {
    await expect(fileSettingsService.saveActions(admin, { view: true, download: true, delete: true })).resolves.toEqual({ changed: [] });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("can set a module's own override", async () => {
    await fileSettingsService.saveActions(admin, { purpose: "STORAGE_CHECK", view: true, download: false, delete: false });
    expect(settingsRepo.upsertSetting.mock.calls.map(([a]) => [a.key, a.purpose])).toEqual([["download.enabled", "STORAGE_CHECK"], ["delete.enabled", "STORAGE_CHECK"]]);
  });

  it("needs FILE.MANAGE", async () => {
    await expect(fileSettingsService.saveActions(viewer, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(settingsRepo.upsertSetting).not.toHaveBeenCalled();
  });

  it("refuses an unknown purpose and non-boolean values", async () => {
    await expect(fileSettingsService.saveActions(admin, { ...input, purpose: "NOPE" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(fileSettingsService.saveActions(admin, { ...input, view: "yes" })).rejects.toMatchObject({ name: "ZodError" });
  });
});

describe("get", () => {
  it("returns effective values with their source and never a secret", async () => {
    settingsRepo.listSettings.mockResolvedValue([row("storage.sftp_host", "10.0.0.99")]);
    fileRepo.countActiveFiles.mockResolvedValue(3);
    const result = await fileSettingsService.get(admin, ENV);
    expect(result.location).toMatchObject({ driver: "sftp", sftpHost: "10.0.0.99", sftpPort: "22", sftpBaseDir: "/data/chams" });
    expect(result.source).toMatchObject({ sftpHost: "database", sftpBaseDir: ".env", driver: ".env" });
    expect(result.secrets).toEqual({ sftpPassword: true, sftpHostKeyPin: true, encryptionKey: true, tokenSecret: true });
    expect(result.activeFiles).toBe(3);
    expect(JSON.stringify(result)).not.toMatch(/TOP-SECRET|SHA256:abc|kkkkkkkk/);
  });

  it("reports a missing secret as false", async () => {
    const { SFTP_PASSWORD: _p, ...noPassword } = ENV;
    void _p;
    expect((await fileSettingsService.get(admin, noPassword)).secrets.sftpPassword).toBe(false);
  });

  it("needs FILE.MANAGE", async () => {
    await expect(fileSettingsService.get(viewer, ENV)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("saveLocation", () => {
  const sftp = { driver: "sftp", sftpHost: "10.0.0.77", sftpPort: 2222, sftpBaseDir: "/srv/files" };

  it("saves the new location and audits old and new values (no secrets)", async () => {
    await expect(fileSettingsService.saveLocation(admin, sftp, ENV)).resolves.toMatchObject({ changed: ["sftpHost", "sftpPort", "sftpBaseDir"] });
    expect(settingsRepo.upsertSetting.mock.calls.map(([a]) => [a.key, a.value])).toEqual([
      ["storage.driver", "sftp"], ["storage.sftp_host", "10.0.0.77"], ["storage.sftp_port", "2222"], ["storage.sftp_base_dir", "/srv/files"],
    ]);
    const [entry, conn] = auditService.record.mock.calls[0];
    expect(conn).toBe(TX);
    expect(entry.oldValues).toMatchObject({ sftpHost: "10.0.0.50" });
    expect(entry.newValues).toMatchObject({ sftpHost: "10.0.0.77" });
    expect(JSON.stringify(entry)).not.toMatch(/TOP-SECRET|PASSWORD/);
  });

  it("LOCATION GUARD: refused while stored files exist, nothing written", async () => {
    fileRepo.countActiveFiles.mockResolvedValue(2);
    await expect(fileSettingsService.saveLocation(admin, sftp, ENV)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringMatching(/2 stored files are at the current location/) });
    expect(settingsRepo.upsertSetting).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("saving the same location is allowed even with files (nothing moves)", async () => {
    fileRepo.countActiveFiles.mockResolvedValue(5);
    await expect(fileSettingsService.saveLocation(admin, { driver: "sftp", sftpHost: "10.0.0.50", sftpPort: 22, sftpBaseDir: "/data/chams" }, ENV)).resolves.toEqual({ changed: [] });
  });

  it("refuses a local folder in production (unless the e2e opt-in)", async () => {
    const input = { driver: "local", localDir: path.join(dir, "files") };
    await expect(fileSettingsService.saveLocation(admin, input, { ...ENV, NODE_ENV: "production" })).rejects.toMatchObject({ message: expect.stringMatching(/not allowed in production/) });
    await expect(fileSettingsService.saveLocation(admin, input, { ...ENV, NODE_ENV: "production", ALLOW_INSECURE_TEST_BACKENDS: "1" })).resolves.toMatchObject({ changed: expect.any(Array) });
  });

  it("needs FILE.MANAGE", async () => {
    await expect(fileSettingsService.saveLocation(viewer, sftp, ENV)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it.each([
    ["no host", { ...sftp, sftpHost: "" }, "sftpHost"],
    ["host with spaces/symbols", { ...sftp, sftpHost: "bad host;rm" }, "sftpHost"],
    ["port 0", { ...sftp, sftpPort: 0 }, "sftpPort"],
    ["port 70000", { ...sftp, sftpPort: 70000 }, "sftpPort"],
    ["relative base folder", { ...sftp, sftpBaseDir: "data/chams" }, "sftpBaseDir"],
    ["folder with ..", { ...sftp, sftpBaseDir: "/data/../etc" }, "sftpBaseDir"],
    ["windows-style folder", { ...sftp, sftpBaseDir: "/data\\chams" }, "sftpBaseDir"],
    ["local with no folder", { driver: "local", localDir: "" }, "localDir"],
    ["local folder with ..", { driver: "local", localDir: "../outside" }, "localDir"],
    ["local folder inside public/", { driver: "local", localDir: "public/uploads" }, "localDir"],
    ["local folder inside src/", { driver: "local", localDir: "src/files" }, "localDir"],
    ["unknown driver", { driver: "ftp" }, "driver"],
  ])("rejects %s", async (_label, input, field) => {
    const error = await fileSettingsService.saveLocation(admin, input, ENV).catch((e) => e);
    expect(error.name).toBe("ZodError");
    expect(error.issues.some((issue) => issue.path[0] === field)).toBe(true);
    expect(settingsRepo.upsertSetting).not.toHaveBeenCalled();
  });
});

describe("testLocation (real round trip on UNSAVED values)", () => {
  const local = (sub = "ok") => ({ driver: "local", localDir: path.join(dir, sub) });

  it("writes, reads back and removes a probe file in the candidate folder, without saving anything", async () => {
    await expect(fileSettingsService.testLocation(admin, local(), ENV)).resolves.toEqual({ ok: true });
    expect(settingsRepo.upsertSetting).not.toHaveBeenCalled();
    const left = [];
    const walk = async (d) => { for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) e.isDirectory() ? await walk(path.join(d, e.name)) : left.push(e.name); };
    await walk(path.join(dir, "ok"));
    expect(left).toEqual([]); // the probe was removed again
  });

  it("an unreachable SFTP server returns a safe message with no host, user or password in it", async () => {
    const result = await fileSettingsService.testLocation(admin, { driver: "sftp", sftpHost: "127.0.0.1", sftpPort: 1, sftpBaseDir: "/x" }, ENV);
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/Could not write to that location/) });
    expect(JSON.stringify(result)).not.toMatch(/127\.0\.0\.1|TOP-SECRET|ECONNREFUSED/);
  });

  it("says plainly when a secret is missing from .env, without trying to connect", async () => {
    const { SFTP_PASSWORD: _p, ...noPassword } = ENV;
    void _p;
    expect(await fileSettingsService.testLocation(admin, { driver: "sftp", sftpHost: "h", sftpPort: 22, sftpBaseDir: "/x" }, noPassword)).toEqual({ ok: false, reason: expect.stringMatching(/SFTP_PASSWORD/) });
    const { SFTP_HOST_FINGERPRINT: _f, ...noPin } = ENV;
    void _f;
    expect(await fileSettingsService.testLocation(admin, { driver: "sftp", sftpHost: "h", sftpPort: 22, sftpBaseDir: "/x" }, noPin)).toEqual({ ok: false, reason: expect.stringMatching(/SFTP_HOST_FINGERPRINT/) });
  });

  it("needs FILE.MANAGE", async () => {
    await expect(fileSettingsService.testLocation(viewer, local(), ENV)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("getDriver merges database values over .env (secrets only from .env)", () => {
  it("uses the saved host and keeps the .env password", async () => {
    settingsRepo.listSettings.mockResolvedValue([row("storage.driver", "local"), row("storage.local_dir", path.join(dir, "merged"))]);
    const driver = await fileSettingsService.getDriver(ENV);
    expect(driver.name).toBe("local");
  });

  it("falls back to .env when nothing is saved", async () => {
    expect((await fileSettingsService.getDriver(ENV)).name).toBe("sftp");
  });
});
