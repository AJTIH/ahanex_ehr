import { describe, expect, it } from "vitest";
import { allowanceFor, billedByPoLine, duplicateBatchUids, receiptLines, rowFigures, rowIssues } from "../rules/grn-form-rules.js";
import { lineFigures } from "../rules/purchase-rules.js";

const row = (extra = {}) => ({ uid: "a", itemId: 4, poLineId: 11, batchNo: "b1", expiryDate: "2030-01-01", mrp: "15", quantity: "6", freeQuantity: "", unitCost: "10.00", discountPercent: "0.00", gstRate: "12.00", ...extra });
const ctx = (rows, extra = {}) => ({ today: "2026-12-13", outstandingByPoLine: new Map([[11, 6]]), rows, duplicates: duplicateBatchUids(rows), ...extra });

describe("grn form rules", () => {
  it("a complete row has no issues", () => {
    const rows = [row()];
    expect(rowIssues(rows[0], { trackExpiry: true }, ctx(rows))).toEqual({});
  });

  it("names every missing field, a blank GST rate included", () => {
    const rows = [row({ batchNo: "", expiryDate: "", mrp: "", quantity: "", unitCost: "", gstRate: "" })];
    expect(Object.keys(rowIssues(rows[0], { trackExpiry: true }, ctx(rows))).sort()).toEqual(["batchNo", "expiryDate", "gstRate", "mrp", "quantity", "unitCost"]);
  });

  it("refuses an expired batch and an over-receipt, but not free quantity", () => {
    const over = [row({ quantity: "9", freeQuantity: "50", expiryDate: "2026-12-13" })];
    const found = rowIssues(over[0], { trackExpiry: false }, ctx(over));
    expect(found.expiryDate).toMatch(/expired/);
    expect(found.quantity).toMatch(/Only 6 still to receive/);
    expect(found.freeQuantity).toBeUndefined();
  });

  it("flags the same item and batch twice, case-insensitively", () => {
    const rows = [row({ uid: "a", batchNo: "b1" }), row({ uid: "b", batchNo: " B1 ", poLineId: 12 })];
    expect([...duplicateBatchUids(rows)].sort()).toEqual(["a", "b"]);
    expect(rowIssues(rows[0], { trackExpiry: false }, ctx(rows, { outstandingByPoLine: new Map([[11, 6], [12, 6]]) })).batchNo).toMatch(/twice/);
  });

  it("works the allowance of a row out of the other rows of the same order line", () => {
    const rows = [row({ uid: "a", quantity: "4" }), row({ uid: "b", batchNo: "b2", quantity: "1" })];
    const outstanding = new Map([[11, 6]]);
    expect(allowanceFor(rows[0], rows, outstanding)).toBe(5);
    expect(billedByPoLine(rows).get(11)).toBe(5);
  });

  it("the live figures are the server's lineFigures and free quantity does not enter", () => {
    const a = rowFigures(row({ freeQuantity: "" }), "INTRA");
    const b = rowFigures(row({ freeQuantity: "40" }), "INTRA");
    expect(a).toEqual(b);
    expect(a).toEqual(lineFigures({ quantity: 6, unitCost: "10.00", discountPercent: "0.00", gstRate: "12.00", supply: "INTRA" }));
  });

  it("builds the lines the server's schema takes", () => {
    expect(receiptLines([row({ batchNo: " b1 ", freeQuantity: "2", mrp: "15", discountPercent: "" })])).toEqual([
      { itemId: 4, poLineId: 11, batchNo: "b1", expiryDate: "2030-01-01", mrp: "15.00", quantity: 6, freeQuantity: 2, unitCost: "10.00", discountPercent: "0", gstRate: "12.00" },
    ]);
  });
});
