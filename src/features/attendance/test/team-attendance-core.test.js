import { describe, expect, it } from "vitest";
import { arrange, subtreeIds } from "@/features/attendance/services/teamAttendanceCore";

const d = (id, name, parentId = null, organizationId = 3) => ({ id, name, parentId, organizationId, organizationName: "Hospital", depth: 0 });

describe("arrange", () => {
  it("puts parents before children, indents by depth and flags the marked (headed) departments", () => {
    const list = arrange([d(1, "Medicine"), d(2, "Ward A", 1), d(3, "ICU", 2), d(4, "Pharmacy", 1), d(9, "Billing")], new Set([1, 9]));
    expect(list.map((x) => [x.name, x.depth, x.headed])).toEqual([["Medicine", 0, true], ["Ward A", 1, false], ["ICU", 2, false], ["Pharmacy", 1, false], ["Billing", 0, true]]);
  });

  it("a department whose parent is not visible is a top-level one", () => {
    const list = arrange([d(2, "Ward A", 1), d(3, "ICU", 2)]);
    expect(list.map((x) => [x.name, x.depth])).toEqual([["Ward A", 0], ["ICU", 1]]);
  });

  it("lists a department once even when it is given twice, and survives a loop", () => {
    expect(arrange([d(1, "A"), d(1, "A")]).map((x) => x.id)).toEqual([1]);
    expect(arrange([d(1, "A", 2), d(2, "B", 1)])).toEqual([]); // a loop has no top: nothing is shown rather than forever
  });

  it("keeps the organization with each department", () => {
    expect(arrange([d(1, "A", null, 5)])[0]).toMatchObject({ organizationId: 5, organizationName: "Hospital" });
  });
});

describe("subtreeIds", () => {
  const ordered = arrange([d(1, "Medicine"), d(2, "Ward A", 1), d(3, "ICU", 2), d(4, "Pharmacy", 1), d(9, "Billing")]);

  it("returns the department and everything below it, and no sibling", () => {
    expect(subtreeIds(ordered, 1)).toEqual([1, 2, 3, 4]);
    expect(subtreeIds(ordered, 2)).toEqual([2, 3]);
    expect(subtreeIds(ordered, 3)).toEqual([3]);
    expect(subtreeIds(ordered, 9)).toEqual([9]);
  });

  it("is empty for a department that is not in the list", () => {
    expect(subtreeIds(ordered, 77)).toEqual([]);
  });
});
