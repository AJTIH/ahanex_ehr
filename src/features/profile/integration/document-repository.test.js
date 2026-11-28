import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as documentRepository from "@/features/profile/repositories/documentRepository";
import { campusId, closePool, createUserWithRole, unique } from "../../../../test-support/integration-db.js";

// The real SQL of the profile documents: list, insert, remove, the person binding and the photo swap.
const TOKEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
let CAMPUS;
let uploader;
let counter = 0;

beforeAll(async () => {
  CAMPUS = await campusId();
  uploader = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
});
afterAll(closePool);

async function newPerson() {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return Number(result.insertId);
}
async function newFile(purpose = "PROFILE_DOCUMENT") {
  const key = `${Date.now().toString(36)}${process.pid}${++counter}`.padEnd(44, "1").slice(0, 44);
  const [result] = await db.execute(
    `INSERT INTO stored_files (campus_id, purpose, storage_key, original_name, mime_type, size_bytes, sha256, enc_key_wrapped, enc_nonce, scan_status, scanner, sensitivity, uploaded_by)
     VALUES (?, ?, ?, 'x.pdf', 'application/pdf', 10, ?, 'k', 'n', 'CLEAN', 'mock', 'NORMAL', ?)`,
    [CAMPUS, purpose, key, "b".repeat(64), uploader],
  );
  return Number(result.insertId);
}
const add = async (personId, patch = {}) => documentRepository.insertDocument(personId, { kind: "CERTIFICATE", fileId: await newFile(), title: "T", note: "N", ...patch }, uploader);

describe("documents", () => {
  it("insert -> list round trip with the kind, title, note and an ISO creation time; the photo is never listed", async () => {
    const personId = await newPerson();
    const id = await add(personId, { title: "BSc certificate" });
    await add(personId, { kind: "OTHER", isPhoto: true });
    const rows = await documentRepository.listDocuments(personId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, personId, kind: "CERTIFICATE", title: "BSc certificate", note: "N", isPhoto: false, isActive: true });
    expect(rows[0].createdAt).toMatch(TOKEN);
  });

  it("remove hides a row from the default list but keeps it for 'show removed'; nothing is deleted", async () => {
    const personId = await newPerson();
    const id = await add(personId);
    expect(await documentRepository.setActive(personId, id, false, uploader)).toBe(1);
    expect(await documentRepository.listDocuments(personId)).toHaveLength(0);
    const all = await documentRepository.listDocuments(personId, { includeInactive: true });
    expect(all.map((row) => [row.id, row.isActive])).toEqual([[id, false]]);
    expect(await documentRepository.countActiveDocuments(personId)).toBe(0);
  });

  it("every read and write is bound to the person: another person's row is not found and not changed (forged id)", async () => {
    const mine = await newPerson();
    const theirs = await newPerson();
    const id = await add(theirs);
    expect(await documentRepository.getDocument(mine, id)).toBeNull();
    expect(await withTransaction((conn) => documentRepository.getForUpdate(mine, id, conn))).toBeNull();
    expect(await documentRepository.setActive(mine, id, false, uploader)).toBe(0);
    expect((await documentRepository.listDocuments(theirs))[0]).toMatchObject({ id, isActive: true });
  });

  it("the count covers active documents only, and not the photo", async () => {
    const personId = await newPerson();
    const first = await add(personId);
    await add(personId);
    await add(personId, { kind: "OTHER", isPhoto: true });
    await documentRepository.setActive(personId, first, false, uploader);
    expect(await documentRepository.countActiveDocuments(personId)).toBe(1);
  });

  it("lists newest first and never more than 50 active rows", async () => {
    const personId = await newPerson();
    const ids = [];
    for (let i = 0; i < 52; i += 1) ids.push(await add(personId));
    const rows = await documentRepository.listDocuments(personId);
    expect(rows).toHaveLength(50);
    expect(rows[0].id).toBe(ids.at(-1));
  });
});

describe("photo swap", () => {
  it("a new photo becomes the current one and the old one stays, inactive (the same transaction)", async () => {
    const personId = await newPerson();
    const oldPhoto = await add(personId, { kind: "OTHER", isPhoto: true });
    expect((await documentRepository.getCurrentPhoto(personId)).id).toBe(oldPhoto);

    const newPhoto = await withTransaction(async (conn) => {
      await documentRepository.deactivatePhotos(personId, uploader, conn);
      return documentRepository.insertDocument(personId, { kind: "OTHER", fileId: await newFile("PROFILE_PHOTO"), isPhoto: true }, uploader, conn);
    });
    expect((await documentRepository.getCurrentPhoto(personId)).id).toBe(newPhoto);
    const [rows] = await db.execute("SELECT id, is_active FROM person_documents WHERE person_id = ? AND is_photo = 1 ORDER BY id", [personId]);
    expect(rows.map((row) => [Number(row.id), Number(row.is_active)])).toEqual([[oldPhoto, 0], [newPhoto, 1]]);
  });

  it("a person with no photo has none, and another person's photo is never returned", async () => {
    const withPhoto = await newPerson();
    const without = await newPerson();
    await add(withPhoto, { kind: "OTHER", isPhoto: true });
    expect(await documentRepository.getCurrentPhoto(without)).toBeNull();
  });
});
