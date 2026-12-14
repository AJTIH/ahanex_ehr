import { describe, expect, it } from "vitest";
import { addDays, expiryState, lineAmount, sumAmounts, summarizeItems } from "../rules/stock-rules.js";
import { createItemSchema, moveStockSchema, receiveStockSchema } from "../validations/inventory-validation.js";

describe("expiryState", () => {
  const today = "2026-11-29";
  it("tells expired, near, fine and no-expiry batches apart", () => {
    expect(expiryState("2026-11-28", today)).toBe("EXPIRED");
    expect(expiryState("2026-11-29", today)).toBe("NEAR"); // expires today: still usable, but flagged
    expect(expiryState("2027-01-28", today)).toBe("NEAR"); // 60 days out
    expect(expiryState("2027-01-29", today)).toBe("OK");
    expect(expiryState(null, today)).toBe("NONE");
  });

  it("adds days across month ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -30)).toBe("2026-01-30");
  });
});

describe("summarizeItems", () => {
  const items = [
    { id: 1, reorderLevel: 100 },
    { id: 2, reorderLevel: 0 },
    { id: 3, reorderLevel: 10 },
  ];
  const batches = [
    { id: 11, itemId: 1, departmentId: 1, qtyOnHand: 60, unitCost: "2.50", expiryDate: "2027-05-01" },
    { id: 12, itemId: 1, departmentId: 1, qtyOnHand: 40, unitCost: "3.00", expiryDate: "2027-02-01" },
  ];

  it("totals quantity and value per item across its batches and finds the nearest expiry", () => {
    const [a] = summarizeItems(items, batches);
    expect(a).toMatchObject({ totalQty: 100, stockValue: "270.00", batchCount: 2, nearestExpiry: "2027-02-01" });
  });

  it("sums an item's rows across stores and counts a batch held in two stores once", () => {
    const rows = [
      { id: 11, itemId: 1, departmentId: 1, qtyOnHand: 100, unitCost: "2.00", expiryDate: "2027-05-01" },
      { id: 11, itemId: 1, departmentId: 2, qtyOnHand: 5, unitCost: "2.00", expiryDate: "2027-05-01" },
      { id: 12, itemId: 1, departmentId: 2, qtyOnHand: 10, unitCost: "1.50", expiryDate: "2027-03-01" },
    ];
    const [a] = summarizeItems(items, rows);
    expect(a).toMatchObject({ totalQty: 115, stockValue: "225.00", batchCount: 2, nearestExpiry: "2027-03-01", isLow: false });
  });

  it("measures isLow on `lowFrom` (every store) when given, while the totals stay those of the rows passed (one store)", () => {
    const lowItems = [{ id: 1, reorderLevel: 50 }];
    const main = { id: 11, itemId: 1, departmentId: 1, qtyOnHand: 40, unitCost: "2.00", expiryDate: "2027-05-01" };
    const ward = { id: 11, itemId: 1, departmentId: 2, qtyOnHand: 5, unitCost: "2.00", expiryDate: "2027-05-01" };
    // Campus total 45 <= 50: low, although the ward's own 5 is shown.
    expect(summarizeItems(lowItems, [ward], { lowFrom: [main, ward] })[0]).toMatchObject({ totalQty: 5, stockValue: "10.00", isLow: true });
    // Campus total 60 > 50: not low, although the ward alone holds 5.
    expect(summarizeItems(lowItems, [ward], { lowFrom: [{ ...main, qtyOnHand: 55 }, ward] })[0]).toMatchObject({ totalQty: 5, isLow: false });
    // Without lowFrom, isLow uses the rows passed (existing callers unchanged).
    expect(summarizeItems(lowItems, [ward])[0]).toMatchObject({ totalQty: 5, isLow: true });
    expect(summarizeItems(lowItems, [{ ...main, qtyOnHand: 55 }])[0]).toMatchObject({ totalQty: 55, isLow: false });
  });

  it("flags low stock at or below the reorder level, never for a level of 0, and shows an item with no stock as empty", () => {
    const [a, b, c] = summarizeItems(items, batches);
    expect(a.isLow).toBe(true); // 100 <= 100
    expect(b.isLow).toBe(false); // no reorder level
    expect(c).toMatchObject({ totalQty: 0, isLow: true, stockValue: "0.00" });
  });

  it("works money in paise", () => {
    expect(lineAmount("0.10", 3)).toBe("0.30");
    expect(sumAmounts(["0.10", "0.20"])).toBe("0.30");
  });
});

