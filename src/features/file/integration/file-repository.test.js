import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as fileRepository from "@/features/file/repositories/fileRepository";
import { newStorageKey } from "@/lib/storage/storage-keys";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";

afterAll(closePool);

async function newFile(patch = {}) {
  const uploadedBy = patch.uploadedBy ?? (await createUserWithRole({ roleCode: "ADMIN" }));
  const storageKey = newStorageKey();
  const id = await fileRepository.insertFile({
    campusId: await campusId(), purpose: "STORAGE_CHECK", storageKey, originalName: `${unique("doc")}.pdf`, mimeType: "application/pdf",
    sizeBytes: 1234, sha256: "a".repeat(64), encKeyWrapped: "k1:" + "x".repeat(60), encNonce: "AAAAAAAAAAA=", scanStatus: "CLEAN",
    scanner: "mock", sensitivity: "NORMAL", uploadedBy, ...patch,
  });
  return { id, storageKey, uploadedBy };
}

describe("fileRepository on MySQL (migration 0008)", () => {
  it("stores the metadata and returns it, active and clean", async () => {
    const { id, storageKey } = await newFile({ sourceModule: "settings", sourceId: 7 });
    expect(await fileRepository.getFile(id)).toMatchObject({
      storage_key: storageKey, status: "ACTIVE", scan_status: "CLEAN", scanner: "mock", sensitivity: "NORMAL",
      source_module: "settings", source_id: 7, mime_type: "application/pdf",
    });
    expect(Number((await fileRepository.getFile(id)).size_bytes)).toBe(1234);
  });

  it("the storage key is unique, so one stored object cannot belong to two rows", async () => {
    const { storageKey } = await newFile();
    await expect(newFile({ storageKey })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("refuses an unknown scan status or sensitivity (ENUM)", async () => {
    await expect(newFile({ scanStatus: "MAYBE" })).rejects.toBeTruthy();
    await expect(newFile({ sensitivity: "SECRET" })).rejects.toBeTruthy();
  });

  it("listFiles shows the newest active files of a purpose and campus, with the uploader's name, no key material", async () => {
    const mine = await newFile({ originalName: "listed-" + unique("a") + ".pdf" });
    const other = await newFile({ purpose: "SOMETHING_ELSE" });
    const rows = await fileRepository.listFiles({ campusId: await campusId(), purpose: "STORAGE_CHECK", limit: 5 });
    expect(rows.length).toBeLessThanOrEqual(5);
    expect(rows.map((r) => r.id)).toContain(mine.id);
    expect(rows.map((r) => r.id)).not.toContain(other.id);
    expect(rows[0].id).toBeGreaterThanOrEqual(rows.at(-1).id); // newest first
    expect(Object.keys(rows[0])).not.toContain("enc_key_wrapped");
    expect(Object.keys(rows[0])).not.toContain("storage_key");
    expect(rows[0].uploaded_by_name).toBeTruthy();
  });

  it("listFiles is bounded even if asked for far too many", async () => {
    const rows = await fileRepository.listFiles({ campusId: await campusId(), purpose: "STORAGE_CHECK", limit: 100000 });
    expect(rows.length).toBeLessThanOrEqual(100);
  });

  it("markDeleted keeps the row (the audit trail still resolves), hides it from the list, and records who", async () => {
    const { id, uploadedBy } = await newFile();
    await fileRepository.markDeleted(id, uploadedBy);
    expect(await fileRepository.getFile(id)).toMatchObject({ status: "DELETED" });
    const stamps = await one("SELECT deleted_by, deleted_at FROM stored_files WHERE id = ?", [id]);
    expect(Number(stamps.deleted_by)).toBe(uploadedBy);
    expect(stamps.deleted_at).toBeTruthy();
    const rows = await fileRepository.listFiles({ campusId: await campusId(), purpose: "STORAGE_CHECK", limit: 100 });
    expect(rows.map((r) => r.id)).not.toContain(id);
  });

  it("markDeleted does not overwrite an earlier deletion record", async () => {
    const { id, uploadedBy } = await newFile();
    const other = await createUserWithRole({ roleCode: "ADMIN" });
    await fileRepository.markDeleted(id, uploadedBy);
    await fileRepository.markDeleted(id, other);
    expect(Number((await one("SELECT deleted_by FROM stored_files WHERE id = ?", [id])).deleted_by)).toBe(uploadedBy);
  });

  it("the file row and its audit row commit or roll back together", async () => {
    const summary = unique("FILE_TX");
    const before = Number((await one("SELECT COUNT(*) AS n FROM stored_files")).n);
    await expect(
      withTransaction(async (conn) => {
        await fileRepository.insertFile(
          {
            campusId: await campusId(), purpose: "STORAGE_CHECK", storageKey: newStorageKey(), originalName: "tx.pdf", mimeType: "application/pdf",
            sizeBytes: 1, sha256: "b".repeat(64), encKeyWrapped: "k1:x", encNonce: "AAAA", scanStatus: "CLEAN", scanner: "mock",
            sensitivity: "NORMAL", uploadedBy: await createUserWithRole({ roleCode: "ADMIN" }),
          },
          conn,
        );
        await conn.execute("INSERT INTO audit_events (event_type, entity_type, summary) VALUES ('FILE_UPLOADED', 'stored_files', ?)", [summary]);
        throw new Error("audit step failed");
      }),
    ).rejects.toThrow("audit step failed");
    expect(Number((await one("SELECT COUNT(*) AS n FROM stored_files")).n)).toBe(before);
    expect(Number((await one("SELECT COUNT(*) AS n FROM audit_events WHERE summary = ?", [summary])).n)).toBe(0);
    void db;
  });

  it("FILE.MANAGE is seeded for administrators, not for viewers", async () => {
    const holders = await db.query(
      `SELECT r.code FROM roles r JOIN role_permissions rp ON rp.role_id = r.id JOIN permissions p ON p.id = rp.permission_id
        WHERE p.code = 'FILE.MANAGE' AND r.is_system = 1 ORDER BY r.code`,
    );
    expect(holders[0].map((r) => r.code)).toEqual(["ADMIN", "SUPER_ADMIN"]);
  });
});

// What a module needs to attach its user's uploads to one of its records (fileService.claim / reclassify / describe).
describe("fileRepository on MySQL: claiming, reclassifying and describing files", () => {
  // A file as it is right after an upload for the Doc module: not attached to any record yet.
  const uploaded = (patch = {}) => newFile({ purpose: "DOCUMENT", sourceModule: "doc", ...patch });
  const row = (id) => one("SELECT purpose, sensitivity, source_module, source_id, status FROM stored_files WHERE id = ?", [id]);

  describe("listByIdsForUpdate", () => {
    it("returns what the claim checks for each id that exists, and nothing for one that does not", async () => {
      const a = await uploaded();
      const b = await uploaded({ purpose: "STORAGE_CHECK", sourceModule: "settings", sourceId: 7, scanStatus: "INFECTED" });
      const rows = await withTransaction((conn) => fileRepository.listByIdsForUpdate([a.id, b.id, 999_999_999], conn));
      expect(rows).toHaveLength(2);
      const first = rows.find((r) => Number(r.id) === a.id);
      expect(first).toMatchObject({ purpose: "DOCUMENT", scan_status: "CLEAN", source_module: "doc", source_id: null, status: "ACTIVE" });
      expect(Number(first.uploaded_by)).toBe(a.uploadedBy);
      expect(Number(first.campus_id)).toBe(await campusId());
      expect(rows.find((r) => Number(r.id) === b.id)).toMatchObject({ purpose: "STORAGE_CHECK", scan_status: "INFECTED", source_module: "settings", source_id: 7 });
      // Only what the check needs: never the storage key or the key material.
      expect(Object.keys(first).sort()).toEqual(["campus_id", "id", "purpose", "scan_status", "source_id", "source_module", "status", "uploaded_by"]);
    });

    it("a deleted file is still returned, marked DELETED, so the service can refuse it", async () => {
      const { id, uploadedBy } = await uploaded();
      await fileRepository.markDeleted(id, uploadedBy);
      const rows = await withTransaction((conn) => fileRepository.listByIdsForUpdate([id], conn));
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("DELETED");
    });

    it("locks the rows until the transaction ends, so two saves cannot claim the same file", async () => {
      const { id } = await uploaded();
      await withTransaction(async (first) => {
        await fileRepository.listByIdsForUpdate([id], first);
        await expect(
          withTransaction(async (second) => {
            await second.query("SET SESSION innodb_lock_wait_timeout = 1");
            try {
              return await fileRepository.listByIdsForUpdate([id], second);
            } finally {
              await second.query("SET SESSION innodb_lock_wait_timeout = DEFAULT"); // the connection goes back to the pool
            }
          }),
        ).rejects.toMatchObject({ code: "ER_LOCK_WAIT_TIMEOUT" });
      });
      // Free again once the first transaction has ended.
      expect(await withTransaction((conn) => fileRepository.listByIdsForUpdate([id], conn))).toHaveLength(1);
    });
  });

  describe("assignFiles", () => {
    it("gives every listed file its purpose, sensitivity and source, and leaves the others alone", async () => {
      const a = await uploaded();
      const b = await uploaded();
      const untouched = await uploaded();
      await withTransaction((conn) => fileRepository.assignFiles([a.id, b.id], { purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", sourceModule: "document_versions", sourceId: 4321 }, conn));
      for (const { id } of [a, b]) {
        expect(await row(id)).toMatchObject({ purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", source_module: "document_versions", source_id: 4321, status: "ACTIVE" });
      }
      expect(await row(untouched.id)).toMatchObject({ purpose: "DOCUMENT", sensitivity: "NORMAL", source_module: "doc", source_id: null });
    });

    it("changes nothing else about the file: the stored object, its key material and its uploader stay", async () => {
      const { id, storageKey, uploadedBy } = await uploaded();
      const before = await fileRepository.getFile(id);
      await withTransaction((conn) => fileRepository.assignFiles([id], { purpose: "DOCUMENT", sensitivity: "NORMAL", sourceModule: "document_versions", sourceId: 9 }, conn));
      const after = await fileRepository.getFile(id);
      expect(after).toMatchObject({
        storage_key: storageKey, enc_key_wrapped: before.enc_key_wrapped, enc_nonce: before.enc_nonce, sha256: before.sha256, original_name: before.original_name,
        scan_status: "CLEAN", source_module: "document_versions", source_id: 9,
      });
      expect(Number(after.uploaded_by)).toBe(uploadedBy);
    });

    it("is undone when the caller's transaction rolls back (the document was not saved, so the file stays unattached)", async () => {
      const { id } = await uploaded();
      await expect(
        withTransaction(async (conn) => {
          await fileRepository.assignFiles([id], { purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", sourceModule: "document_versions", sourceId: 55 }, conn);
          throw new Error("the document insert failed");
        }),
      ).rejects.toThrow("the document insert failed");
      expect(await row(id)).toMatchObject({ purpose: "DOCUMENT", sensitivity: "NORMAL", source_module: "doc", source_id: null });
    });

    it("refuses a sensitivity that does not exist (ENUM)", async () => {
      const { id } = await uploaded();
      await expect(withTransaction((conn) => fileRepository.assignFiles([id], { purpose: "DOCUMENT", sensitivity: "SECRET", sourceModule: "document_versions", sourceId: 1 }, conn))).rejects.toBeTruthy();
      expect(await row(id)).toMatchObject({ sensitivity: "NORMAL", source_id: null });
    });
  });

  describe("reclassifyFiles", () => {
    const AMONG = ["DOCUMENT", "DOCUMENT_SECURE"];

    it("moves files between the purposes named in `among`, both ways, and keeps their source", async () => {
      const a = await uploaded({ sourceModule: "document_versions", sourceId: 77 });
      const b = await uploaded({ sourceModule: "document_versions", sourceId: 78 });
      await withTransaction((conn) => fileRepository.reclassifyFiles([a.id, b.id], { purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", among: AMONG }, conn));
      expect(await row(a.id)).toMatchObject({ purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", source_module: "document_versions", source_id: 77 });
      expect(await row(b.id)).toMatchObject({ purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", source_id: 78 });

      await withTransaction((conn) => fileRepository.reclassifyFiles([a.id, b.id], { purpose: "DOCUMENT", sensitivity: "NORMAL", among: AMONG }, conn));
      expect(await row(a.id)).toMatchObject({ purpose: "DOCUMENT", sensitivity: "NORMAL", source_id: 77 });
      expect(await row(b.id)).toMatchObject({ purpose: "DOCUMENT", sensitivity: "NORMAL", source_id: 78 });
    });

    it("never touches a file whose purpose is not in `among`, even when its id is listed (another module's file)", async () => {
      const mine = await uploaded();
      const theirs = await newFile(); // purpose STORAGE_CHECK
      const view = await newFile({ sensitivity: "VIEW_ONLY" });
      await withTransaction((conn) => fileRepository.reclassifyFiles([mine.id, theirs.id, view.id], { purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", among: AMONG }, conn));
      expect(await row(mine.id)).toMatchObject({ purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY" });
      expect(await row(theirs.id)).toMatchObject({ purpose: "STORAGE_CHECK", sensitivity: "NORMAL" });

      await withTransaction((conn) => fileRepository.reclassifyFiles([mine.id, theirs.id, view.id], { purpose: "DOCUMENT", sensitivity: "NORMAL", among: AMONG }, conn));
      expect(await row(view.id)).toMatchObject({ purpose: "STORAGE_CHECK", sensitivity: "VIEW_ONLY" });
    });

    it("`among` with a single purpose moves only files of that purpose", async () => {
      const plain = await uploaded();
      const secure = await uploaded({ purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY" });
      await withTransaction((conn) => fileRepository.reclassifyFiles([plain.id, secure.id], { purpose: "DOCUMENT", sensitivity: "NORMAL", among: ["DOCUMENT_SECURE"] }, conn));
      expect(await row(secure.id)).toMatchObject({ purpose: "DOCUMENT", sensitivity: "NORMAL" });
      expect(await row(plain.id)).toMatchObject({ purpose: "DOCUMENT", sensitivity: "NORMAL" });
    });

    it("files that are not listed keep their purpose", async () => {
      const listed = await uploaded();
      const other = await uploaded();
      await withTransaction((conn) => fileRepository.reclassifyFiles([listed.id], { purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", among: AMONG }, conn));
      expect(await row(other.id)).toMatchObject({ purpose: "DOCUMENT", sensitivity: "NORMAL" });
    });

    it("is undone when the caller's transaction rolls back", async () => {
      const { id } = await uploaded();
      await expect(
        withTransaction(async (conn) => {
          await fileRepository.reclassifyFiles([id], { purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", among: AMONG }, conn);
          throw new Error("the document update failed");
        }),
      ).rejects.toThrow("the document update failed");
      expect(await row(id)).toMatchObject({ purpose: "DOCUMENT", sensitivity: "NORMAL" });
    });
  });

  describe("listPublicByIds", () => {
    it("returns the display details of the listed ACTIVE files only", async () => {
      const a = await uploaded({ originalName: `${unique("deed")}.pdf`, sizeBytes: 2048 });
      const b = await uploaded({ originalName: `${unique("plan")}.png`, mimeType: "image/png", sensitivity: "VIEW_ONLY" });
      const gone = await uploaded();
      const notAsked = await uploaded();
      await fileRepository.markDeleted(gone.id, gone.uploadedBy);

      const rows = await fileRepository.listPublicByIds([a.id, b.id, gone.id, 999_999_999]);
      expect(rows.map((r) => Number(r.id)).sort((x, y) => x - y)).toEqual([a.id, b.id]);
      expect(rows.map((r) => Number(r.id))).not.toContain(notAsked.id);
      const first = rows.find((r) => Number(r.id) === a.id);
      expect(first).toMatchObject({ mime_type: "application/pdf", sensitivity: "NORMAL" });
      expect(first.original_name).toMatch(/^DEED_.*\.pdf$/);
      expect(Number(first.size_bytes)).toBe(2048);
      expect(rows.find((r) => Number(r.id) === b.id)).toMatchObject({ mime_type: "image/png", sensitivity: "VIEW_ONLY" });
    });

    it("never selects the storage key, the key material, the hash, the purpose or the uploader", async () => {
      const { id } = await uploaded();
      const [file] = await fileRepository.listPublicByIds([id]);
      expect(Object.keys(file).sort()).toEqual(["id", "mime_type", "original_name", "sensitivity", "size_bytes"]);
    });

    it("gives an empty list when every listed file is deleted or missing", async () => {
      const { id, uploadedBy } = await uploaded();
      await fileRepository.markDeleted(id, uploadedBy);
      expect(await fileRepository.listPublicByIds([id, 999_999_999])).toEqual([]);
    });

    it("can read inside the caller's transaction what that transaction has just reclassified", async () => {
      const { id } = await uploaded();
      await withTransaction(async (conn) => {
        await fileRepository.reclassifyFiles([id], { purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", among: ["DOCUMENT"] }, conn);
        expect((await fileRepository.listPublicByIds([id], conn))[0].sensitivity).toBe("VIEW_ONLY");
      });
    });
  });
});
