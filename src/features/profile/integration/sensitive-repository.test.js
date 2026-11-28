import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
// The REAL repository, with findStatutoryHashOwner wrapped (it still runs the real query) so one test can make the pre-check miss,
// as it does in a race where the other transaction has not committed yet, and drive the write into the UNIQUE index itself.
vi.mock("@/features/profile/repositories/sensitiveRepository", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, findStatutoryHashOwner: vi.fn(actual.findStatutoryHashOwner) };
});

const sensitiveRepository = await import("@/features/profile/repositories/sensitiveRepository");
const { statutoryService } = await import("@/features/profile/services/statutoryService");
const { bankService } = await import("@/features/profile/services/bankService");

// The Statutory and Bank sections end to end against MySQL (migration 0050): the real repositories, the real profile-crypto
// (PROFILE_ENCRYPTION_KEY comes from vitest.integration.config.mjs), the UNIQUE hash columns, the section tokens and the audit rows.
// Persons here have no employment, which only a campus-wide actor may open (the same rule as Plan 1).
const TOKEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
let CAMPUS;
let actor;
let bankId;
let serial = 0;

beforeAll(async () => {
  CAMPUS = await campusId();
  const userId = await createUserWithRole({ roleCode: "SUPER_ADMIN", campus: CAMPUS });
  actor = makeActor({ id: userId, campusId: CAMPUS, sensitiveAccess: true, permissions: ["HR.PROFILE.VIEW", "HR.PROFILE.EDIT", "HR.SENSITIVE.VIEW"] });
  bankId = Number((await db.execute("INSERT INTO banks (campus_id, name) VALUES (?, ?)", [CAMPUS, unique("Bank")]))[0].insertId);
});
afterAll(closePool);

async function newPerson() {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return Number(result.insertId);
}

// Numbers that never repeat: one run-wide base built from Date.now() and process.pid, plus a counter. Inside a run every number is
// distinct (the counter moves the encoded value by one each time and stays far below the encoding's range); a rerun, even on a
// database kept with KEEP_TEST_DB=1, starts from a different millisecond and process id.
const RUN_BASE = (BigInt(Date.now()) * 100000n + BigInt(process.pid % 100000)) * 1000n;
function nextSerial() {
  serial += 1;
  return RUN_BASE + BigInt(serial);
}
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
// PAN: 5 letters, 4 digits, 1 letter. "Q" fixed, then 3 + 1 letters and 4 digits encode the serial (26^4 * 10^4 values).
function freshPan() {
  let n = nextSerial() % (26n ** 4n * 10000n);
  const digits = String(n % 10000n).padStart(4, "0");
  n /= 10000n;
  const letter = () => {
    const ch = LETTERS[Number(n % 26n)];
    n /= 26n;
    return ch;
  };
  const [a, b, c, d] = [letter(), letter(), letter(), letter()];
  return `Q${a}${b}${c}X${digits}${d}`;
}
// Aadhaar: "9" then 11 digits of the serial.
function freshAadhaar() {
  return `9${String(nextSerial() % 10n ** 11n).padStart(11, "0")}`;
}
// A 64-character hex string of the serial, for writing a hash column directly.
const freshHash = () => nextSerial().toString(16).padStart(64, "0");
const auditRows = (entityType, entityId) =>
  db.execute("SELECT event_type, summary, old_values, new_values FROM audit_events WHERE entity_type = ? AND entity_id = ? ORDER BY id", [entityType, entityId]).then(([rows]) => rows);

