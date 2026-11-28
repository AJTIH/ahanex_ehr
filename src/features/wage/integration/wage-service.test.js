import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const { wageService } = await import("@/features/wage/services/wageService");
const wageRepository = await import("@/features/wage/repositories/wageRepository");

let CAMPUS;
let ORG;
let HEAD;
let actor;

async function newEmployee() {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Wage service")]);
  const id = await createTestEmployee({ campusId: CAMPUS, personId: person.insertId, organizationId: ORG, termStart: "2026-01-05" });
  const [[dept]] = await db.query("SELECT id FROM departments WHERE organization_id = ? ORDER BY id LIMIT 1", [ORG]);
  const [[desg]] = await db.query("SELECT id FROM designations WHERE organization_id = ? ORDER BY id LIMIT 1", [ORG]);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-05')", [id, ORG, dept.id, desg.id]);
  return id;
}

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[org]] = await db.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
  ORG = org.id;
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  const [[type]] = await db.query("SELECT id FROM earn_types WHERE campus_id = ? AND kind = 'EARNING' ORDER BY id LIMIT 1", [CAMPUS]);
  const [head] = await db.execute("INSERT INTO pay_heads (campus_id, earn_type_id, name) VALUES (?, ?, ?)", [CAMPUS, type.id, unique("Head")]);
  HEAD = Number(head.insertId);
  // An actor holding both keys campus-wide, the way getCurrentUser() would build one.
  actor = {
    id: Number(user.id),
    activeCampusId: Number(CAMPUS),
    permissions: new Map([[Number(CAMPUS), new Set(["PAYROLL.VIEW", "PAYROLL.EDIT"])]]),
    scopedPermissions: new Map(),
    campusWideRoleCodes: [],
    sensitiveAccess: true,
  };
});
afterAll(closePool);

describe("wageService on MySQL", () => {
  it("adds, changes, ends and voids a line, and the history keeps every row", async () => {
    const employeeId = await newEmployee();
    const { id: first } = await wageService.addLine(actor, employeeId, { payHeadId: HEAD, amount: "1500.10", effectiveFrom: "2026-02-01" });
    const { id: second } = await wageService.changeLine(actor, first, { amount: "1700.00", effectiveFrom: "2026-04-01" });
    let lines = await wageRepository.listLines(employeeId);
    expect(lines.map((l) => [l.id, l.amount, l.effectiveFrom, l.effectiveTo])).toEqual([
      [first, "1500.10", "2026-02-01", "2026-03-31"],
      [second, "1700.00", "2026-04-01", null],
    ]);
    await wageService.voidLine(actor, second); // entered by mistake: the first line is open again
    lines = await wageRepository.listLines(employeeId);
    expect(lines.find((l) => l.id === first).effectiveTo).toBeNull();
    expect(lines.find((l) => l.id === second).voidedAt).not.toBeNull();
    await wageService.endLine(actor, first, { effectiveTo: "2026-06-30" });
    expect((await wageRepository.getLine(first)).effectiveTo).toBe("2026-06-30");
  });

  it("writes audit rows that carry the head and the action but no amount", async () => {
    const employeeId = await newEmployee();
    await wageService.addLine(actor, employeeId, { payHeadId: HEAD, amount: "98765.43", effectiveFrom: "2026-02-01" });
    const [rows] = await db.query("SELECT summary, new_values FROM audit_events WHERE entity_type = 'employee_pay_lines' AND entity_id = ?", [employeeId]);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/98765/);
  });

  it("two people changing the same head at once: one succeeds, the other gets a CONFLICT or a validation refusal, and there is never more than one open line", async () => {
    const employeeId = await newEmployee();
    const { id } = await wageService.addLine(actor, employeeId, { payHeadId: HEAD, amount: "1000.00", effectiveFrom: "2026-02-01" });
    const results = await Promise.allSettled([
      wageService.changeLine(actor, id, { amount: "1100.00", effectiveFrom: "2026-05-01" }),
      wageService.changeLine(actor, id, { amount: "1200.00", effectiveFrom: "2026-06-01" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected");
    expect(["CONFLICT", "VALIDATION_ERROR"]).toContain(failed.reason.code);
    const open = (await wageRepository.listLinesOfHead(employeeId, HEAD)).filter((l) => l.effectiveTo === null);
    expect(open).toHaveLength(1);
  });

  it("voiding a re-added line does not reopen the line HR had ended; voiding a changed line does", async () => {
    const ended = await newEmployee();
    const { id: a } = await wageService.addLine(actor, ended, { payHeadId: HEAD, amount: "1000.00", effectiveFrom: "2026-01-10" });
    await wageService.endLine(actor, a, { effectiveTo: "2026-06-30" });
    const { id: b } = await wageService.addLine(actor, ended, { payHeadId: HEAD, amount: "1100.00", effectiveFrom: "2026-07-01" });
    await wageService.voidLine(actor, b);
    expect((await wageRepository.getLine(a)).effectiveTo).toBe("2026-06-30"); // the End the user made stays

    const changed = await newEmployee();
    const { id: c } = await wageService.addLine(actor, changed, { payHeadId: HEAD, amount: "1000.00", effectiveFrom: "2026-01-10" });
    const { id: d } = await wageService.changeLine(actor, c, { amount: "1100.00", effectiveFrom: "2026-07-01" });
    expect((await wageRepository.getLine(d)).replacesLineId).toBe(c);
    await wageService.voidLine(actor, d);
    expect((await wageRepository.getLine(c)).effectiveTo).toBeNull(); // the change is undone
  });

  it("refuses a second open line of the same head", async () => {
    const employeeId = await newEmployee();
    await wageService.addLine(actor, employeeId, { payHeadId: HEAD, amount: "1000.00", effectiveFrom: "2026-02-01" });
    await expect(wageService.addLine(actor, employeeId, { payHeadId: HEAD, amount: "1100.00", effectiveFrom: "2026-03-01" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("get returns restricted without the switch and the exact totals with it", async () => {
    const employeeId = await newEmployee();
    await wageService.addLine(actor, employeeId, { payHeadId: HEAD, amount: "1500.10", effectiveFrom: "2026-02-01" });
    await expect(wageService.get({ ...actor, sensitiveAccess: false }, employeeId)).resolves.toEqual({ restricted: true });
    const detail = await wageService.get(actor, employeeId);
    expect(detail).toMatchObject({ restricted: false, grossAmount: "1500.10", recoveriesAmount: "0.00", netAmount: "1500.10" });
    const [[audit]] = await db.query("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = 'SENSITIVE_READ' AND entity_type = 'employee_pay_lines' AND entity_id = ?", [employeeId]);
    expect(Number(audit.n)).toBe(1);
  });
});
