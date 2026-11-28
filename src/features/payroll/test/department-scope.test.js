import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// teamAttendanceCore (the real arrange() and subtreeIds() are used) imports the month reader; the department tree needs none of it.
vi.mock("@/features/attendance/services/attendanceMonthReader", () => ({}));

const { arrange } = await import("@/features/attendance/services/teamAttendanceCore");
const { arrangeDepartments, departmentInScope, needsDepartmentTree } = await import("@/features/payroll/rules/department-scope");

const ORG = 5;
const OTHER_ORG = 6;
const NURSING = 11;
const ICU = 12;
const BED_5 = 13; // a ward of ICU: a grandchild of Nursing
const HOUSEKEEPING = 21;
const PHARMACY = 31; // another organization
const row = (id, name, parentId = null, organizationId = ORG) => ({ id, name, parentId, organizationId, organizationName: "Org", depth: 0 });
const ordered = arrange([row(NURSING, "Nursing"), row(ICU, "ICU", NURSING), row(BED_5, "ICU bed 5", ICU), row(HOUSEKEEPING, "Housekeeping"), row(PHARMACY, "Pharmacy", null, OTHER_ORG)]);
const dept = (id, organizationId = ORG) => ({ id, organizationId });
const scopeOf = (patch = {}) => ({ all: false, organizationIds: [], departmentIds: [], self: false, ...patch });

describe("departmentInScope", () => {
  it("a Nursing scope covers Nursing and its child ICU", () => {
    const nursing = scopeOf({ departmentIds: [NURSING] });
    expect(departmentInScope(nursing, dept(NURSING), ordered)).toBe(true);
    expect(departmentInScope(nursing, dept(ICU), ordered)).toBe(true);
  });

  it("a Nursing scope covers a grandchild too (the whole subtree)", () => {
    expect(departmentInScope(scopeOf({ departmentIds: [NURSING] }), dept(BED_5), ordered)).toBe(true);
  });

  it("a scope on ICU covers ICU and below, but not its parent Nursing", () => {
    const icu = scopeOf({ departmentIds: [ICU] });
    expect(departmentInScope(icu, dept(ICU), ordered)).toBe(true);
    expect(departmentInScope(icu, dept(BED_5), ordered)).toBe(true);
    expect(departmentInScope(icu, dept(NURSING), ordered)).toBe(false);
  });

  it("a Nursing scope does not cover Housekeeping", () => {
    const nursing = scopeOf({ departmentIds: [NURSING] });
    expect(departmentInScope(nursing, dept(HOUSEKEEPING), ordered)).toBe(false);
    expect(departmentInScope(nursing, dept(PHARMACY, OTHER_ORG), ordered)).toBe(false);
  });

  it("an organization scope covers every department of it", () => {
    const wholeOrg = scopeOf({ organizationIds: [ORG] });
    for (const id of [NURSING, ICU, BED_5, HOUSEKEEPING]) expect(departmentInScope(wholeOrg, dept(id), ordered)).toBe(true);
    expect(departmentInScope(wholeOrg, dept(PHARMACY, OTHER_ORG), ordered)).toBe(false);
  });

  it("an organization scope needs no department list", () => {
    expect(departmentInScope(scopeOf({ organizationIds: [ORG] }), dept(HOUSEKEEPING), [])).toBe(true);
    expect(departmentInScope(scopeOf({ organizationIds: [ORG] }), dept(HOUSEKEEPING))).toBe(true);
  });

  it("an empty scope covers nothing", () => {
    for (const id of [NURSING, ICU, HOUSEKEEPING]) expect(departmentInScope(scopeOf(), dept(id), ordered)).toBe(false);
    expect(departmentInScope({ all: false, organizationIds: [], departmentIds: [] }, dept(NURSING), ordered)).toBe(false);
    expect(departmentInScope(scopeOf({ self: true }), dept(NURSING), ordered)).toBe(false); // a self scope covers no department
  });

  it("a campus-wide scope covers every department, with or without a list", () => {
    const everything = scopeOf({ all: true });
    expect(departmentInScope(everything, dept(PHARMACY, OTHER_ORG), ordered)).toBe(true);
    expect(departmentInScope(everything, dept(999, 77), [])).toBe(true);
  });

  it("a department that is not in the list is not covered by a department entry (fail closed)", () => {
    const nursing = scopeOf({ departmentIds: [NURSING] });
    expect(departmentInScope(nursing, dept(999), ordered)).toBe(false);
    expect(departmentInScope(nursing, dept(ICU), [])).toBe(false);
    expect(departmentInScope(nursing, dept(ICU))).toBe(false);
    // a scope root that is not in the list covers nothing, not even itself
    expect(departmentInScope(scopeOf({ departmentIds: [999] }), dept(999), ordered)).toBe(false);
  });

  it("fails closed for a missing scope, a missing department or an id that is not a number", () => {
    expect(departmentInScope(null, dept(NURSING), ordered)).toBe(false);
    expect(departmentInScope(undefined, dept(NURSING), ordered)).toBe(false);
    expect(departmentInScope(scopeOf({ all: true }), null, ordered)).toBe(false);
    expect(departmentInScope(scopeOf({ departmentIds: [NURSING] }), { id: "abc", organizationId: ORG }, ordered)).toBe(false);
    expect(departmentInScope(scopeOf({ departmentIds: [NURSING] }), { id: undefined }, ordered)).toBe(false);
    expect(departmentInScope(scopeOf({ organizationIds: [ORG] }), { id: NURSING }, ordered)).toBe(false); // no organization on the record: the organization entry cannot match
  });

  it("combines an organization entry with a department entry of another organization", () => {
    const mixed = scopeOf({ organizationIds: [OTHER_ORG], departmentIds: [NURSING] });
    expect(departmentInScope(mixed, dept(PHARMACY, OTHER_ORG), ordered)).toBe(true);
    expect(departmentInScope(mixed, dept(ICU), ordered)).toBe(true);
    expect(departmentInScope(mixed, dept(HOUSEKEEPING), ordered)).toBe(false);
  });

  it("matches ids given as numeric text", () => {
    expect(departmentInScope(scopeOf({ departmentIds: ["11"] }), { id: "12", organizationId: "5" }, ordered)).toBe(true);
    expect(departmentInScope(scopeOf({ organizationIds: ["5"] }), { id: 21, organizationId: 5 }, ordered)).toBe(true);
  });
});

