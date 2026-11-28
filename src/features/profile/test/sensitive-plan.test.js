import { describe, expect, it } from "vitest";
import { assertSelectOnly } from "@/features/hr-master/import/sql-guard";
import { ALL_SENSITIVE_QUERIES, personalQuery, pfesiQuery } from "../import/sensitive-queries";
import {
  applyBank,
  bankFields,
  buildBankIndex,
  cleanValue,
  dropDuplicateHashes,
  mergeSensitivePlans,
  planSensitive,
  statutoryFields,
} from "../import/sensitive-plan";

// FAKE, obviously invalid sample values only (format-valid shapes, never real data).
const PAN = "AAAAA0000A";
const PAN2 = "BBBBB1111B";
const PASSPORT = "A0000000";
const UAN = "111111111111";
const IFSC = "AAAA0000001";
const ACCOUNT = "111111111111";

const personal = (patch = {}) => ({ em_id: 1, em_pan_no: PAN, em_passport_no: null, em_bank: 5, em_account_no: ACCOUNT, em_ifsc: IFSC, salarytype: 0, ...patch });
const pfesi = (patch = {}) => ({ em_id: 1, em_pf_status: 1, em_pf_no: "XX/XXX/0000000", em_uan_no: UAN, em_esi_status: 0, em_esi_no: "", ...patch });
const codes = (plan) => plan.issues.map((i) => i.code);

describe("the legacy sensitive queries", () => {
  it("are SELECT / SHOW only and never read Aadhaar, NPS, LWF, licence or the bank branch", () => {
    for (const sql of ALL_SENSITIVE_QUERIES) {
      expect(() => assertSelectOnly(sql)).not.toThrow();
      expect(sql).not.toMatch(/adhar|aadhaar|nps|lwf|licen|branch/i);
    }
  });

  it("leave out an optional column the snapshot lacks and refuse a missing required one", () => {
    expect(personalQuery(["em_id", "em_pan_no", "em_bank", "em_account_no", "em_ifsc"]).sql).not.toMatch(/passport|salarytype/);
    expect(() => personalQuery(["em_id"])).toThrow(/required column/);
    expect(() => pfesiQuery(["em_id", "em_pf_no"])).toThrow(/required column/);
  });
});

describe("cleanValue", () => {
  it("treats blanks, zeros, marks and placeholder words as empty, case-insensitively", () => {
    expect(cleanValue("  ").kind).toBe("empty");
    for (const v of ["0", "000000", "--", "...", "/", "0-0", "NA", "n/a", "Nil", "NULL", "none", "Not Available", "applied", "PENDING", "-"]) expect(cleanValue(v).kind).toBe("placeholder");
    expect(cleanValue(" AB  12 ")).toEqual({ kind: "value", value: "AB 12" });
  });
});

