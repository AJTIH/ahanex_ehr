import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one } from "../../../../test-support/integration-db.js";
import { createTestEmployee, nextEmployeeNo } from "../../../../test-support/employees.js";

let CAMPUS;
let ORG;
beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
});
afterAll(closePool);

const base = () => 6_000_000_000 + Math.floor(Math.random() * 1_000_000_000);
const insert = (emId, emNo, employeeId = null, evidence = "contract") =>
  db.execute("INSERT INTO legacy_employee_numbers (campus_id, legacy_em_id, legacy_em_no, employee_id, evidence) VALUES (?, ?, ?, ?, ?)", [CAMPUS, emId, emNo, employeeId, evidence]);

// Migration 0045 against a real MySQL.
describe("migration 0045 — legacy employee numbers", () => {
  it("keeps one row per person and number, and refuses the same pair twice", async () => {
    const em = base();
    await insert(em, 101);
    await insert(em, 102);
    await insert(em + 1, 101); // another person may have held the same number at another time
    await expect(insert(em, 101)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("allows a number that could not be placed (no term) and records why", async () => {
    const em = base();
    await insert(em, 5, null, "only in punch_master; dates overlap the next number");
    const row = await one("SELECT employee_id, evidence FROM legacy_employee_numbers WHERE legacy_em_id = ?", [em]);
    expect(row.employee_id).toBeNull();
    expect(row.evidence).toContain("punch_master");
  });

  it("links a number to a real term and refuses a term that does not exist", async () => {
    const personId = Number((await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, "Migration Test"]))[0].insertId);
    const termId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG, employeeNo: nextEmployeeNo() });
    await insert(base(), 7, termId);
    await expect(insert(base(), 8, 999_999_999)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });
});