describe("inventory validation", () => {
  it("normalizes an item", () => {
    expect(createItemSchema.parse({ code: "para500", name: " Paracetamol ", categoryId: "1", unit: "TAB", reorderLevel: "200", trackExpiry: true })).toEqual({
      code: "PARA500",
      name: "Paracetamol",
      categoryId: 1,
      unit: "TAB",
      reorderLevel: 200,
      trackExpiry: true,
      hsnCode: null,
      defaultGstRate: null,
      reorderQuantity: 0,
      preferredSupplierId: null,
    });
    expect(createItemSchema.safeParse({ code: "P", name: "x", categoryId: "1", unit: "TAB", reorderLevel: "0", trackExpiry: true }).success).toBe(false);
    expect(createItemSchema.safeParse({ code: "PARA", name: "x", categoryId: "1", unit: "LITRE", reorderLevel: "0", trackExpiry: true }).success).toBe(false);
  });

  const line = { itemId: "1", batchNo: "b-01", expiryDate: "2027-06-01", quantity: "100", unitCost: "2.5", mrp: "4" };
  const receipt = { supplierId: "1", supplierInvoiceNo: "INV-77", invoiceDate: "2026-11-29", lines: [line] };

  it("normalizes a receipt: batch number upper case, money with two decimals", () => {
    const parsed = receiveStockSchema.parse(receipt);
    expect(parsed.lines[0]).toMatchObject({ itemId: 1, batchNo: "B-01", quantity: 100, unitCost: "2.50", mrp: "4.00", gstRate: "0.00" });
    expect(parsed.notes).toBeNull();
  });

  it("keeps a receipt line's GST rate with two decimals, any 0-100 rate (the master decides which are in use)", () => {
    expect(receiveStockSchema.parse({ ...receipt, lines: [{ ...line, gstRate: "5" }] }).lines[0].gstRate).toBe("5.00");
    expect(receiveStockSchema.parse({ ...receipt, lines: [{ ...line, gstRate: 40 }] }).lines[0].gstRate).toBe("40.00");
    expect(receiveStockSchema.parse({ ...receipt, lines: [{ ...line, gstRate: "" }] }).lines[0].gstRate).toBe("0.00");
    expect(receiveStockSchema.safeParse({ ...receipt, lines: [{ ...line, gstRate: "101" }] }).success).toBe(false);
    expect(receiveStockSchema.safeParse({ ...receipt, lines: [{ ...line, gstRate: "abc" }] }).success).toBe(false);
  });

  it("refuses an empty receipt, the same batch twice, a zero quantity and a bad amount", () => {
    expect(receiveStockSchema.safeParse({ ...receipt, lines: [] }).success).toBe(false);
    expect(receiveStockSchema.safeParse({ ...receipt, lines: [line, { ...line, batchNo: "B-01" }] }).success).toBe(false);
    expect(receiveStockSchema.safeParse({ ...receipt, lines: [{ ...line, quantity: "0" }] }).success).toBe(false);
    expect(receiveStockSchema.safeParse({ ...receipt, lines: [{ ...line, unitCost: "abc" }] }).success).toBe(false);
  });

  it("needs a reason of a few words for a stock movement", () => {
    expect(moveStockSchema.safeParse({ batchId: "5", fromDepartmentId: "2", kind: "ISSUE", quantity: "3", reason: "Used" }).success).toBe(true);
    expect(moveStockSchema.safeParse({ batchId: "5", fromDepartmentId: "2", kind: "ISSUE", quantity: "3", reason: " " }).success).toBe(false);
    expect(moveStockSchema.safeParse({ batchId: "5", fromDepartmentId: "2", kind: "TRANSFER", quantity: "3", reason: "Used" }).success).toBe(false);
  });

  it("needs the store a movement leaves from, and takes an empty destination as none", () => {
    expect(moveStockSchema.parse({ batchId: "5", fromDepartmentId: "2", kind: "ISSUE", quantity: "3", reason: "Used", departmentId: "" })).toEqual({
      batchId: 5,
      fromDepartmentId: 2,
      kind: "ISSUE",
      quantity: 3,
      reason: "Used",
      departmentId: null,
    });
    expect(moveStockSchema.safeParse({ batchId: "5", kind: "ISSUE", quantity: "3", reason: "Used" }).success).toBe(false);
    expect(moveStockSchema.safeParse({ batchId: "5", fromDepartmentId: "0", kind: "ISSUE", quantity: "3", reason: "Used" }).success).toBe(false);
  });
});