describe("planSensitive", () => {
  it("imports valid values normalised the way the app does", () => {
    const plan = planSensitive(1, personal({ em_pan_no: " aaaaa 0000-a ", em_account_no: "1111-1111 1111" }), [pfesi()]);
    expect(plan.statutory).toMatchObject({ pan: PAN, uan: UAN, pfNo: "XX/XXX/0000000", pfStatus: 1, esiStatus: 0 });
    expect(plan.bank).toMatchObject({ accountNo: ACCOUNT, ifsc: IFSC, bankSlno: 5 });
    expect(plan.issues).toEqual([]);
  });

  it("never imports a value that fails the app's format, flags it, and still loads the other fields", () => {
    const plan = planSensitive(1, personal({ em_pan_no: "AAAAA00000", em_account_no: "12345", em_ifsc: "AAAA1000001", em_passport_no: "AB123456" }), [pfesi({ em_uan_no: "12345" })]);
    expect(plan.statutory.pan).toBeNull();
    expect(plan.statutory.uan).toBeNull();
    expect(plan.statutory.passport).toBeNull();
    expect(plan.bank.accountNo).toBeNull();
    expect(plan.bank.ifsc).toBeNull();
    expect(codes(plan)).toEqual(expect.arrayContaining(["bad_pan", "bad_uan", "bad_passport", "bad_account", "bad_ifsc"]));
    expect(plan.statutory.pfNo).toBe("XX/XXX/0000000");
  });

  it("rejects a scientific-notation account number and never reads Aadhaar", () => {
    const plan = planSensitive(1, personal({ em_account_no: "1.11111E+11", em_adhar_no: "234567890123" }), []);
    expect(plan.bank.accountNo).toBeNull();
    expect(codes(plan)).toContain("bad_account");
    expect(JSON.stringify(plan)).not.toContain("234567890123");
    expect(plan.statutory).not.toHaveProperty("aadhaar");
  });

  it("counts placeholders and empties without an issue and records length buckets for bad values only (no values in stats)", () => {
    const plan = planSensitive(1, personal({ em_pan_no: "NA", em_account_no: "", em_ifsc: "0000" }), [pfesi({ em_uan_no: "12345" })]);
    expect(codes(plan)).not.toContain("bad_pan");
    const kinds = plan.stats.map((s) => `${s.field}:${s.kind}`);
    expect(kinds).toEqual(expect.arrayContaining(["pan:placeholder:na", "accountNo:empty", "ifsc:placeholder:zeros_or_marks", "uan:bad"]));
    expect(plan.stats.find((s) => s.field === "uan" && s.kind === "bad").length).toBe("<6");
    expect(JSON.stringify(plan.stats)).not.toMatch(/12345|AAAAA/);
  });

  it("maps PF / ESI status: 1/Y/YES -> 1, empty and the no-words -> 0, anything else -> 0 with a code", () => {
    const status = (v) => planSensitive(1, personal(), [pfesi({ em_pf_status: v })]);
    for (const v of ["1", "y", "YES", 1]) expect(status(v).statutory.pfStatus).toBe(1);
    for (const v of ["0", "N", "no", 0]) expect(status(v).statutory.pfStatus).toBe(0);
    expect(status("").statutory.pfStatus).toBeNull();
    const odd = status("maybe");
    expect(odd.statutory.pfStatus).toBe(0);
    expect(codes(odd)).toContain("bad_pf_status");
  });

  it("two pfesi rows for one employee: the later row wins and a different value is a conflict", () => {
    const plan = planSensitive(1, personal(), [pfesi({ em_uan_no: UAN }), pfesi({ em_uan_no: "222222222222" })]);
    expect(plan.statutory.uan).toBe("222222222222");
    expect(codes(plan)).toEqual(expect.arrayContaining(["duplicate_pfesi_row", "conflict_uan"]));
  });

  it("counts salarytype without mapping it (no salary-type master carries a legacy id)", () => {
    const plan = planSensitive(1, personal({ salarytype: 3 }), [pfesi({ em_pf_status: 0 })]);
    expect(plan.stats).toContainEqual({ field: "salary_type", kind: "unmapped" });
    expect(plan.bank).not.toHaveProperty("salaryType");
  });
});

describe("mergeSensitivePlans", () => {
  it("rehired: the latest employment's non-empty value wins and a different older value is a conflict code", () => {
    const newest = planSensitive(20, personal({ em_pan_no: "", em_account_no: "222222222222" }), []);
    const older = planSensitive(10, personal({ em_pan_no: PAN, em_account_no: ACCOUNT }), []);
    const person = mergeSensitivePlans([newest, older]);
    expect(person.statutory.pan).toBe(PAN); // newest has none: the older one fills it
    expect(person.bank.accountNo).toBe("222222222222");
    expect(person.issues.map((i) => i.code)).toContain("conflict_accountNo");
    expect(person.emIds).toEqual([20, 10]);
  });

  it("flags status without a number, a number without status, and a value too short for a last-four tail", () => {
    const a = mergeSensitivePlans([planSensitive(1, personal(), [pfesi({ em_pf_status: 1, em_pf_no: "", em_esi_status: 0, em_esi_no: "ESI12345" })])]);
    expect(a.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["status_without_number", "number_without_status"]));
    const b = mergeSensitivePlans([planSensitive(1, personal({ em_account_no: "123456" }), [pfesi({ em_pf_no: "PF1234" })])]);
    expect(b.issues.filter((i) => i.code === "short_for_tail").map((i) => i.field)).toEqual(expect.arrayContaining(["pfNo", "accountNo"]));
  });

  it("lists survivors by field name only; a status counts only when it is 1", () => {
    const person = mergeSensitivePlans([planSensitive(1, personal({ em_pan_no: "" }), [pfesi({ em_pf_no: "", em_uan_no: "", em_pf_status: 0 })])]);
    expect(statutoryFields(person)).toEqual([]);
    const full = mergeSensitivePlans([planSensitive(1, personal(), [pfesi()])]);
    expect(statutoryFields(full)).toEqual(["pan", "pfNo", "uan", "pfStatus"]);
    expect(bankFields(Object.assign(full, { bank: { ...full.bank, bankId: 9 } }))).toEqual(["bankId", "accountNo", "ifsc"]);
  });
});

