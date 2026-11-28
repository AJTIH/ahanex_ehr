import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { decryptValue, hashValue, last4 } from "@/lib/profile/profile-crypto";
import { planSensitive } from "../import/sensitive-plan";
import { SECTIONS, balanced, loadSensitive, verifySensitive } from "../../../../scripts/hr-import/sensitive-load-core.mjs";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

// The sensitive import core against the throwaway database with IN-MEMORY plans (no file, no legacy database). PROFILE_ENCRYPTION_KEY is the
// test key from vitest.integration.config.mjs. Every value below is a FAKE, format-valid shape.

let CAMPUS;
let nextEmId = 920_000_000 + (process.pid % 1000) * 1000;
let counter = 0;
const base = 710_000_000 + (process.pid % 100_000) * 10;
let knownBank; // CHAMS id of a bank with a legacy id

const letters = (n) => String.fromCharCode(65 + (n % 26)) + String.fromCharCode(65 + (Math.floor(n / 26) % 26));
const fakePan = () => {
  counter += 1;
  return `ZZ${letters(counter)}${letters(process.pid)}`.slice(0, 5) + String(1000 + (counter % 9000)).padStart(4, "0") + "Z";
};
const fakeAccount = () => String(300_000_000_000 + process.pid * 1000 + (counter += 1));
const fakeUan = () => String(500_000_000_000 + process.pid * 1000 + (counter += 1));

beforeAll(async () => {
  CAMPUS = await campusId();
  const [r] = await db.execute("INSERT INTO banks (campus_id, name, legacy_id) VALUES (?, ?, ?)", [CAMPUS, unique("Bank"), base + 1]);
  knownBank = Number(r.insertId);
});
afterAll(closePool);

async function newPerson(emIds = [(nextEmId += 1)]) {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Sensitive")]);
  const personId = Number(p.insertId);
  let day = 1;
  for (const emId of emIds) {
    await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, ?)", [CAMPUS, personId, emId, `20${String(10 + day).padStart(2, "0")}-01-01`]);
    day += 1;
  }
  return { personId, emIds };
}

const personalRow = (emId, patch = {}) => ({ em_id: emId, em_pan_no: fakePan(), em_passport_no: "", em_bank: base + 1, em_account_no: fakeAccount(), em_ifsc: "AAAA0000001", salarytype: 0, ...patch });
const pfesiRow = (emId, patch = {}) => ({ em_id: emId, em_pf_status: 1, em_pf_no: "XX/XXX/0000000", em_uan_no: fakeUan(), em_esi_status: 0, em_esi_no: "", ...patch });
const plan = (emId, personal = personalRow(emId), pf = [pfesiRow(emId)]) => planSensitive(emId, personal, pf);
const legacyBanks = () => [{ bank_slno: base + 1, bank_mastname: "X", bank_name: "X", bank_ifsc: "AAAA0000000", bank_status: 1 }];

async function run(entries, options = {}) {
  const conn = await db.getConnection();
  try {
    await conn.query("SET time_zone = '+00:00'");
    return await loadSensitive(conn, entries, { apply: true, campusId: CAMPUS, legacyBanks: legacyBanks(), ...options });
  } finally {
    conn.release();
  }
}
const countOf = async (table, personId) => Number((await one(`SELECT COUNT(*) n FROM ${table} WHERE person_id = ?`, [personId])).n);
const only = (emId) => ({ emId });