describe("needsDepartmentTree", () => {
  it("is needed only for a department entry that no wider entry already settles", () => {
    expect(needsDepartmentTree(scopeOf({ departmentIds: [NURSING] }), dept(ICU))).toBe(true);
    expect(needsDepartmentTree(scopeOf({ all: true, departmentIds: [NURSING] }), dept(ICU))).toBe(false);
    expect(needsDepartmentTree(scopeOf({ organizationIds: [ORG], departmentIds: [NURSING] }), dept(ICU))).toBe(false);
    expect(needsDepartmentTree(scopeOf({ organizationIds: [OTHER_ORG], departmentIds: [NURSING] }), dept(ICU))).toBe(true);
    expect(needsDepartmentTree(scopeOf({ organizationIds: [OTHER_ORG] }), dept(ICU))).toBe(false); // nothing to look up: not covered
    expect(needsDepartmentTree(scopeOf(), dept(ICU))).toBe(false);
    expect(needsDepartmentTree(null, dept(ICU))).toBe(false);
    expect(needsDepartmentTree(scopeOf({ departmentIds: [NURSING] }), null)).toBe(false);
  });
});

// Final fix wave Ruling 14: payroll's department read returns inactive departments too (flagged isActive: false). A department closed at the end of a month
// still pays that month, so the rule covers it like any other department.
describe("departmentInScope with inactive departments", () => {
  const CLOSED = 14; // an inactive ward under Nursing
  const CLOSED_ANNEXE = 15; // an inactive room of it
  const withClosed = arrangeDepartments([
    row(NURSING, "Nursing"),
    { ...row(CLOSED, "Closed ward", NURSING), isActive: false },
    { ...row(CLOSED_ANNEXE, "Closed ward annexe", CLOSED), isActive: false },
    row(HOUSEKEEPING, "Housekeeping"),
  ]);

  it("arrangeDepartments keeps the isActive flag (a row without it is active)", () => {
    expect(withClosed.map((d) => [d.id, d.depth, d.isActive])).toEqual([[NURSING, 0, true], [CLOSED, 1, false], [CLOSED_ANNEXE, 2, false], [HOUSEKEEPING, 0, true]]);
  });

  it("an organization scope covers an inactive department of it", () => {
    const wholeOrg = scopeOf({ organizationIds: [ORG] });
    expect(departmentInScope(wholeOrg, dept(CLOSED), withClosed)).toBe(true);
    expect(departmentInScope(wholeOrg, dept(CLOSED_ANNEXE), [])).toBe(true); // the organization settles it without the tree
    expect(departmentInScope(scopeOf({ all: true }), dept(CLOSED), [])).toBe(true);
  });

  it("an inactive scope root still covers itself and its subtree", () => {
    const closed = scopeOf({ departmentIds: [CLOSED] });
    expect(departmentInScope(closed, dept(CLOSED), withClosed)).toBe(true);
    expect(departmentInScope(closed, dept(CLOSED_ANNEXE), withClosed)).toBe(true);
    expect(departmentInScope(closed, dept(NURSING), withClosed)).toBe(false); // never up to the parent
    expect(departmentInScope(closed, dept(HOUSEKEEPING), withClosed)).toBe(false);
    // A Nursing scope covers its inactive descendants too.
    expect(departmentInScope(scopeOf({ departmentIds: [NURSING] }), dept(CLOSED_ANNEXE), withClosed)).toBe(true);
    // Still fail closed: an inactive root that is not in the tree (another campus, unknown) covers nothing.
    expect(departmentInScope(closed, dept(CLOSED), ordered)).toBe(false);
  });
});
