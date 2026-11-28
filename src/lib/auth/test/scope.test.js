import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("next/navigation", () => ({ forbidden: vi.fn(() => { throw new Error("FORBIDDEN_PAGE"); }), redirect: vi.fn() }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { recordSafe: vi.fn() } }));

const { auditService } = await import("@/services/auditService");
const { buildPermissionMaps, hasAnyScope, resolveScope, scopeAllows, scopeSql } = await import("@/lib/auth/scope");
const { hasPermission, holdsAnywhere, requirePermission, requireScope } = await import("@/lib/auth/authorization");

beforeEach(() => vi.clearAllMocks());

describe("resolveScope", () => {
  it("is the whole campus for a right held with CAMPUS scope", () => {
    const scope = resolveScope(makeActor({ permissions: ["TASK.VIEW"] }), "TASK.VIEW");
    expect(scope).toMatchObject({ all: true });
    expect(hasAnyScope(scope)).toBe(true);
  });

  it("is the union of the organizations, departments and own-records scopes the user holds", () => {
    const actor = makeActor({ scoped: { "TASK.VIEW": { organizationIds: [2, 3], departmentIds: [7], self: true } } });
    expect(resolveScope(actor, "TASK.VIEW")).toEqual({ all: false, organizationIds: [2, 3], departmentIds: [7], self: true });
  });

  it("is empty for a right the user does not hold at all", () => {
    const scope = resolveScope(makeActor({ permissions: ["USER.VIEW"] }), "TASK.VIEW");
    expect(scope).toEqual({ all: false, organizationIds: [], departmentIds: [], self: false });
    expect(hasAnyScope(scope)).toBe(false);
  });

  it("campus-wide wins over a narrower scope of the same right", () => {
    const actor = makeActor({ permissions: ["TASK.VIEW"], scoped: { "TASK.VIEW": { organizationIds: [2] } } });
    expect(resolveScope(actor, "TASK.VIEW").all).toBe(true);
  });

  it("a right held at another campus gives nothing here", () => {
    expect(hasAnyScope(resolveScope(makeActor({ permissions: [], elsewhere: ["TASK.VIEW"] }), "TASK.VIEW"))).toBe(false);
  });
});

describe("scopeAllows (one record)", () => {
  const user = { id: 10 };
  const scope = { all: false, organizationIds: [2], departmentIds: [7], self: true };

  it("allows a record of a covered organization, a covered department, or the user's own", () => {
    expect(scopeAllows(scope, { organizationId: 2 }, user)).toBe(true);
    expect(scopeAllows(scope, { departmentId: 7 }, user)).toBe(true);
    expect(scopeAllows(scope, { ownerUserId: 10 }, user)).toBe(true);
  });

  it("refuses any other organization, department or owner", () => {
    expect(scopeAllows(scope, { organizationId: 3 }, user)).toBe(false);
    expect(scopeAllows(scope, { departmentId: 8 }, user)).toBe(false);
    expect(scopeAllows(scope, { ownerUserId: 11 }, user)).toBe(false);
    expect(scopeAllows(scope, {}, user)).toBe(false);
  });

  it("a department of a covered organization is covered when the record names its organization", () => {
    expect(scopeAllows({ all: false, organizationIds: [2], departmentIds: [], self: false }, { organizationId: 2, departmentId: 99 }, user)).toBe(true);
  });

  it("the own-records scope does not apply without the self flag, and the full scope allows everything", () => {
    expect(scopeAllows({ all: false, organizationIds: [], departmentIds: [], self: false }, { ownerUserId: 10 }, user)).toBe(false);
    expect(scopeAllows({ all: true, organizationIds: [], departmentIds: [], self: false }, { organizationId: 99 }, user)).toBe(true);
  });
});

