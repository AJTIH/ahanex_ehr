import { describe, expect, it } from "vitest";
import { resolveApprovers } from "@/features/approval/rules/approver-resolver";

// Billing = department 10; Accounts = 20. Billing's head row points at "the head of Accounts"; Accounts' head is user 200.
const BILLING = 10;
const ACCOUNTS = 20;
const makeDeps = (rows = {}, { activeUsers = null, heads = {}, roles = {} } = {}) => ({
  liveRows: async (deptId, kind) => rows[`${deptId}:${kind}`] ?? [],
  departmentHeadUser: async (deptId) => heads[deptId] ?? null,
  roleUsers: async (roleId) => roles[roleId] ?? [],
  activeUser: async (id) => (activeUsers ? activeUsers.includes(id) : true),
});
const subject = { employeeUserId: 500, departmentId: BILLING };
const src = (source, extra = {}) => ({ source, departmentId: null, roleId: null, userId: null, ...extra });

describe("resolveApprovers", () => {
  it("resolves the Billing HoD through the pointer to the Accounts HoD (the head sits in another department)", async () => {
    const deps = makeDeps({ [`${BILLING}:HEAD`]: [{ userId: null, sourceDepartmentId: ACCOUNTS }], [`${ACCOUNTS}:HEAD`]: [{ userId: 200, sourceDepartmentId: null }] });
    expect(await resolveApprovers([src("DEPT_HEAD")], subject, deps)).toEqual({ userIds: [200], missing: [] });
  });

  it("returns the incharge and the acting incharge in force, with no duplicates", async () => {
    const deps = makeDeps({ [`${BILLING}:INCHARGE`]: [{ userId: 31, sourceDepartmentId: null }, { userId: 32, sourceDepartmentId: null }, { userId: 31, sourceDepartmentId: null }] });
    expect((await resolveApprovers([src("DEPT_INCHARGE")], subject, deps)).userIds.sort()).toEqual([31, 32]);
  });

  it("falls back to the head set on the department record when no HEAD row exists", async () => {
    const deps = makeDeps({}, { heads: { [BILLING]: 77 } });
    expect((await resolveApprovers([src("DEPT_HEAD")], subject, deps)).userIds).toEqual([77]);
  });

  it("removes the subject's own user: a lone HoD who is the employee leaves the stage with nobody", async () => {
    const deps = makeDeps({ [`${BILLING}:HEAD`]: [{ userId: 500, sourceDepartmentId: null }] });
    expect(await resolveApprovers([src("DEPT_HEAD")], subject, deps)).toEqual({ userIds: [], missing: ["the HoD of the employee's department"] });
  });

  it("reads the named department's head and incharges", async () => {
    const deps = makeDeps({ [`${ACCOUNTS}:HEAD`]: [{ userId: 200, sourceDepartmentId: null }], [`${ACCOUNTS}:INCHARGE`]: [{ userId: 201, sourceDepartmentId: null }] });
    expect((await resolveApprovers([src("NAMED_DEPT", { departmentId: ACCOUNTS })], subject, deps)).userIds.sort()).toEqual([200, 201]);
  });

  it("reads a role's people and a named person, and reports a person who is not active", async () => {
    const deps = makeDeps({}, { roles: { 4: [60, 61] }, activeUsers: [60, 61, 90] });
    expect((await resolveApprovers([src("ROLE", { roleId: 4 })], subject, deps)).userIds).toEqual([60, 61]);
    expect(await resolveApprovers([src("PERSON", { userId: 91 })], subject, deps)).toEqual({ userIds: [], missing: ["the named person"] });
  });

  it("skips a head whose login is no longer active", async () => {
    const deps = makeDeps({ [`${BILLING}:HEAD`]: [{ userId: 300, sourceDepartmentId: null }] }, { activeUsers: [] });
    expect((await resolveApprovers([src("DEPT_HEAD")], subject, deps)).userIds).toEqual([]);
  });

  it("reports which sources found nobody and still returns the others", async () => {
    const deps = makeDeps({}, { roles: { 4: [60] } });
    const result = await resolveApprovers([src("DEPT_INCHARGE"), src("ROLE", { roleId: 4 })], subject, deps);
    expect(result).toEqual({ userIds: [60], missing: ["an incharge of the employee's department"] });
  });

  it("finds nobody for a department source when the subject has no department", async () => {
    const result = await resolveApprovers([src("DEPT_HEAD")], { employeeUserId: null, departmentId: null }, makeDeps());
    expect(result.userIds).toEqual([]);
  });
});
