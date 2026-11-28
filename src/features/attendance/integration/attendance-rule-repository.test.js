import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as repo from "@/features/attendance/repositories/attendanceRuleRepository";
import { attendanceRuleService } from "@/features/attendance/services/attendanceRuleService";
import { DEFAULT_RULE_VALUES } from "@/features/attendance/constants/attendance-rule-constants";
import { campusId, closePool, createUserWithRole, unique } from "../../../../test-support/integration-db.js";
import { actorFor } from "../../../../test-support/integration-actor.js";

// A denied check reads the request context (the audit row keeps the address); outside a request there is none.
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

let CAMPUS;
let ORG_A;
let ORG_B;
let actor;
const made = [];

const data = (over = {}) => ({ campusId: CAMPUS, code: unique("RR").slice(0, 20), name: unique("Rule"), organizationId: null, ...DEFAULT_RULE_VALUES, isActive: false, createdBy: null, ...over });
const add = async (over) => {
  const id = await repo.insertRow(data(over));
  made.push(id);
  return id;
};

beforeAll(async () => {
  CAMPUS = await campusId();
  const [orgs] = await db.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 2", [CAMPUS]);
  [ORG_A, ORG_B] = orgs.map((o) => Number(o.id));
  actor = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
  // Rules of an organization made by earlier runs would make "active" collide: start clean (only rows this file creates are named RR_...).
  await db.execute("DELETE FROM attendance_rules WHERE campus_id = ? AND code LIKE 'RR\\_%'", [CAMPUS]);
});
afterAll(async () => {
  await db.execute("DELETE FROM attendance_rules WHERE campus_id = ? AND code LIKE 'RR\\_%'", [CAMPUS]);
  await closePool();
});

describe("attendanceRuleRepository", () => {
  it("inserts and reads a rule back in camelCase with a token", async () => {
    const id = await add({ organizationId: ORG_A, lateGraceDayMinutes: 45, lateGraceMonthMinutes: 120, latePenalty: "NONE" });
    const rule = await repo.getRow(id);
    expect(rule).toMatchObject({ id, campusId: CAMPUS, organizationId: ORG_A, lateGraceDayMinutes: 45, lateGraceMonthMinutes: 120, latePenalty: "NONE", earlyPenalty: "HALF_DAY", isActive: false });
    expect(rule.updatedToken).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(rule.organizationName).toBeTruthy();
  });

  it("the token moves forward on every update", async () => {
    const id = await add({ organizationId: ORG_A });
    const before = await repo.getRow(id);
    await repo.updateRow(id, { ...before, name: "Renamed" }, null);
    const after = await repo.getRow(id);
    expect(after.name).toBe("Renamed");
    expect(after.updatedToken > before.updatedToken).toBe(true);
  });

  it("lists the default first, bounded, and counts", async () => {
    const rows = await repo.listRows(CAMPUS, { limit: 5, offset: 0 });
    expect(rows.length).toBeLessThanOrEqual(5);
    expect(rows[0].organizationId).toBeNull();
    expect(await repo.countRows(CAMPUS)).toBeGreaterThanOrEqual(1);
  });

  it("finds the active rule of a scope, leaving one row out, and null for the default scope", async () => {
    const id = await add({ organizationId: ORG_A, isActive: true });
    expect((await repo.findActiveForScope(CAMPUS, ORG_A))?.id).toBe(id);
    expect(await repo.findActiveForScope(CAMPUS, ORG_A, id)).toBeNull();
    expect((await repo.findActiveForScope(CAMPUS, null))?.code).toBe("DEFAULT");
    await repo.updateRow(id, { ...(await repo.getRow(id)), isActive: false }, null);
    expect(await repo.findActiveForScope(CAMPUS, ORG_A)).toBeNull();
  });

  it("organizationInCampus and findByCode", async () => {
    expect(await repo.organizationInCampus(CAMPUS, ORG_A)).toBe(true);
    expect(await repo.organizationInCampus(CAMPUS, 999_999_999)).toBe(false);
    const code = unique("RR").slice(0, 20);
    expect(await repo.findByCode(CAMPUS, code)).toBeNull();
    const id = await add({ code });
    expect(await repo.findByCode(CAMPUS, code)).toBe(id);
  });

  it("getRowForUpdate reads inside a transaction", async () => {
    const id = await add({});
    const row = await withTransaction((conn) => repo.getRowForUpdate(id, conn));
    expect(row.id).toBe(id);
  });
});

describe("attendanceRuleService against the real database", () => {
  it("resolves the seeded default for an organization that has no rule, and its own rule once it has one", async () => {
    const orgWithout = ORG_B ?? ORG_A;
    await db.execute("UPDATE attendance_rules SET is_active = 0 WHERE campus_id = ? AND organization_id = ? AND code LIKE 'RR\\_%'", [CAMPUS, orgWithout]);
    const dflt = await attendanceRuleService.resolveForOrganization(CAMPUS, orgWithout);
    expect(dflt.ruleCode).toBe("DEFAULT");
    const created = await attendanceRuleService.create(actor, { ...data({ organizationId: orgWithout, isActive: true, lateGraceDayMinutes: 20, lateGraceMonthMinutes: 60 }), code: unique("RR").slice(0, 20) });
    made.push(created.id);
    const own = await attendanceRuleService.resolveForOrganization(CAMPUS, orgWithout);
    expect(own).toMatchObject({ ruleCode: created.code, lateGraceDayMinutes: 20, lateGraceMonthMinutes: 60 });
  });

  it("refuses a second active rule for the same organization with a message, and allows it after the first is switched off", async () => {
    const org = ORG_A;
    await db.execute("UPDATE attendance_rules SET is_active = 0 WHERE campus_id = ? AND organization_id = ? AND code LIKE 'RR\\_%'", [CAMPUS, org]);
    const first = await attendanceRuleService.create(actor, { ...data({ organizationId: org, isActive: true }), code: unique("RR").slice(0, 20) });
    made.push(first.id);
    await expect(attendanceRuleService.create(actor, { ...data({ organizationId: org, isActive: true }), code: unique("RR").slice(0, 20) })).rejects.toMatchObject({ code: "CONFLICT", message: "An active rule already exists for this organization." });
    const row = await repo.getRow(first.id);
    await attendanceRuleService.update(actor, first.id, { ...row, expectedUpdatedAt: row.updatedToken, isActive: false });
    const second = await attendanceRuleService.create(actor, { ...data({ organizationId: org, isActive: true }), code: unique("RR").slice(0, 20) });
    made.push(second.id);
    expect(second.id).toBeGreaterThan(first.id);
  });

  it("the default rule cannot be switched off or given an organization, and a stale save is refused", async () => {
    const [[row]] = await db.query("SELECT id FROM attendance_rules WHERE campus_id = ? AND code = 'DEFAULT'", [CAMPUS]);
    const dflt = await repo.getRow(Number(row.id));
    await expect(attendanceRuleService.update(actor, dflt.id, { ...dflt, expectedUpdatedAt: dflt.updatedToken, isActive: false })).rejects.toMatchObject({ message: "The default rule cannot be switched off." });
    await expect(attendanceRuleService.update(actor, dflt.id, { ...dflt, expectedUpdatedAt: dflt.updatedToken, organizationId: ORG_A })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(attendanceRuleService.update(actor, dflt.id, { ...dflt, expectedUpdatedAt: "2000-01-01T00:00:00.000Z", name: "Changed" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("a user without the rights is refused (no right at all)", async () => {
    const nobody = await actorFor(await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS }), CAMPUS);
    await expect(attendanceRuleService.list(nobody)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(attendanceRuleService.create(nobody, data())).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