describe("scopeSql (list queries)", () => {
  const user = { id: 10 };
  const columns = { organization: "e.organization_id", department: "e.department_id", owner: "e.user_id" };

  it("the full scope adds no restriction", () => {
    expect(scopeSql({ all: true, organizationIds: [], departmentIds: [], self: false }, columns, user)).toEqual({ sql: "1 = 1", params: [] });
  });

  it("an empty scope matches nothing", () => {
    expect(scopeSql({ all: false, organizationIds: [], departmentIds: [], self: false }, columns, user)).toEqual({ sql: "1 = 0", params: [] });
  });

  it("builds one parameterised OR group and never inlines a value", () => {
    const { sql, params } = scopeSql({ all: false, organizationIds: [2, 3], departmentIds: [7], self: true }, columns, user);
    expect(sql).toBe("(e.organization_id IN (?, ?) OR e.department_id IN (?) OR e.user_id = ?)");
    expect(params).toEqual([2, 3, 7, 10]);
    expect(sql).not.toMatch(/\d/);
  });

  it("leaves out the columns the table does not have, and matches nothing if none are left", () => {
    expect(scopeSql({ all: false, organizationIds: [2], departmentIds: [7], self: false }, { organization: "o.id" }, user)).toEqual({ sql: "(o.id IN (?))", params: [2] });
    expect(scopeSql({ all: false, organizationIds: [], departmentIds: [7], self: false }, { organization: "o.id" }, user)).toEqual({ sql: "1 = 0", params: [] });
  });
});

describe("buildPermissionMaps", () => {
  const rows = [
    { campus_id: 1, code: "USER.VIEW", scope_type: "CAMPUS", scope_id: null },
    { campus_id: 1, code: "TASK.VIEW", scope_type: "ORGANIZATION", scope_id: 2 },
    { campus_id: 1, code: "TASK.VIEW", scope_type: "ORGANIZATION", scope_id: 3 },
    { campus_id: 1, code: "TASK.VIEW", scope_type: "DEPARTMENT", scope_id: 7 },
    { campus_id: 1, code: "TASK.EDIT", scope_type: "SELF", scope_id: null },
  ];

  it("keeps campus-wide rights in the campus map and everything else in the scoped map", () => {
    const { campusWide, scoped } = buildPermissionMaps(rows);
    expect([...campusWide.get(1)]).toEqual(["USER.VIEW"]);
    expect([...scoped.keys()].sort()).toEqual(["TASK.EDIT", "TASK.VIEW"]);
    expect([...scoped.get("TASK.VIEW").organizationIds]).toEqual([2, 3]);
    expect([...scoped.get("TASK.VIEW").departmentIds]).toEqual([7]);
    expect(scoped.get("TASK.EDIT").self).toBe(true);
  });

  it("a row without a scope_type is treated as campus-wide (rows from before scopes)", () => {
    expect([...buildPermissionMaps([{ campus_id: 1, code: "USER.VIEW" }]).campusWide.get(1)]).toEqual(["USER.VIEW"]);
  });
});

describe("a scoped right never widens an ordinary check", () => {
  const actor = makeActor({ permissions: [], scoped: { "USER.EDIT": { organizationIds: [1] }, "TASK.VIEW": { self: true } } });

  it("hasPermission / requirePermission still mean campus-wide only", async () => {
    expect(hasPermission(actor, "USER.EDIT")).toBe(false);
    await expect(requirePermission(actor, "USER.EDIT")).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  });

  it("holdsAnywhere sees a right held at any scope (only for deciding what to offer)", () => {
    expect(holdsAnywhere(actor, "TASK.VIEW")).toBe(true);
    expect(holdsAnywhere(actor, "USER.EDIT")).toBe(true);
    expect(holdsAnywhere(actor, "ROLE.EDIT")).toBe(false);
  });
});

describe("requireScope", () => {
  it("returns the scope when the user holds the right somewhere", async () => {
    const actor = makeActor({ scoped: { "TASK.VIEW": { departmentIds: [7] } } });
    await expect(requireScope(actor, "TASK.VIEW")).resolves.toMatchObject({ departmentIds: [7] });
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("denies and audits when the right is held nowhere", async () => {
    await expect(requireScope(makeActor(), "TASK.VIEW")).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(auditService.recordSafe.mock.calls[0][0]).toMatchObject({ eventType: "PERMISSION_DENIED", summary: "Denied TASK.VIEW (no scope)" });
  });
});
