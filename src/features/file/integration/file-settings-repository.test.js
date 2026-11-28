import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as fileRepository from "@/features/file/repositories/fileRepository";
import * as settingsRepository from "@/features/file/repositories/fileSettingsRepository";
import { newStorageKey } from "@/lib/storage/storage-keys";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";

afterAll(closePool);

const valueOf = async (key, purpose = "*") => (await settingsRepository.listSettings()).find((r) => r.setting_key === key && r.purpose === purpose)?.setting_value;

describe("fileSettingsRepository on MySQL (migration 0009)", () => {
  it("starts empty: no row means the built-in defaults apply", async () => {
    expect(await valueOf("view.enabled")).toBeUndefined();
  });

  it("upsert inserts, then updates the same row (one row per key + purpose)", async () => {
    const userId = await createUserWithRole({ roleCode: "ADMIN" });
    await settingsRepository.upsertSetting({ key: "download.enabled", purpose: "*", value: "0", updatedBy: userId });
    expect(await valueOf("download.enabled")).toBe("0");
    await settingsRepository.upsertSetting({ key: "download.enabled", purpose: "*", value: "1", updatedBy: userId });
    expect(await valueOf("download.enabled")).toBe("1");
    expect(Number((await one("SELECT COUNT(*) AS n FROM file_settings WHERE setting_key = 'download.enabled' AND purpose = '*'")).n)).toBe(1);
    expect(Number((await one("SELECT updated_by FROM file_settings WHERE setting_key = 'download.enabled'")).updated_by)).toBe(userId);
  });

  it("a global row and a per-purpose row for the same key can both exist", async () => {
    await settingsRepository.upsertSetting({ key: "delete.enabled", purpose: "*", value: "0" });
    await settingsRepository.upsertSetting({ key: "delete.enabled", purpose: "DOCUMENT", value: "1" });
    expect(await valueOf("delete.enabled", "*")).toBe("0");
    expect(await valueOf("delete.enabled", "DOCUMENT")).toBe("1");
  });

  it("the purpose column cannot be NULL, so the (key, purpose) unique key really prevents duplicates", async () => {
    await expect(db.execute("INSERT INTO file_settings (setting_key, purpose, setting_value) VALUES ('x.y', NULL, '1')")).rejects.toBeTruthy();
    await db.execute("INSERT INTO file_settings (setting_key, setting_value) VALUES ('default.purpose', '1')");
    expect(await valueOf("default.purpose")).toBe("1"); // purpose defaulted to '*'
    await expect(db.execute("INSERT INTO file_settings (setting_key, setting_value) VALUES ('default.purpose', '2')")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("deleteSetting removes just that row", async () => {
    await settingsRepository.upsertSetting({ key: "view.enabled", purpose: "TEMP", value: "0" });
    await settingsRepository.deleteSetting({ key: "view.enabled", purpose: "TEMP" });
    expect(await valueOf("view.enabled", "TEMP")).toBeUndefined();
  });

  it("countActiveFiles counts ACTIVE files only (the location guard relies on it)", async () => {
    const before = await fileRepository.countActiveFiles();
    const uploadedBy = await createUserWithRole({ roleCode: "ADMIN" });
    const id = await fileRepository.insertFile({
      campusId: await campusId(), purpose: "STORAGE_CHECK", storageKey: newStorageKey(), originalName: `${unique("c")}.pdf`, mimeType: "application/pdf",
      sizeBytes: 1, sha256: "c".repeat(64), encKeyWrapped: "k1:x", encNonce: "AAAA", scanStatus: "CLEAN", scanner: "mock", sensitivity: "NORMAL", uploadedBy,
    });
    expect(await fileRepository.countActiveFiles()).toBe(before + 1);
    await fileRepository.markDeleted(id, uploadedBy);
    expect(await fileRepository.countActiveFiles()).toBe(before);
  });

  it("rejects an unknown updater (foreign key)", async () => {
    await expect(settingsRepository.upsertSetting({ key: "view.enabled", purpose: "*", value: "1", updatedBy: 99999999 })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });
});
