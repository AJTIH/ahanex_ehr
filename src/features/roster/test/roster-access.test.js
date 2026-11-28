import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/roster/repositories/rosterRepository", () => ({ getDepartment: vi.fn() }));

const repo = await import("@/features/roster/repositories/rosterRepository");
const { holdsRosterRight, requireRosterRight } = await import("@/features/roster/services/rosterAccess");

const EDIT = "HR.ROSTER.EDIT";
// Department 5 (organization 3) is a child of department 4. head_user_id is deliberately the actor's id: it must give nothing.
const dept = (id, organizationId = 3) => ({ id, organizationId, name: `Dept ${id}`, hasChildren: false, headUserId: 10 });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getDepartment.mockImplementation(async (_campus, id) => (id === 404 ? null : dept(id)));
});

describe("requireRosterRight", () => {
  it("allows a role scoped to exactly that department", async () => {
    const actor = makeActor({ permissions: [], scoped: { [EDIT]: { departmentIds: [5] } } });
    await expect(requireRosterRight(actor, EDIT, 5)).resolves.toMatchObject({ id: 5 });
  });

  it("refuses another department, and a child of the scoped department (a scope covers exactly its ids)", async () => {
    const actor = makeActor({ permissions: [], scoped: { [EDIT]: { departmentIds: [4] } } });
    await expect(requireRosterRight(actor, EDIT, 5)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(requireRosterRight(actor, EDIT, 6)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("allows a campus-wide holder anywhere and an organization scope for departments of that organization", async () => {
    await expect(requireRosterRight(makeActor({ permissions: [EDIT] }), EDIT, 77)).resolves.toBeTruthy();
    const orgActor = makeActor({ permissions: [], scoped: { [EDIT]: { organizationIds: [3] } } });
    await expect(requireRosterRight(orgActor, EDIT, 5)).resolves.toBeTruthy();
    const otherOrg = makeActor({ permissions: [], scoped: { [EDIT]: { organizationIds: [9] } } });
    await expect(requireRosterRight(otherOrg, EDIT, 5)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("gives nothing for being the department head: head_user_id is not a right", async () => {
    const actor = makeActor({ id: 10, permissions: ["DASHBOARD.VIEW"] });
    await expect(requireRosterRight(actor, EDIT, 5)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.getDepartment).not.toHaveBeenCalled();
  });

  it("answers not found for a missing department or one of another campus, and refuses no session", async () => {
    const actor = makeActor({ permissions: [EDIT] });
    await expect(requireRosterRight(actor, EDIT, 404)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(requireRosterRight(null, EDIT, 5)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("a right held at another campus does not count", async () => {
    const actor = makeActor({ permissions: [], elsewhere: [EDIT] });
    await expect(requireRosterRight(actor, EDIT, 5)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("holdsRosterRight", () => {
  it("tells without throwing", () => {
    const actor = makeActor({ permissions: [], scoped: { [EDIT]: { departmentIds: [5] } } });
    expect(holdsRosterRight(actor, EDIT, dept(5))).toBe(true);
    expect(holdsRosterRight(actor, EDIT, dept(6))).toBe(false);
    expect(holdsRosterRight(actor, "HR.ROSTER.PUBLISH", dept(5))).toBe(false);
  });
});