describe("statutory: encryption at rest", () => {
  it("the stored columns are v1 ciphertexts, not the value; last four and the hash are stored; reveal returns the value", async () => {
    const personId = await newPerson();
    const pan = freshPan();
    const aadhaar = freshAadhaar();
    const saved = await statutoryService.save(actor, personId, { pan: pan.toLowerCase(), aadhaar: `${aadhaar.slice(0, 4)} ${aadhaar.slice(4, 8)} ${aadhaar.slice(8)}`, passport: "K7654321", expectedUpdatedAt: null });
    expect(saved.updatedAt).toMatch(TOKEN);

    const raw = await one("SELECT pan_enc, pan_last4, pan_hash, aadhaar_enc, aadhaar_last4, aadhaar_hash, passport_enc, passport_last4 FROM person_statutory WHERE person_id = ?", [personId]);
    for (const [column, plain] of [["pan_enc", pan], ["aadhaar_enc", aadhaar], ["passport_enc", "K7654321"]]) {
      expect(raw[column].startsWith("v1:")).toBe(true);
      expect(raw[column]).not.toContain(plain);
      expect(raw[column]).not.toContain(plain.slice(0, 6));
    }
    expect(raw.pan_last4).toBe(pan.slice(-4));
    expect(raw.aadhaar_last4).toBe(aadhaar.slice(-4));
    expect(raw.pan_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(raw.aadhaar_hash).toMatch(/^[0-9a-f]{64}$/);

    const view = await statutoryService.get(actor, personId);
    expect(view).toMatchObject({ restricted: false, updatedAt: saved.updatedAt, fields: { pan: { present: true, last4: pan.slice(-4) }, uan: { present: false } } });
    expect(JSON.stringify(view)).not.toContain(pan);
    await expect(statutoryService.reveal(actor, personId, "pan")).resolves.toEqual({ value: pan });
    await expect(statutoryService.reveal(actor, personId, "aadhaar")).resolves.toEqual({ value: aadhaar });
  });

  it("audit rows: CREATE with names and masked last four, one SENSITIVE_READ per view and per reveal; never a value, ciphertext or hash", async () => {
    const personId = await newPerson();
    const pan = freshPan();
    await statutoryService.save(actor, personId, { pan, expectedUpdatedAt: null });
    await statutoryService.get(actor, personId);
    await statutoryService.reveal(actor, personId, "pan");
    await statutoryService.reveal(actor, personId, "pan");
    const rows = await auditRows("person_statutory", personId);
    expect(rows.map((row) => row.event_type)).toEqual(["CREATE", "SENSITIVE_READ", "SENSITIVE_READ", "SENSITIVE_READ"]);
    expect(rows.slice(2).map((row) => row.summary)).toEqual(["Viewed sensitive data (statutory:pan)", "Viewed sensitive data (statutory:pan)"]);
    const created = rows[0];
    const newValues = typeof created.new_values === "string" ? JSON.parse(created.new_values) : created.new_values;
    expect(newValues).toMatchObject({ changed: ["pan"], masked: { pan: `••••${pan.slice(-4)}` } });
    const stored = await one("SELECT pan_enc, pan_hash FROM person_statutory WHERE person_id = ?", [personId]);
    const text = JSON.stringify(rows);
    for (const secret of [pan, stored.pan_enc, stored.pan_hash]) expect(text).not.toContain(secret);
  });
});

describe("statutory: duplicates across persons", () => {
  it("the same PAN (other spacing / case) on another person is refused; the same person re-saving is fine", async () => {
    const a = await newPerson();
    const b = await newPerson();
    const pan = freshPan();
    const first = await statutoryService.save(actor, a, { pan, expectedUpdatedAt: null });
    await expect(statutoryService.save(actor, b, { pan: ` ${pan.slice(0, 5).toLowerCase()} ${pan.slice(5)} `, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "CONFLICT", message: "This number is already recorded for another person." });
    expect(await one("SELECT COUNT(*) AS n FROM person_statutory WHERE person_id = ?", [b])).toMatchObject({ n: 0 });
    await expect(statutoryService.save(actor, a, { pan: pan.toLowerCase(), expectedUpdatedAt: first.updatedAt })).resolves.toMatchObject({ updatedAt: expect.stringMatching(TOKEN) });
  });

  it("the database itself refuses the same hash on two persons (UNIQUE), and two NULL hashes never collide", async () => {
    const a = await newPerson();
    const b = await newPerson();
    const hash = freshHash();
    await db.execute("INSERT INTO person_statutory (person_id, aadhaar_hash) VALUES (?, ?)", [a, hash]);
    await expect(db.execute("INSERT INTO person_statutory (person_id, aadhaar_hash) VALUES (?, ?)", [b, hash])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    const c = await newPerson();
    const d = await newPerson();
    await db.execute("INSERT INTO person_statutory (person_id) VALUES (?)", [c]);
    await expect(db.execute("INSERT INTO person_statutory (person_id) VALUES (?)", [d])).resolves.toBeDefined();
  });

  it("clearing a number frees it for another person", async () => {
    const a = await newPerson();
    const b = await newPerson();
    const aadhaar = freshAadhaar();
    const first = await statutoryService.save(actor, a, { aadhaar, expectedUpdatedAt: null });
    await statutoryService.save(actor, a, { aadhaar: "", expectedUpdatedAt: first.updatedAt });
    expect(await one("SELECT aadhaar_enc, aadhaar_last4, aadhaar_hash FROM person_statutory WHERE person_id = ?", [a])).toEqual({ aadhaar_enc: null, aadhaar_last4: null, aadhaar_hash: null });
    await expect(statutoryService.save(actor, b, { aadhaar, expectedUpdatedAt: null })).resolves.toBeDefined();
  });
});

describe("statutory: a hash collision never touches the other person's row (fix round 1)", () => {
  const RAW = "SELECT pan_enc, pan_last4, pan_hash, aadhaar_enc, aadhaar_last4, aadhaar_hash, passport_enc, passport_last4, pf_status, updated_by, updated_at FROM person_statutory WHERE person_id = ?";
  const rowCount = (personId) => one("SELECT COUNT(*) AS n FROM person_statutory WHERE person_id = ?", [personId]);

  it("through the service: B (no row yet) saving A's PAN is refused; A's row is unchanged; B gets no row, no token, no audit", async () => {
    const a = await newPerson();
    const b = await newPerson();
    const pan = freshPan();
    await statutoryService.save(actor, a, { pan, expectedUpdatedAt: null });
    const before = await one(RAW, [a]);
    await expect(statutoryService.save(actor, b, { pan, aadhaar: freshAadhaar(), passport: "M1234567", pfStatus: true, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "CONFLICT", message: "This number is already recorded for another person." });
    expect(await one(RAW, [a])).toEqual(before);
    expect(await rowCount(b)).toMatchObject({ n: 0 });
  });

  it("through the service with the pre-check missing (the race): the INSERT itself hits the UNIQUE index -> the same conflict, A unchanged, nothing for B", async () => {
    const a = await newPerson();
    const b = await newPerson();
    const pan = freshPan();
    await statutoryService.save(actor, a, { pan, expectedUpdatedAt: null });
    const before = await one(RAW, [a]);
    sensitiveRepository.findStatutoryHashOwner.mockResolvedValueOnce(null); // B's snapshot does not see A's commit yet
    await expect(statutoryService.save(actor, b, { pan, aadhaar: freshAadhaar(), passport: "N1234567", pfStatus: true, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "CONFLICT", message: "This number is already recorded for another person." });
    expect(await one(RAW, [a])).toEqual(before);
    expect(await rowCount(b)).toMatchObject({ n: 0 });
    expect(await one("SELECT COUNT(*) AS n FROM person_profile_sections WHERE person_id = ? AND section = 'STATUTORY'", [b])).toMatchObject({ n: 0 });
    // B has no CREATE / SENSITIVE_READ row; only the refusal, recorded outside the rolled-back transaction, naming the kind only.
    const rowsB = await auditRows("person_statutory", b);
    expect(rowsB.map((row) => [row.event_type, row.summary])).toEqual([["PERMISSION_DENIED", "Refused duplicate statutory number (pan)"]]);
    expect(JSON.stringify(rowsB)).not.toContain(pan);
    expect(JSON.stringify(rowsB)).not.toContain(before.pan_hash);
  });

  it("repository level: an INSERT for B carrying A's pan_hash rejects with ER_DUP_ENTRY and leaves A's row unchanged", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await statutoryService.save(actor, a, { pan: freshPan(), passport: "P1234567", expectedUpdatedAt: null });
    const before = await one(RAW, [a]);
    const columns = { pan_enc: "v1:not:a:real", pan_last4: "ZZZZ", pan_hash: before.pan_hash, aadhaar_last4: "1111", passport_last4: "9999", pf_status: 1 };
    await expect(sensitiveRepository.insertStatutory(b, columns, actor.id)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(await one(RAW, [a])).toEqual(before);
    expect(await rowCount(b)).toMatchObject({ n: 0 });
  });

  it("repository level: an UPDATE of B's existing row to A's pan_hash rejects with ER_DUP_ENTRY; A and B are both unchanged", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await statutoryService.save(actor, a, { pan: freshPan(), expectedUpdatedAt: null });
    await statutoryService.save(actor, b, { uan: "100155556666", expectedUpdatedAt: null });
    const beforeA = await one(RAW, [a]);
    const beforeB = await one(RAW, [b]);
    await expect(sensitiveRepository.updateStatutory(b, { pan_enc: "v1:not:a:real", pan_last4: "ZZZZ", pan_hash: beforeA.pan_hash }, actor.id)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(await one(RAW, [a])).toEqual(beforeA);
    expect(await one(RAW, [b])).toEqual(beforeB);
  });

  it("repository level: updateStatutory reports 0 rows for a person without a row and creates nothing", async () => {
    const b = await newPerson();
    await expect(sensitiveRepository.updateStatutory(b, { pf_status: 1 }, actor.id)).resolves.toBe(0);
    expect(await rowCount(b)).toMatchObject({ n: 0 });
  });
});

describe("statutory: optimistic lock", () => {
  it("a second save made on the old token is refused and writes nothing", async () => {
    const personId = await newPerson();
    const first = await statutoryService.save(actor, personId, { uan: "100123456789", expectedUpdatedAt: null });
    const second = await statutoryService.save(actor, personId, { uan: "100123450000", expectedUpdatedAt: first.updatedAt });
    expect(Date.parse(second.updatedAt)).toBeGreaterThan(Date.parse(first.updatedAt));
    await expect(statutoryService.save(actor, personId, { uan: "100199999999", expectedUpdatedAt: first.updatedAt })).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(await one("SELECT uan_last4 FROM person_statutory WHERE person_id = ?", [personId])).toMatchObject({ uan_last4: "0000" });
    await expect(statutoryService.reveal(actor, personId, "uan")).resolves.toEqual({ value: "100123450000" });
  });

  it("the token lives in person_profile_sections under STATUTORY", async () => {
    const personId = await newPerson();
    const saved = await statutoryService.save(actor, personId, { pfStatus: true, expectedUpdatedAt: null });
    expect(await one("SELECT COUNT(*) AS n FROM person_profile_sections WHERE person_id = ? AND section = 'STATUTORY'", [personId])).toMatchObject({ n: 1 });
    expect((await statutoryService.get(actor, personId)).updatedAt).toBe(saved.updatedAt);
  });
});

describe("statutory: one key is not enough", () => {
  it("without the switch the section is restricted and a forged save is refused", async () => {
    const personId = await newPerson();
    const noSwitch = { ...actor, sensitiveAccess: false };
    await expect(statutoryService.get(noSwitch, personId)).resolves.toEqual({ restricted: true });
    await expect(statutoryService.save(noSwitch, personId, { pan: freshPan(), expectedUpdatedAt: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await one("SELECT COUNT(*) AS n FROM person_statutory WHERE person_id = ?", [personId])).toMatchObject({ n: 0 });
  });
});

describe("bank", () => {
  it("round trip: the account number is encrypted at rest, the rest is plain; reveal and the lock work", async () => {
    const personId = await newPerson();
    const saved = await bankService.save(actor, personId, { bankId, branch: "Kollam", accountNo: "5566 7788 9900", ifsc: "fdrl0001234", salaryType: "Transfer", expectedUpdatedAt: null });
    const raw = await one("SELECT bank_id, branch, account_no_enc, account_no_last4, ifsc, salary_type FROM person_bank WHERE person_id = ?", [personId]);
    expect(raw.account_no_enc.startsWith("v1:")).toBe(true);
    expect(raw.account_no_enc).not.toContain("556677889900");
    expect(raw).toMatchObject({ bank_id: bankId, branch: "Kollam", account_no_last4: "9900", ifsc: "FDRL0001234", salary_type: "Transfer" });
    await expect(bankService.get(actor, personId)).resolves.toEqual({
      restricted: false,
      updatedAt: saved.updatedAt,
      fields: { bankId, branch: "Kollam", accountNo: { present: true, last4: "9900" }, ifsc: "FDRL0001234", salaryType: "Transfer" },
    });
    await expect(bankService.reveal(actor, personId, "account_no")).resolves.toEqual({ value: "556677889900" });
    await expect(bankService.save(actor, personId, { branch: "Other", expectedUpdatedAt: null })).rejects.toMatchObject({ code: "CONFLICT" });
    const rows = await auditRows("person_bank", personId);
    expect(rows.map((row) => row.event_type)).toEqual(["CREATE", "SENSITIVE_READ", "SENSITIVE_READ"]);
    expect(JSON.stringify(rows)).not.toContain("556677889900");
    expect(JSON.stringify(rows)).not.toContain(raw.account_no_enc);
  });
});
