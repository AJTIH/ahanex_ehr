import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";

// The two restricted tables of migration 0050 (and the two new profile sections): the rules the database itself enforces.
let CAMPUS;

beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

async function newPerson() {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return Number(result.insertId);
}

// A 64-character hex string, unique per call (stands in for an HMAC-SHA256).
const hash = () => unique("h").replace(/[^a-z0-9]/gi, "").padEnd(64, "0").slice(-64);

const insertStatutory = (personId, panHash = null, aadhaarHash = null) =>
  db.execute("INSERT INTO person_statutory (person_id, pan_hash, aadhaar_hash) VALUES (?, ?, ?)", [personId, panHash, aadhaarHash]);

describe("migration 0050: the tables exist", () => {
  it.each(["person_statutory", "person_bank"])("%s is created", async (table) => {
    const [rows] = await db.execute("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?", [table]);
    expect(Number(rows[0].n)).toBe(1);
  });
});

describe("person_statutory", () => {
  it("refuses the same pan_hash on two persons", async () => {
    const a = await newPerson();
    const b = await newPerson();
    const h = hash();
    await insertStatutory(a, h);
    await expect(insertStatutory(b, h)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("accepts two persons with a NULL pan_hash", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await expect(insertStatutory(a, null)).resolves.toBeDefined();
    await expect(insertStatutory(b, null)).resolves.toBeDefined();
  });

  it("refuses the same aadhaar_hash on two persons", async () => {
    const a = await newPerson();
    const b = await newPerson();
    const h = hash();
    await insertStatutory(a, null, h);
    await expect(insertStatutory(b, null, h)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("accepts two persons with a NULL aadhaar_hash", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await expect(insertStatutory(a, null, null)).resolves.toBeDefined();
    await expect(insertStatutory(b, null, null)).resolves.toBeDefined();
  });

  it("refuses a person that does not exist", async () => {
    await expect(insertStatutory(999999999)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });

  it("defaults the four status flags to 0", async () => {
    const p = await newPerson();
    await insertStatutory(p);
    const [rows] = await db.execute("SELECT pf_status, esi_status, nps_status, lwf_status FROM person_statutory WHERE person_id = ?", [p]);
    expect(Object.values(rows[0]).map(Number)).toEqual([0, 0, 0, 0]);
  });

  it("stores a last four of 2 characters and reads it back without padding", async () => {
    const p = await newPerson();
    await db.execute("INSERT INTO person_statutory (person_id, pan_last4) VALUES (?, ?)", [p, "ab"]);
    const [rows] = await db.execute("SELECT pan_last4 FROM person_statutory WHERE person_id = ?", [p]);
    expect(rows[0].pan_last4).toBe("ab");
  });
});

describe("person_bank", () => {
  it("accepts a person with no bank and stores a 2-character last four unpadded", async () => {
    const p = await newPerson();
    await db.execute("INSERT INTO person_bank (person_id, account_no_last4) VALUES (?, ?)", [p, "ab"]);
    const [rows] = await db.execute("SELECT bank_id, account_no_last4 FROM person_bank WHERE person_id = ?", [p]);
    expect(rows[0].bank_id).toBeNull();
    expect(rows[0].account_no_last4).toBe("ab");
  });

  it("refuses a person that does not exist", async () => {
    await expect(db.execute("INSERT INTO person_bank (person_id) VALUES (?)", [999999999])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });

  it("refuses a bank that does not exist", async () => {
    const p = await newPerson();
    await expect(db.execute("INSERT INTO person_bank (person_id, bank_id) VALUES (?, ?)", [p, 999999999])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });

  it("accepts an existing bank", async () => {
    const p = await newPerson();
    const [bank] = await db.execute("INSERT INTO banks (campus_id, name) VALUES (?, ?)", [CAMPUS, unique("Bank")]);
    await expect(db.execute("INSERT INTO person_bank (person_id, bank_id) VALUES (?, ?)", [p, Number(bank.insertId)])).resolves.toBeDefined();
  });
});

describe("person_profile_sections", () => {
  const sql = "INSERT INTO person_profile_sections (person_id, section, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP(3))";

  it.each(["STATUTORY", "BANK"])("accepts the section %s", async (section) => {
    const p = await newPerson();
    await expect(db.execute(sql, [p, section])).resolves.toBeDefined();
  });

  it("still refuses an unknown section", async () => {
    const p = await newPerson();
    await expect(db.execute(sql, [p, "NOPE"])).rejects.toBeTruthy();
  });
});
