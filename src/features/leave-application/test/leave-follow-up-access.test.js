import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { clockOn } from "@/features/attendance/rules/day-status";

vi.mock("@/features/attendance/repositories/teamAttendanceRepository", () => ({ listScopedDepartments: vi.fn(), headedDepartmentIds: vi.fn(), listDepartmentTree: vi.fn(), listPeople: vi.fn() }));

const repo = await import("@/features/attendance/repositories/teamAttendanceRepository");
const { leaveFollowUpAccess } = await import("@/features/leave-application/services/leaveFollowUpAccess");

const VIEW = "HR.LEAVE.VIEW";
const NOW = clockOn("2027-03-20", "12:00");
const dept = (id, name, parentId, organizationId, organizationName) => ({ id, name, parentId, organizationId, organizationName, depth: 0 });
// Hospital (org 3): Medicine > Ward A > ICU, and Billing. College (org 5): Anatomy.
const ALL = [dept(1, "Medicine", null, 3, "Hospital"), dept(2, "Ward A", 1, 3, "Hospital"), dept(3, "ICU", 2, 3, "Hospital"), dept(4, "Billing", null, 3, "Hospital"), dept(7, "Anatomy", null, 5, "College")];
const ids = (visible) => visible.ordered.map((d) => d.id);

const campusWide = makeActor({ id: 10, permissions: [VIEW] });
const orgScoped = makeActor({ id: 11, permissions: [], scoped: { [VIEW]: { organizationIds: [3] } } });
const deptScoped = makeActor({ id: 12, permissions: [], scoped: { [VIEW]: { departmentIds: [2] } } });
const selfOnly = makeActor({ id: 13, permissions: [], scoped: { [VIEW]: { self: true } } }); // an ordinary employee
const nobody = makeActor({ id: 14, permissions: [] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listScopedDepartments.mockResolvedValue(ALL);
  repo.headedDepartmentIds.mockResolvedValue([]);
  repo.listDepartmentTree.mockResolvedValue([]);
});

describe("leaveFollowUpAccess.visibleFor: HR", () => {
  it("campus-wide HR sees every department, with the organization picker and the top level as 'all'", async () => {
    const visible = await leaveFollowUpAccess.visibleFor(campusWide, { nowMs: NOW });
    expect(visible).toMatchObject({ mode: "HR", campusId: 1, withOrganizations: true });
    expect(ids(visible).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 7]);
    expect([...visible.topIds].sort((a, b) => a - b)).toEqual([1, 4, 7]);
    expect(repo.listScopedDepartments).toHaveBeenCalledWith(1, expect.objectContaining({ all: true }));
    expect(repo.headedDepartmentIds).not.toHaveBeenCalled();
  });

  it("an organization-scoped holder and a department-scoped holder are limited to the scope they were given", async () => {
    await leaveFollowUpAccess.visibleFor(orgScoped, { nowMs: NOW });
    expect(repo.listScopedDepartments).toHaveBeenLastCalledWith(1, expect.objectContaining({ all: false, organizationIds: [3] }));
    await leaveFollowUpAccess.visibleFor(deptScoped, { nowMs: NOW });
    expect(repo.listScopedDepartments).toHaveBeenLastCalledWith(1, expect.objectContaining({ all: false, departmentIds: [2] }));
  });

  it("someone who is both HR and a head gets the HR view, and the head records are not even read", async () => {
    repo.headedDepartmentIds.mockResolvedValue([1]);
    expect((await leaveFollowUpAccess.visibleFor(campusWide, { nowMs: NOW })).mode).toBe("HR");
    expect(repo.headedDepartmentIds).not.toHaveBeenCalled();
  });
});

describe("leaveFollowUpAccess.visibleFor: heads of department", () => {
  const tree = [dept(1, "Medicine", null, 3, "Hospital"), dept(2, "Ward A", 1, 3, "Hospital"), dept(3, "ICU", 2, 3, "Hospital")];

  it("a head sees the department they head and the ones below it, flagged as theirs, with no organization picker", async () => {
    repo.headedDepartmentIds.mockResolvedValue([1]);
    repo.listDepartmentTree.mockResolvedValue(tree);
    const visible = await leaveFollowUpAccess.visibleFor(nobody, { nowMs: NOW });
    expect(visible).toMatchObject({ mode: "HEAD", campusId: 1, withOrganizations: false });
    expect(ids(visible)).toEqual([1, 2, 3]);
    expect(visible.ordered.map((d) => d.headed)).toEqual([true, false, false]);
    expect([...visible.topIds]).toEqual([1]);
    expect(repo.headedDepartmentIds).toHaveBeenCalledWith(14, 1, "2027-03-20"); // today in India time
    expect(repo.listDepartmentTree).toHaveBeenCalledWith(1, [1]);
  });

  it("an ordinary employee (the right held for their own record only) who heads nothing is refused; one who heads a department is a head", async () => {
    await expect(leaveFollowUpAccess.visibleFor(selfOnly, { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listScopedDepartments).not.toHaveBeenCalled(); // a self scope covers no department
    repo.headedDepartmentIds.mockResolvedValue([1]);
    repo.listDepartmentTree.mockResolvedValue(tree);
    expect((await leaveFollowUpAccess.visibleFor(selfOnly, { nowMs: NOW })).mode).toBe("HEAD");
  });

  it("someone with no right who heads nothing is refused", async () => {
    await expect(leaveFollowUpAccess.visibleFor(nobody, { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("a head whose department tree turns out empty (inactive departments) is refused", async () => {
    repo.headedDepartmentIds.mockResolvedValue([1]);
    repo.listDepartmentTree.mockResolvedValue([]);
    await expect(leaveFollowUpAccess.visibleFor(nobody, { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("an HR right that covers no active department falls back to the head records", async () => {
    repo.listScopedDepartments.mockResolvedValue([]);
    repo.headedDepartmentIds.mockResolvedValue([1]);
    repo.listDepartmentTree.mockResolvedValue(tree);
    expect((await leaveFollowUpAccess.visibleFor(orgScoped, { nowMs: NOW })).mode).toBe("HEAD");
  });
});

describe("leaveFollowUpAccess.visibleFor: no campus", () => {
  it("is refused when the user has no active campus", async () => {
    await expect(leaveFollowUpAccess.visibleFor({ ...campusWide, activeCampusId: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveFollowUpAccess.visibleFor(null)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
