import { describe, expect, it } from "vitest";
import { buildReorderGroups, reorderRowIssue } from "../rules/reorder-groups.js";

describe("buildReorderGroups", () => {
  it("makes exactly one group per supplier, merging the rows of the same supplier", () => {
    const { groups, unassigned } = buildReorderGroups([
      { itemId: 1, quantity: "10", supplierId: "5" },
      { itemId: 2, quantity: "4", supplierId: "6" },
      { itemId: 3, quantity: "7", supplierId: "5" },
    ]);
    expect(groups).toEqual([
      { supplierId: 5, lines: [{ itemId: 1, quantity: 10 }, { itemId: 3, quantity: 7 }] },
      { supplierId: 6, lines: [{ itemId: 2, quantity: 4 }] },
    ]);
    expect(new Set(groups.map((g) => g.supplierId)).size).toBe(groups.length);
    expect(unassigned).toEqual([]);
  });

  it("never sends the same item twice in a group (its quantities are added)", () => {
    const { groups } = buildReorderGroups([
      { itemId: 1, quantity: 3, supplierId: "5" },
      { itemId: 1, quantity: 4, supplierId: "5" },
    ]);
    expect(groups).toEqual([{ supplierId: 5, lines: [{ itemId: 1, quantity: 7 }] }]);
  });

  it("collects the rows without a supplier into one null group and lists their items", () => {
    const { groups, unassigned } = buildReorderGroups([
      { itemId: 1, quantity: "3", supplierId: "" },
      { itemId: 2, quantity: "3", supplierId: "" },
      { itemId: 3, quantity: "3", supplierId: "9" },
    ]);
    expect(groups.filter((g) => g.supplierId === null)).toEqual([{ supplierId: null, lines: [{ itemId: 1, quantity: 3 }, { itemId: 2, quantity: 3 }] }]);
    expect(unassigned).toEqual([1, 2]);
  });
});

describe("reorderRowIssue", () => {
  const suggestion = { lastCost: "9.50", defaultGstRate: "12.00" };
  it("accepts a whole quantity with a supplier, a rate and a GST rate", () => {
    expect(reorderRowIssue({ quantity: "5", supplierId: "1" }, suggestion)).toBeNull();
  });
  it.each([
    [{ quantity: "", supplierId: "1" }, suggestion, /whole quantity/],
    [{ quantity: "0", supplierId: "1" }, suggestion, /whole quantity/],
    [{ quantity: "5", supplierId: "" }, suggestion, /Choose a supplier/],
    [{ quantity: "5", supplierId: "1" }, { ...suggestion, lastCost: null }, /not been bought before/],
    [{ quantity: "5", supplierId: "1" }, { ...suggestion, defaultGstRate: null }, /GST rate/],
  ])("refuses %j", (row, s, message) => {
    expect(reorderRowIssue(row, s)).toMatch(message);
  });
});
