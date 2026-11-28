import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, roleId, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

let CAMPUS;
let EMPLOYEE;
let EARNING_TYPE;
let HEAD;

const insertType = (name, kind = "EARNING") => db.execute("INSERT INTO earn_types (campus_id, name, kind) VALUES (?, ?, ?)", [CAMPUS, name, kind]);
const insertHead = (name, typeId = EARNING_TYPE) => db.execute("INSERT INTO pay_heads (campus_id, earn_type_id, name) VALUES (?, ?, ?)", [CAMPUS, typeId, name]);
const insertLine = (amount, from = "2026-02-01", to = null, extra = {}) =>
  db.execute("INSERT INTO employee_pay_lines (employee_id, pay_head_id, amount, effective_from, effective_to, voided_at, voided_by) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    EMPLOYEE, HEAD, amount, from, to, extra.voidedAt ?? null, extra.voidedBy ?? null,
  ]);

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[org]] = await db.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Wage schema")]);
  EMPLOYEE = await createTestEmployee({ campusId: CAMPUS, personId: person.insertId, organizationId: org.id, termStart: "2026-01-05" });
  const [[type]] = await db.query("SELECT id FROM earn_types WHERE campus_id = ? AND kind = 'EARNING' ORDER BY id LIMIT 1", [CAMPUS]);
  EARNING_TYPE = type.id;
  const [head] = await insertHead(unique("Head"));
  HEAD = head.insertId;
});
afterAll(closePool);

