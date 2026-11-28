import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as repo from "@/features/pay-head/repositories/payHeadRepository";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

let CAMPUS;
let EARNING_TYPE;
let DEDUCTION_TYPE;
let USER;

const flags = (patch = {}) => ({ isCodeWage: false, inPfWages: false, inEsiWages: false, inPtBase: false, inLwfBase: false, inTdsTaxable: false, inBonusBase: false, inGratuityBase: false, ...patch });

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[earning]] = await db.query("SELECT id FROM earn_types WHERE campus_id = ? AND kind = 'EARNING' ORDER BY id LIMIT 1", [CAMPUS]);
  const [[deduction]] = await db.query("SELECT id FROM earn_types WHERE campus_id = ? AND kind = 'DEDUCTION' ORDER BY id LIMIT 1", [CAMPUS]);
  EARNING_TYPE = earning.id;
  DEDUCTION_TYPE = deduction.id;
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  USER = user.id;
});
afterAll(closePool);

describe("payHeadRepository", () => {
  it("round-trips the flags, the nature and is_active, and joins the earn type", async () => {
    const name = unique("Head");
    const id = await repo.insertRow({ campusId: CAMPUS, earnTypeId: EARNING_TYPE, name, nature: "VARIABLE", ...flags({ isCodeWage: true, inPfWages: true, inGratuityBase: true }), createdBy: USER });
    const row = await repo.getRow(id);
    expect(row).toMatchObject({ name, nature: "VARIABLE", kind: "EARNING", is_code_wage: 1, in_pf_wages: 1, in_esi_wages: 0, in_gratuity_base: 1, is_active: 1 });
    await repo.updateRow(id, { earnTypeId: DEDUCTION_TYPE, name, nature: "FIXED", ...flags(), isActive: false, updatedBy: USER });
    const after = await repo.getRow(id);
    expect(after).toMatchObject({ kind: "DEDUCTION", nature: "FIXED", is_code_wage: 0, in_pf_wages: 0, is_active: 0 });
    expect((await repo.listActive(CAMPUS)).some((r) => r.id === id)).toBe(false);
    expect((await repo.listRows(CAMPUS)).some((r) => r.id === id)).toBe(true);
  });

  it("finds a name that differs only by case or spacing", async () => {
    const name = unique("Dup head");
    const id = await repo.insertRow({ campusId: CAMPUS, earnTypeId: EARNING_TYPE, name, nature: "FIXED", ...flags(), createdBy: USER });
    expect(await repo.findByName(CAMPUS, name.toLowerCase())).toEqual({ id });
    expect(await repo.findByName(CAMPUS, unique("Nothing"))).toBeNull();
  });

  it("counts pay lines of the head and ignores voided ones", async () => {
    const id = await repo.insertRow({ campusId: CAMPUS, earnTypeId: EARNING_TYPE, name: unique("Counted"), nature: "FIXED", ...flags(), createdBy: USER });
    expect(await repo.countLines(id)).toBe(0);
    const [[org]] = await db.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
    const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Head count")]);
    const employeeId = await createTestEmployee({ campusId: CAMPUS, personId: person.insertId, organizationId: org.id, termStart: "2026-01-05" });
    await db.execute("INSERT INTO employee_pay_lines (employee_id, pay_head_id, amount, effective_from) VALUES (?, ?, 1000.00, '2026-02-01')", [employeeId, id]);
    await db.execute("INSERT INTO employee_pay_lines (employee_id, pay_head_id, amount, effective_from, voided_at, voided_by) VALUES (?, ?, 900.00, '2026-01-10', NOW(3), ?)", [employeeId, id, USER]);
    expect(await repo.countLines(id)).toBe(1);
  });

  it("reads the earn type a head sits under", async () => {
    expect(await repo.getEarnType(DEDUCTION_TYPE)).toMatchObject({ id: DEDUCTION_TYPE, kind: "DEDUCTION", is_active: 1 });
    expect(await repo.getEarnType(999999999)).toBeNull();
  });
});
