import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as repo from "@/features/wage/repositories/wageRepository";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

let CAMPUS;
let ORG;
let USER;
let HEAD_BASIC;
let HEAD_HOSTEL;

async function newEmployee(patch = {}) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Wage repo")]);
  const id = await createTestEmployee({ campusId: CAMPUS, personId: person.insertId, organizationId: ORG, termStart: "2026-01-05", ...patch });
  const [[dept]] = await db.query("SELECT id FROM departments WHERE organization_id = ? ORDER BY id LIMIT 1", [ORG]);
  const [[desg]] = await db.query("SELECT id FROM designations WHERE organization_id = ? ORDER BY id LIMIT 1", [ORG]);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-05')", [id, ORG, dept.id, desg.id]);
  return { id, departmentId: Number(dept.id) };
}

async function newHead(kind, name) {
  const [[type]] = await db.query("SELECT id FROM earn_types WHERE campus_id = ? AND kind = ? ORDER BY id LIMIT 1", [CAMPUS, kind]);
  const [head] = await db.execute("INSERT INTO pay_heads (campus_id, earn_type_id, name, is_code_wage) VALUES (?, ?, ?, ?)", [CAMPUS, type.id, name, kind === "EARNING" ? 1 : 0]);
  return Number(head.insertId);
}

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[org]] = await db.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
  ORG = org.id;
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  USER = user.id;
  HEAD_BASIC = await newHead("EARNING", unique("Basic"));
  HEAD_HOSTEL = await newHead("DEDUCTION", unique("Hostel"));
});
afterAll(closePool);

describe("wageRepository", () => {
  it("inserts a line and reads it back with the exact amount string, the head name, the kind and DATE text", async () => {
    const { id: employeeId } = await newEmployee();
    const lineId = await repo.insertLine({ employeeId, payHeadId: HEAD_BASIC, amount: "1234.50", effectiveFrom: "2026-02-01", createdBy: USER });
    const line = await repo.getLine(lineId);
    expect(line).toMatchObject({ id: lineId, employeeId, payHeadId: HEAD_BASIC, kind: "EARNING", isCodeWage: true, amount: "1234.50", effectiveFrom: "2026-02-01", effectiveTo: null, voidedAt: null });
    expect(typeof line.headName).toBe("string");
    expect(await repo.listLines(employeeId)).toHaveLength(1);
  });

  it("remembers the line a change replaced, and an add or a copy leaves it empty", async () => {
    const { id: employeeId } = await newEmployee();
    const first = await repo.insertLine({ employeeId, payHeadId: HEAD_BASIC, amount: "1000.00", effectiveFrom: "2026-02-01", createdBy: USER });
    const second = await repo.insertLine({ employeeId, payHeadId: HEAD_BASIC, amount: "1100.00", effectiveFrom: "2026-05-01", replacesLineId: first, createdBy: USER });
    expect((await repo.getLine(first)).replacesLineId).toBeNull();
    expect((await repo.getLine(second)).replacesLineId).toBe(first);
    await expect(repo.insertLine({ employeeId, payHeadId: HEAD_BASIC, amount: "1.00", effectiveFrom: "2026-06-01", replacesLineId: 999999999, createdBy: USER })).rejects.toBeTruthy(); // a foreign key
  });

  it("setEffectiveTo and voidLine change only those columns; voiding twice is harmless", async () => {
    const { id: employeeId } = await newEmployee();
    const lineId = await repo.insertLine({ employeeId, payHeadId: HEAD_BASIC, amount: "1000.00", effectiveFrom: "2026-02-01", createdBy: USER });
    await repo.setEffectiveTo(lineId, "2026-02-28");
    expect(await repo.getLine(lineId)).toMatchObject({ effectiveTo: "2026-02-28", amount: "1000.00", effectiveFrom: "2026-02-01" });
    await repo.setEffectiveTo(lineId, null);
    expect((await repo.getLine(lineId)).effectiveTo).toBeNull();
    await repo.voidLine(lineId, USER);
    const voided = await repo.getLine(lineId);
    expect(voided.voidedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(voided.amount).toBe("1000.00");
    await repo.voidLine(lineId, USER);
    expect((await repo.getLine(lineId)).voidedAt).toBe(voided.voidedAt);
  });

  it("listLinesOfHead is newest first and leaves out voided lines and other heads", async () => {
    const { id: employeeId } = await newEmployee();
    const first = await repo.insertLine({ employeeId, payHeadId: HEAD_BASIC, amount: "1000.00", effectiveFrom: "2026-02-01", createdBy: USER });
    const second = await repo.insertLine({ employeeId, payHeadId: HEAD_BASIC, amount: "1100.00", effectiveFrom: "2026-05-01", createdBy: USER });
    const mistake = await repo.insertLine({ employeeId, payHeadId: HEAD_BASIC, amount: "9999.00", effectiveFrom: "2026-06-01", createdBy: USER });
    await repo.voidLine(mistake, USER);
    await repo.insertLine({ employeeId, payHeadId: HEAD_HOSTEL, amount: "250.00", effectiveFrom: "2026-02-01", createdBy: USER });
    expect((await repo.listLinesOfHead(employeeId, HEAD_BASIC)).map((l) => l.id)).toEqual([second, first]);
  });

  it("countLinesByEmployee counts not-voided lines per term and leaves a term with none out", async () => {
    const a = await newEmployee();
    const b = await newEmployee();
    const c = await newEmployee();
    await repo.insertLine({ employeeId: a.id, payHeadId: HEAD_BASIC, amount: "1000.00", effectiveFrom: "2026-02-01", createdBy: USER });
    await repo.insertLine({ employeeId: a.id, payHeadId: HEAD_HOSTEL, amount: "250.00", effectiveFrom: "2026-02-01", createdBy: USER });
    const gone = await repo.insertLine({ employeeId: b.id, payHeadId: HEAD_BASIC, amount: "1000.00", effectiveFrom: "2026-02-01", createdBy: USER });
    await repo.voidLine(gone, USER);
    const counts = await repo.countLinesByEmployee([a.id, b.id, c.id]);
    expect(counts.get(a.id)).toBe(2);
    expect(counts.has(b.id)).toBe(false);
    expect(counts.has(c.id)).toBe(false);
    expect((await repo.countLinesByEmployee([])).size).toBe(0);
  });

  it("getSubject returns the term with its open assignment's department, and null for a missing id", async () => {
    const { id, departmentId } = await newEmployee();
    expect(await repo.getSubject(id)).toMatchObject({ id, campus_id: CAMPUS, status: "ACTIVE", term_start: "2026-01-05", department_id: departmentId, organization_id: ORG });
    expect(await repo.getSubject(999999999)).toBeNull();
  });

  it("lockTerm returns the status inside a transaction and null for a missing id", async () => {
    const { id } = await newEmployee();
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      expect(await repo.lockTerm(id, conn)).toMatchObject({ status: "ACTIVE" });
      expect(await repo.lockTerm(999999999, conn)).toBeNull();
      await conn.rollback();
    } finally {
      conn.release();
    }
  });
});
