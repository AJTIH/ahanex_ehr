import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";

// Migration 0051: person_documents and the HR.PROFILE.DOCUMENT right.
let CAMPUS;
let counter = 0;
let uploader;

beforeAll(async () => {
  CAMPUS = await campusId();
  uploader = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
});
afterAll(closePool);

async function newPerson() {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return Number(result.insertId);
}
// A stored_files row the new table can point at (the real columns of migration 0008).
async function newFile() {
  const key = `${Date.now().toString(36)}${process.pid}${++counter}`.padEnd(44, "0").slice(0, 44);
  const [result] = await db.execute(
    `INSERT INTO stored_files (campus_id, purpose, storage_key, original_name, mime_type, size_bytes, sha256, enc_key_wrapped, enc_nonce, scan_status, scanner, sensitivity, uploaded_by)
     VALUES (?, 'PROFILE_DOCUMENT', ?, 'x.pdf', 'application/pdf', 10, ?, 'k', 'n', 'CLEAN', 'mock', 'NORMAL', ?)`,
    [CAMPUS, key, "a".repeat(64), uploader],
  );
  return Number(result.insertId);
}
const insert = (personId, fileId, kind = "CERTIFICATE") => db.execute("INSERT INTO person_documents (person_id, kind, file_id) VALUES (?, ?, ?)", [personId, kind, fileId]);

describe("person_documents", () => {
  it("exists, starts active and not a photo", async () => {
    const personId = await newPerson();
    await insert(personId, await newFile());
    const row = await one("SELECT is_active, is_photo FROM person_documents WHERE person_id = ?", [personId]);
    expect([Number(row.is_active), Number(row.is_photo)]).toEqual([1, 0]);
  });

  it.each(["CERTIFICATE", "ID_PROOF", "APPOINTMENT_LETTER", "EXPERIENCE_LETTER", "OTHER"])("accepts the kind %s", async (kind) => {
    await expect(insert(await newPerson(), await newFile(), kind)).resolves.toBeDefined();
  });

  it("refuses a kind that is not on the list", async () => {
    await expect(insert(await newPerson(), await newFile(), "PHOTO")).rejects.toBeTruthy();
  });

  it("refuses a person that does not exist and a file that does not exist", async () => {
    await expect(insert(999999999, await newFile())).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(insert(await newPerson(), 999999999)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });

  it("one stored file can be attached only once (to one person, as one row)", async () => {
    const fileId = await newFile();
    await insert(await newPerson(), fileId);
    await expect(insert(await newPerson(), fileId)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });
});

describe("the HR.PROFILE.DOCUMENT right", () => {
  const holders = async (code) => {
    const [rows] = await db.execute(
      "SELECT r.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE p.code = ?",
      [code],
    );
    return rows.map((row) => row.code);
  };

  it("exists and is held by SUPER_ADMIN and ADMIN", async () => {
    const roles = await holders("HR.PROFILE.DOCUMENT");
    expect(roles).toEqual(expect.arrayContaining(["SUPER_ADMIN", "ADMIN"]));
  });

  it("is not held by the VIEWER role", async () => {
    expect(await holders("HR.PROFILE.DOCUMENT")).not.toContain("VIEWER");
  });
});
