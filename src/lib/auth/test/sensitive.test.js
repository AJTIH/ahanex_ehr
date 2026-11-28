import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, makeActor } from "../../../../test-support/actors.js";

vi.mock("next/navigation", () => ({ forbidden: vi.fn(() => { throw new Error("FORBIDDEN_PAGE"); }), redirect: vi.fn() }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.7" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));

const { auditService } = await import("@/services/auditService");
const { auditSensitiveRead, canGrantSensitive, requireSensitive, requireSensitiveGrantor } = await import("@/lib/auth/sensitive");

beforeEach(() => vi.clearAllMocks());

describe("canGrantSensitive", () => {
  it("is true for a campus-wide Super Administrator or Administrator", () => {
    expect(canGrantSensitive(makeActor({ campusWideRoleCodes: ["SUPER_ADMIN"] }))).toBe(true);
    expect(canGrantSensitive(makeActor({ campusWideRoleCodes: ["VIEWER", "ADMIN"] }))).toBe(true);
    expect(canGrantSensitive(makeActor({ campusWideRoleCodes: ["admin"] }))).toBe(true);
  });

  it("is false for any other role, however many rights it holds", () => {
    expect(canGrantSensitive(makeActor({ campusWideRoleCodes: ["VIEWER"] }))).toBe(false);
    expect(canGrantSensitive(makeActor({ permissions: ["USER.EDIT", "ROLE.EDIT", "HR.SENSITIVE.VIEW"], campusWideRoleCodes: ["HR_MANAGER"] }))).toBe(false);
    expect(canGrantSensitive(makeActor())).toBe(false);
  });

  it("does not count an administrator role held only for part of the campus (those codes are not in the list)", () => {
    expect(canGrantSensitive(makeActor({ campusWideRoleCodes: [] }))).toBe(false);
  });
});

describe("requireSensitiveGrantor", () => {
  it("lets an administrator through without an audit row", async () => {
    await expect(requireSensitiveGrantor(makeActor({ campusWideRoleCodes: ["ADMIN"] }))).resolves.toBeUndefined();
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("refuses anyone else with a clear message and audits the denial", async () => {
    await expect(requireSensitiveGrantor(makeActor({ id: 4, campusWideRoleCodes: ["VIEWER"] }))).rejects.toMatchObject({
      code: "FORBIDDEN",
      status: 403,
      message: expect.stringMatching(/Super Administrator or an Administrator/),
    });
    expect(auditService.recordSafe.mock.calls[0][0]).toMatchObject({ actorUserId: 4, eventType: "PERMISSION_DENIED", summary: "Denied change of sensitive-data access" });
  });
});

describe("requireSensitive: two keys", () => {
  const holds = { permissions: ["HR.SENSITIVE.VIEW"] };

  it("refuses a role that holds the permission when the user's switch is off", async () => {
    await expect(requireSensitive(makeActor({ ...holds, sensitiveAccess: false }), "HR.SENSITIVE.VIEW")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe.mock.calls[0][0]).toMatchObject({ eventType: "PERMISSION_DENIED", summary: "Denied HR.SENSITIVE.VIEW (sensitive-data access is off)" });
  });

  it("refuses a user whose switch is on but whose roles do not hold the permission", async () => {
    await expect(requireSensitive(makeActor({ permissions: ["USER.VIEW"], sensitiveAccess: true }), "HR.SENSITIVE.VIEW")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe.mock.calls[0][0].summary).toBe("Denied HR.SENSITIVE.VIEW (no scope)");
  });

  it("opens with both keys and returns the whole-campus scope", async () => {
    await expect(requireSensitive(makeActor({ ...holds, sensitiveAccess: true }), "HR.SENSITIVE.VIEW")).resolves.toMatchObject({ all: true });
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("with both keys the scope still limits which records, when the right is held for one organization", async () => {
    const actor = makeActor({ sensitiveAccess: true, scoped: { "PAYROLL.VIEW": { organizationIds: [3] } } });
    await expect(requireSensitive(actor, "PAYROLL.VIEW")).resolves.toMatchObject({ all: false, organizationIds: [3] });
  });

  it("each sensitive permission is its own key: PAYROLL.VIEW does not open HR.SENSITIVE.VIEW", async () => {
    const actor = makeActor({ permissions: ["PAYROLL.VIEW"], sensitiveAccess: true });
    await expect(requireSensitive(actor, "PAYROLL.VIEW")).resolves.toBeTruthy();
    await expect(requireSensitive(actor, "HR.SENSITIVE.VIEW")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("auditSensitiveRead", () => {
  const actor = makeActor({ id: 6 });

  it("writes one SENSITIVE_READ row naming the record and the kind of data, never a value", async () => {
    await auditSensitiveRead(actor, { entityType: "employees", entityId: "42", fields: ["bank", "salary"] });
    const [entry, conn] = auditService.record.mock.calls[0];
    expect(entry).toMatchObject({
      actorUserId: 6,
      eventType: "SENSITIVE_READ",
      entityType: "employees",
      entityId: 42,
      summary: "Viewed sensitive data (bank, salary)",
      ipAddress: "10.0.0.7",
    });
    expect(conn).toBeUndefined();
    expect(Object.keys(entry)).not.toEqual(expect.arrayContaining(["newValues", "oldValues"]));
  });

  it("joins the caller's transaction when it is given one", async () => {
    await auditSensitiveRead(actor, { entityType: "employees", entityId: 1, fields: ["medical"] }, TX);
    expect(auditService.record.mock.calls[0][1]).toBe(TX);
  });

  it("accepts a read that is not about one record", async () => {
    await auditSensitiveRead(actor, { entityType: "employees", entityId: null, fields: ["salary"] });
    expect(auditService.record.mock.calls[0][0].entityId).toBeNull();
  });
});