describe("dropDuplicateHashes", () => {
  it("none of the people sharing a PAN gets it; rehired em_ids of ONE person are not a duplicate; the report lists em_ids only", () => {
    const a = mergeSensitivePlans([planSensitive(1, personal({ em_pan_no: PAN }), [])]);
    const b = mergeSensitivePlans([planSensitive(2, personal({ em_pan_no: PAN }), [])]);
    const c = mergeSensitivePlans([planSensitive(4, personal({ em_pan_no: PAN2 }), []), planSensitive(3, personal({ em_pan_no: PAN2 }), [])]);
    const conflicts = dropDuplicateHashes([a, b, c]);
    expect(a.statutory.pan).toBeNull();
    expect(b.statutory.pan).toBeNull();
    expect(c.statutory.pan).toBe(PAN2);
    expect(a.issues.map((i) => i.code)).toContain("duplicate_pan");
    expect(conflicts).toEqual([{ group: 1, field: "pan", em_id: 1 }, { group: 1, field: "pan", em_id: 2 }]);
    expect(JSON.stringify(conflicts)).not.toContain(PAN);
  });
});

describe("bank resolution", () => {
  const chams = [{ id: 100, name: "State Bank of India", legacy_id: 5 }, { id: 101, name: "Federal Bank", legacy_id: null }];
  const legacy = [
    { bank_slno: 5, bank_mastname: "SBI", bank_name: "State Bank of India", bank_ifsc: "AAAA0000000", bank_status: 1 },
    { bank_slno: 6, bank_mastname: "FEDERAL", bank_name: "federal  bank.", bank_ifsc: "BBBB0000000", bank_status: 1 },
    { bank_slno: 7, bank_mastname: "OTHER", bank_name: "Nowhere Bank", bank_ifsc: "CCCC0000000", bank_status: 1 },
  ];
  const index = buildBankIndex(chams, legacy);
  const person = (patch) => mergeSensitivePlans([planSensitive(1, personal(patch), [])]);

  it("resolves by slno -> legacy_id first", () => {
    const p = person({ em_bank: 5 });
    applyBank(p, index);
    expect(p.bank.bankId).toBe(100);
    expect(p.issues.map((i) => i.code)).not.toContain("unmapped_bank");
  });

  it("then by the legacy bank's name (case / space / punctuation-insensitive)", () => {
    const p = person({ em_bank: 6, em_ifsc: "BBBB0000001" });
    applyBank(p, index);
    expect(p.bank.bankId).toBe(101);
  });

  it("then by IFSC prefix; otherwise bank_id stays empty with unmapped_bank and no bank is created", () => {
    const byPrefix = person({ em_bank: 0, em_ifsc: "AAAA0000999" });
    applyBank(byPrefix, index);
    expect(byPrefix.bank.bankId).toBe(100);
    const none = person({ em_bank: 7, em_ifsc: "CCCC0000001" });
    applyBank(none, index);
    expect(none.bank.bankId).toBeNull();
    expect(none.bank.unmappedSlno).toBe(7);
    expect(none.issues.map((i) => i.code)).toContain("unmapped_bank");
  });

  it("flags an IFSC whose prefix disagrees with the resolved bank but still imports it", () => {
    const p = person({ em_bank: 5, em_ifsc: "ZZZZ0000001" });
    applyBank(p, index);
    expect(p.bank.bankId).toBe(100);
    expect(p.bank.ifsc).toBe("ZZZZ0000001");
    expect(p.issues.map((i) => i.code)).toContain("ifsc_bank_mismatch");
  });
});