// Migration 0072 against a real MySQL.
describe("migration 0072 — earn types, pay heads and pay lines", () => {
  it("has the three InteliQo earn types for the campus", async () => {
    const [rows] = await db.query("SELECT name, kind FROM earn_types WHERE campus_id = ? AND name IN ('Fixed wages', 'Earnings', 'Deductions') ORDER BY id", [CAMPUS]);
    expect(rows).toEqual([
      { name: "Fixed wages", kind: "EARNING" },
      { name: "Earnings", kind: "EARNING" },
      { name: "Deductions", kind: "DEDUCTION" },
    ]);
  });

  it("has the nine InteliQo pay heads under the right earn types, with their legacy PF / ESI tags and no other tag", async () => {
    const [rows] = await db.query(
      `SELECT h.name, t.name AS earn_type, h.nature, h.legacy_id, h.is_code_wage, h.in_pf_wages, h.in_esi_wages, h.in_pt_base, h.in_lwf_base, h.in_tds_taxable, h.in_bonus_base, h.in_gratuity_base
         FROM pay_heads h JOIN earn_types t ON t.id = h.earn_type_id WHERE h.campus_id = ? AND h.legacy_id IN (1, 2, 3, 4, 5, 6, 8, 9, 10) ORDER BY h.legacy_id`,
      [CAMPUS],
    );
    expect(rows.map((r) => [r.legacy_id, r.name, r.earn_type])).toEqual([
      [1, "Refreshment allowance", "Earnings"],
      [2, "House rent allowance (HRA)", "Earnings"],
      [3, "Others", "Earnings"],
      [4, "Travelling allowance (TA)", "Earnings"],
      [5, "Basic + DA", "Fixed wages"],
      [6, "Fixed OT", "Earnings"],
      [8, "Apprenticeship deduction", "Deductions"],
      [9, "Stipend", "Earnings"],
      [10, "Hostel fee", "Deductions"],
    ]);
    const basic = rows.find((r) => r.legacy_id === 5);
    expect(basic).toMatchObject({ nature: "FIXED", is_code_wage: 1, in_pf_wages: 1, in_esi_wages: 1, in_pt_base: 0, in_lwf_base: 0 });
    expect(rows.filter((r) => r.in_esi_wages === 1).map((r) => r.legacy_id)).toEqual([2, 3, 5, 6]); // HRA, Others, Basic + DA, Fixed OT
    expect(rows.filter((r) => r.in_pf_wages === 1).map((r) => r.legacy_id)).toEqual([5]);
    // The tags with no legacy source stay off, and a deduction head carries no treatment at all.
    for (const r of rows) expect([r.in_tds_taxable, r.in_bonus_base, r.in_gratuity_base], r.name).toEqual([0, 0, 0]);
    for (const r of rows.filter((x) => x.earn_type === "Deductions")) expect([r.is_code_wage, r.in_pf_wages, r.in_esi_wages, r.in_pt_base, r.in_lwf_base], r.name).toEqual([0, 0, 0, 0, 0]);
  });

  it("refuses a second earn type with the same name in the campus, ignoring case, and a kind outside the list", async () => {
    const name = unique("Type");
    await insertType(name);
    await expect(insertType(name.toLowerCase())).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertType(unique("Bad kind"), "BONUS")).rejects.toBeTruthy();
  });

  it("refuses a second pay head with the same name in the campus", async () => {
    const name = unique("Head dup");
    await insertHead(name);
    await expect(insertHead(name)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("stores every treatment flag as 0 and the nature as FIXED unless told otherwise", async () => {
    const [[row]] = await db.query("SELECT nature, is_code_wage, in_pf_wages, in_esi_wages, in_pt_base, in_lwf_base, in_tds_taxable, in_bonus_base, in_gratuity_base, is_active FROM pay_heads WHERE id = ?", [HEAD]);
    expect(row).toEqual({ nature: "FIXED", is_code_wage: 0, in_pf_wages: 0, in_esi_wages: 0, in_pt_base: 0, in_lwf_base: 0, in_tds_taxable: 0, in_bonus_base: 0, in_gratuity_base: 0, is_active: 1 });
  });

  it("round-trips an amount as an exact string", async () => {
    const [result] = await insertLine("1234.50", "2026-03-01");
    const [[row]] = await db.query("SELECT amount FROM employee_pay_lines WHERE id = ?", [result.insertId]);
    expect(row.amount).toBe("1234.50");
  });

  it("refuses a zero or negative amount and an end before the start", async () => {
    await expect(insertLine("0", "2026-04-01")).rejects.toBeTruthy();
    await expect(insertLine("-5.00", "2026-04-01")).rejects.toBeTruthy();
    await expect(insertLine("100.00", "2026-04-10", "2026-04-09")).rejects.toBeTruthy();
    await expect(insertLine("100.00", "2026-04-10", "2026-04-10")).resolves.toBeTruthy();
  });

  it("has the replaces_line_id column, a nullable foreign key to another pay line", async () => {
    const [[col]] = await db.query("SELECT is_nullable AS nullable FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'employee_pay_lines' AND column_name = 'replaces_line_id'");
    expect(col.nullable).toBe("YES");
    const [[fk]] = await db.query("SELECT COUNT(*) AS n FROM information_schema.key_column_usage WHERE table_schema = DATABASE() AND table_name = 'employee_pay_lines' AND column_name = 'replaces_line_id' AND referenced_table_name = 'employee_pay_lines'");
    expect(Number(fk.n)).toBe(1);
  });

  it("voided_at and voided_by are set together or not at all", async () => {
    await expect(insertLine("100.00", "2026-05-01", null, { voidedAt: "2026-05-02 10:00:00.000" })).rejects.toBeTruthy();
    await expect(insertLine("100.00", "2026-05-01", null, { voidedBy: 1 })).rejects.toBeTruthy();
    const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
    await expect(insertLine("100.00", "2026-05-01", null, { voidedAt: "2026-05-02 10:00:00.000", voidedBy: user.id })).resolves.toBeTruthy();
  });

  it("has the new rights, held by ADMIN and SUPER_ADMIN and not by VIEWER", async () => {
    const codes = ["HR.EARNTYPE.ACCESS", "HR.EARNTYPE.VIEW", "HR.EARNTYPE.ADD", "HR.EARNTYPE.EDIT", "HR.PAYHEAD.ACCESS", "HR.PAYHEAD.VIEW", "HR.PAYHEAD.ADD", "HR.PAYHEAD.EDIT", "HR.WAGE.ACCESS", "PAYROLL.EDIT"];
    const marks = codes.map(() => "?").join(", ");
    const [[all]] = await db.query(`SELECT COUNT(*) AS n FROM permissions WHERE code IN (${marks})`, codes);
    expect(Number(all.n)).toBe(codes.length);
    for (const role of ["ADMIN", "SUPER_ADMIN"]) {
      const [[held]] = await db.query(`SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND p.code IN (${marks})`, [await roleId(role), ...codes]);
      expect(Number(held.n), role).toBe(codes.length);
    }
    const [[viewer]] = await db.query(`SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND p.code IN (${marks})`, [await roleId("VIEWER"), ...codes]);
    expect(Number(viewer.n)).toBe(0);
  });
});
