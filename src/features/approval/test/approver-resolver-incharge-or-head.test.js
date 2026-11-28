import { describe, expect, it } from "vitest";
import { resolveApprovers } from "@/features/approval/rules/approver-resolver";
import { APPROVER_SOURCES, APPROVER_SOURCE_CODES } from "@/features/approval/constants/approver-sources";

// The approver source "the incharge of the employee's department, or the HoD when there is none" (the one-hour permission: owner, "incharge, if not HOD").
const WARD = 10;
const makeDeps = (rows = {}, { activeUsers = null, heads = {} } = {}) => ({
  liveRows: async (deptId, kind) => rows[`${deptId}:${kind}`] ?? [],
  departmentHeadUser: async (deptId) => heads[deptId] ?? null,
  roleUsers: async () => [],
  activeUser: async (id) => (activeUsers ? activeUsers.includes(id) : true),
});
const source = [{ source: "DEPT_INCHARGE_OR_HEAD", departmentId: null, roleId: null, userId: null }];
const subject = { employeeUserId: 500, departmentId: WARD };
const incharge = (userId) => ({ userId, sourceDepartmentId: null });

describe("DEPT_INCHARGE_OR_HEAD", () => {
  it("is a known approver source that needs nothing more", () => {
    expect(APPROVER_SOURCE_CODES).toContain("DEPT_INCHARGE_OR_HEAD");
    expect(APPROVER_SOURCES.DEPT_INCHARGE_OR_HEAD).toMatchObject({ code: "DEPT_INCHARGE_OR_HEAD", needs: null });
    expect(APPROVER_SOURCES.DEPT_INCHARGE_OR_HEAD.label.toLowerCase()).toContain("incharge");
  });

  it("is the incharge when the department has one, and NOT the head as well", async () => {
    const deps = makeDeps({ [`${WARD}:INCHARGE`]: [incharge(31)], [`${WARD}:HEAD`]: [incharge(77)] });
    expect(await resolveApprovers(source, subject, deps)).toEqual({ userIds: [31], missing: [] });
  });

  it("the acting incharge counts as an incharge, and several incharges all may decide", async () => {
    const deps = makeDeps({ [`${WARD}:INCHARGE`]: [incharge(31), incharge(32)], [`${WARD}:HEAD`]: [incharge(77)] });
    expect((await resolveApprovers(source, subject, deps)).userIds.sort()).toEqual([31, 32]);
  });

  it("is the HoD when the department has no incharge", async () => {
    const deps = makeDeps({ [`${WARD}:HEAD`]: [incharge(77)] });
    expect(await resolveApprovers(source, subject, deps)).toEqual({ userIds: [77], missing: [] });
  });

  it("is the HoD set on the department record when there is no HEAD row either", async () => {
    expect((await resolveApprovers(source, subject, makeDeps({}, { heads: { [WARD]: 88 } }))).userIds).toEqual([88]);
  });

  it("an incharge who is the employee himself does not count: the HoD decides", async () => {
    const deps = makeDeps({ [`${WARD}:INCHARGE`]: [incharge(500)], [`${WARD}:HEAD`]: [incharge(77)] });
    expect(await resolveApprovers(source, subject, deps)).toEqual({ userIds: [77], missing: [] });
  });

  it("an incharge whose login is no longer active does not count: the HoD decides", async () => {
    const deps = makeDeps({ [`${WARD}:INCHARGE`]: [incharge(31)], [`${WARD}:HEAD`]: [incharge(77)] }, { activeUsers: [77] });
    expect(await resolveApprovers(source, subject, deps)).toEqual({ userIds: [77], missing: [] });
  });

  it("with neither, the stage has nobody and says which source found none; a head who is the employee is not their own approver", async () => {
    expect(await resolveApprovers(source, subject, makeDeps())).toEqual({ userIds: [], missing: ["an incharge or the HoD of the employee's department"] });
    const alone = makeDeps({ [`${WARD}:HEAD`]: [incharge(500)] });
    expect((await resolveApprovers(source, subject, alone)).userIds).toEqual([]);
  });

  it("an employee with no department has nobody to ask", async () => {
    expect((await resolveApprovers(source, { employeeUserId: 500, departmentId: null }, makeDeps({ [`${WARD}:HEAD`]: [incharge(77)] }))).userIds).toEqual([]);
  });

  it("the existing sources are unchanged: DEPT_INCHARGE alone still returns only the incharge, and DEPT_HEAD only the head", async () => {
    const deps = makeDeps({ [`${WARD}:INCHARGE`]: [incharge(31)], [`${WARD}:HEAD`]: [incharge(77)] });
    expect((await resolveApprovers([{ source: "DEPT_INCHARGE", departmentId: null, roleId: null, userId: null }], subject, deps)).userIds).toEqual([31]);
    expect((await resolveApprovers([{ source: "DEPT_HEAD", departmentId: null, roleId: null, userId: null }], subject, deps)).userIds).toEqual([77]);
  });
});