describe("loadSensitive", () => {
  it("loads both sections encrypted with the app's own crypto: decrypt, hash and last4 match; imported marker; section tokens", async () => {
    const { personId, emIds: [emId] } = await newPerson();
    const personal = personalRow(emId);
    const pf = pfesiRow(emId);
    const { counts } = await run([plan(emId, personal, [pf])], only(emId));
    for (const s of SECTIONS) expect(counts[s]).toMatchObject({ total: 1, loaded: 1 });
    const row = await one("SELECT * FROM person_statutory WHERE person_id = ?", [personId]);
    expect(decryptValue(row.pan_enc)).toBe(personal.em_pan_no);
    expect(row.pan_hash).toBe(hashValue(personal.em_pan_no, undefined, "pan"));
    expect(row.pan_last4).toBe(last4(personal.em_pan_no));
    expect(decryptValue(row.uan_enc)).toBe(pf.em_uan_no);
    expect(row).toMatchObject({ pf_status: 1, esi_status: 0, created_by: null, updated_by: null, aadhaar_enc: null, aadhaar_hash: null, nps_no_enc: null, lwf_no_enc: null });
    expect(row.licence_enc).toBeNull();
    const bank = await one("SELECT * FROM person_bank WHERE person_id = ?", [personId]);
    expect(decryptValue(bank.account_no_enc)).toBe(personal.em_account_no);
    expect(bank).toMatchObject({ bank_id: knownBank, ifsc: "AAAA0000001", branch: null, salary_type: null, created_by: null, updated_by: null });
    const tokens = (await db.query("SELECT section FROM person_profile_sections WHERE person_id = ?", [personId]))[0].map((r) => r.section).sort();
    expect(tokens).toEqual(["BANK", "STATUTORY"]);
    expect(balanced(counts)).toBe(true);
  });

  it("the audit rows name fields and codes only: no value, last4, hash or ciphertext", async () => {
    const { personId, emIds: [emId] } = await newPerson();
    const personal = personalRow(emId);
    const pf = pfesiRow(emId);
    await run([plan(emId, personal, [pf])], only(emId));
    const rows = (await db.query("SELECT summary, new_values FROM audit_events WHERE event_type = 'IMPORT' AND entity_id = ? AND entity_type IN ('person_statutory','person_bank')", [personId]))[0];
    expect(rows).toHaveLength(2);
    const text = rows.map((r) => `${r.summary} ${JSON.stringify(r.new_values)}`).join(" ");
    const row = await one("SELECT pan_enc, pan_hash FROM person_statutory WHERE person_id = ?", [personId]);
    for (const secret of [personal.em_pan_no, personal.em_account_no, pf.em_uan_no, "XX/XXX/0000000", last4(personal.em_pan_no), last4(personal.em_account_no), row.pan_enc, row.pan_hash]) expect(text).not.toContain(secret);
    expect(rows.find((r) => r.summary.includes("statutory")).new_values.fields).toEqual(expect.arrayContaining(["pan", "pfNo", "uan", "pfStatus"]));
  });

  it("a second run adds nothing: both sections report has_rows", async () => {
    const { personId, emIds: [emId] } = await newPerson();
    const entries = [plan(emId)];
    await run(entries, only(emId));
    const { counts, report } = await run(entries, only(emId));
    for (const s of SECTIONS) expect(counts[s]).toMatchObject({ loaded: 0, skipped: 1 });
    expect(report.every((r) => r.reason === "has_rows")).toBe(true);
    expect(await countOf("person_statutory", personId)).toBe(1);
  });

  it("a person with an app-typed statutory row keeps it; the bank section still loads", async () => {
    const { personId, emIds: [emId] } = await newPerson();
    await db.execute("INSERT INTO person_statutory (person_id, pf_status, created_by, updated_by) VALUES (?, 0, NULL, NULL)", [personId]);
    const { counts } = await run([plan(emId)], only(emId));
    expect(counts.statutory).toMatchObject({ skipped: 1, loaded: 0 });
    expect(counts.bank.loaded).toBe(1);
    expect((await one("SELECT pf_status, pan_enc FROM person_statutory WHERE person_id = ?", [personId]))).toMatchObject({ pf_status: 0, pan_enc: null });
  });

  it("a PAN shared by two people goes to neither; the rest of both rows loads; the conflicts hold em_ids only", async () => {
    const a = await newPerson();
    const b = await newPerson();
    const shared = fakePan();
    const entries = [plan(a.emIds[0], personalRow(a.emIds[0], { em_pan_no: shared })), plan(b.emIds[0], personalRow(b.emIds[0], { em_pan_no: shared }))];
    const { conflicts, counts, exceptions } = await run(entries, { limit: 1_000_000 });
    for (const who of [a, b]) {
      const row = await one("SELECT pan_enc, pan_hash, uan_enc FROM person_statutory WHERE person_id = ?", [who.personId]);
      expect(row.pan_enc).toBeNull();
      expect(row.pan_hash).toBeNull();
      expect(row.uan_enc).not.toBeNull();
    }
    expect(conflicts.filter((c) => [a.emIds[0], b.emIds[0]].includes(c.em_id))).toHaveLength(2);
    expect(JSON.stringify(conflicts)).not.toContain(shared);
    expect(exceptions.filter((e) => e.code === "duplicate_pan").map((e) => e.em_id)).toEqual(expect.arrayContaining([a.emIds[0], b.emIds[0]]));
    expect(balanced(counts)).toBe(true);
  });

  it("a PAN already held by another person in CHAMS is not written (duplicate_pan_existing) and the other fields load", async () => {
    const owner = await newPerson();
    const taken = fakePan();
    await db.execute("INSERT INTO person_statutory (person_id, pan_hash, created_by, updated_by) VALUES (?, ?, NULL, NULL)", [owner.personId, hashValue(taken, undefined, "pan")]);
    const { personId, emIds: [emId] } = await newPerson();
    const { exceptions } = await run([plan(emId, personalRow(emId, { em_pan_no: taken }))], only(emId));
    const row = await one("SELECT pan_enc, pan_hash, uan_enc FROM person_statutory WHERE person_id = ?", [personId]);
    expect(row.pan_hash).toBeNull();
    expect(row.uan_enc).not.toBeNull();
    expect(exceptions.map((e) => e.code)).toContain("duplicate_pan_existing");
  });

  it("an Emp ID with no person is skipped without an error", async () => {
    const emId = nextEmId + 7000;
    const { counts, report } = await run([plan(emId)]);
    expect(counts.statutory).toMatchObject({ total: 1, skipped: 1 });
    expect(report.find((r) => r.em_ids === emId)).toMatchObject({ result: "skipped", reason: "no_person" });
  });

  it("a dry run writes nothing and reports would load", async () => {
    const { personId, emIds: [emId] } = await newPerson();
    const { counts, report } = await run([plan(emId)], { apply: false, ...only(emId) });
    expect(counts.statutory.loaded).toBe(1);
    expect(report[0].result).toBe("would load");
    expect(await countOf("person_statutory", personId)).toBe(0);
    expect(await countOf("person_bank", personId)).toBe(0);
  });

  it("an unmapped bank leaves bank_id empty, creates no bank and is counted by legacy id", async () => {
    const { personId, emIds: [emId] } = await newPerson();
    const before = Number((await one("SELECT COUNT(*) n FROM banks")).n);
    const unknownSlno = base + 9;
    const { unmappedBanks } = await run([plan(emId, personalRow(emId, { em_bank: unknownSlno, em_ifsc: "QQQQ0000001" }))], only(emId));
    expect((await one("SELECT bank_id, ifsc FROM person_bank WHERE person_id = ?", [personId]))).toMatchObject({ bank_id: null, ifsc: "QQQQ0000001" });
    expect(Number((await one("SELECT COUNT(*) n FROM banks")).n)).toBe(before);
    expect(unmappedBanks[unknownSlno]).toBe(1);
  });

  it("rehired: the latest employment's non-empty value wins", async () => {
    const older = (nextEmId += 1);
    const newer = (nextEmId += 1);
    const { personId } = await newPerson([older, newer]); // the later start date is the newer Emp ID
    const oldAccount = fakeAccount();
    const newAccount = fakeAccount();
    await run([plan(older, personalRow(older, { em_account_no: oldAccount }), []), plan(newer, personalRow(newer, { em_account_no: newAccount }), [])], only(newer));
    expect(decryptValue((await one("SELECT account_no_enc FROM person_bank WHERE person_id = ?", [personId])).account_no_enc)).toBe(newAccount);
    expect(await countOf("person_bank", personId)).toBe(1);
  });

  it("a person whose every value is rejected is skipped as all_dropped and nothing is written", async () => {
    const { personId, emIds: [emId] } = await newPerson();
    const bad = plan(emId, personalRow(emId, { em_pan_no: "AAAAA", em_account_no: "12", em_ifsc: "x", em_bank: 0 }), []);
    const { counts, report, exceptions } = await run([bad], only(emId));
    expect(counts.statutory).toMatchObject({ loaded: 0, skipped: 1 });
    expect(report.find((r) => r.section === "statutory").reason).toBe("all_dropped");
    expect(exceptions.map((e) => e.code)).toEqual(expect.arrayContaining(["bad_pan", "bad_account", "bad_ifsc"]));
    expect(await countOf("person_statutory", personId)).toBe(0);
  });
});

describe("verifySensitive", () => {
  it("finds the imported rows matching and nothing unexplained; a tampered row is a sample mismatch", async () => {
    const { personId, emIds: [emId] } = await newPerson();
    const entries = [plan(emId)];
    await run(entries, only(emId));
    const conn = await db.getConnection();
    try {
      const ok = await verifySensitive(conn, entries, { campusId: CAMPUS, legacyBanks: legacyBanks(), sample: 1_000_000 });
      expect(ok.summary.statutory["sample mismatches"]).toBe(0);
      expect(ok.summary.statutory["sample matches"]).toBeGreaterThanOrEqual(1);
      await db.execute("UPDATE person_bank SET ifsc = 'ZZZZ0000009' WHERE person_id = ?", [personId]);
      const bad = await verifySensitive(conn, entries, { campusId: CAMPUS, legacyBanks: legacyBanks(), sample: 1_000_000 });
      expect(bad.mismatches).toBeGreaterThanOrEqual(1);
    } finally {
      conn.release();
    }
  });
});
