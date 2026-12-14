import { describe, expect, it } from "vitest";
import {
  grnLineSchema,
  poFilterSchema,
  poLineSchema,
  reasonSchema,
  reorderCreateSchema,
  returnFilterSchema,
  saveGrnSchema,
  savePoSchema,
  saveReturnSchema,
  saveTransferSchema,
  transferFilterSchema,
  updatePoSchema,
} from "../validations/purchase-validation.js";

const REQ = "123e4567-e89b-42d3-a456-426614174000";
const line = { itemId: "3", quantity: "10", unitCost: "12.5", discountPercent: "", gstRate: "12" };
const po = { poType: "REGULAR", supplierId: "2", poDate: "2026-12-13", lines: [line], requestId: REQ, intent: "DRAFT" };
const grnLine = { ...line, batchNo: "b-1", mrp: "15", quantity: "10" };
const grn = { receiptType: "DIRECT", supplierId: "2", supplierInvoiceNo: "INV-1", invoiceDate: "2026-12-13", lines: [grnLine], requestId: REQ };

describe("poLineSchema", () => {
  it("normalises amounts and percents and turns a blank discount into 0.00", () => {
    expect(poLineSchema.parse(line)).toEqual({ itemId: 3, quantity: 10, unitCost: "12.50", discountPercent: "0.00", gstRate: "12.00" });
  });

  it("refuses a blank, null or missing GST rate with 'Choose the GST rate.' in both line schemas", () => {
    for (const bad of ["", "  ", null, undefined]) {
      for (const [schema, base] of [[poLineSchema, line], [grnLineSchema, grnLine]]) {
        const r = schema.safeParse({ ...base, gstRate: bad });
        expect(r.success).toBe(false);
        expect(r.error.issues.some((i) => i.path[0] === "gstRate" && i.message === "Choose the GST rate.")).toBe(true);
      }
    }
    const { gstRate: _omit, ...noRate } = line;
    expect(poLineSchema.safeParse(noRate).success).toBe(false);
  });

  it("accepts a real 0% GST rate and keeps it as 0.00; a blank discount still becomes 0.00", () => {
    expect(poLineSchema.parse({ ...line, gstRate: "0", discountPercent: "" })).toMatchObject({ gstRate: "0.00", discountPercent: "0.00" });
    expect(poLineSchema.parse({ ...line, gstRate: 0 }).gstRate).toBe("0.00");
    expect(grnLineSchema.parse({ ...grnLine, gstRate: "0" }).gstRate).toBe("0.00");
  });

  it("refuses a quantity of 0 and a discount above 100", () => {
    expect(poLineSchema.safeParse({ ...line, quantity: "0" }).success).toBe(false);
    expect(poLineSchema.safeParse({ ...line, discountPercent: "100.01" }).success).toBe(false);
  });
});

describe("savePoSchema", () => {
  it("turns blank optional ids, dates and notes into null", () => {
    const d = savePoSchema.parse({ ...po, departmentId: "", expectedDate: "", notes: "  " });
    expect(d.departmentId).toBeNull();
    expect(d.expectedDate).toBeNull();
    expect(d.notes).toBeNull();
    expect(savePoSchema.parse(po).departmentId).toBeNull();
  });

  it("keeps a chosen store and the intent", () => {
    const d = savePoSchema.parse({ ...po, departmentId: "7", intent: "ISSUE" });
    expect(d.departmentId).toBe(7);
    expect(d.intent).toBe("ISSUE");
  });

  it("refuses an order with no lines and one with more than 100", () => {
    expect(savePoSchema.safeParse({ ...po, lines: [] }).success).toBe(false);
    expect(savePoSchema.safeParse({ ...po, lines: Array.from({ length: 101 }, () => line) }).success).toBe(false);
    expect(savePoSchema.safeParse({ ...po, lines: Array.from({ length: 100 }, () => line) }).success).toBe(true);
  });

  it("refuses a bad request id, intent or date", () => {
    expect(savePoSchema.safeParse({ ...po, requestId: "abc" }).success).toBe(false);
    expect(savePoSchema.safeParse({ ...po, intent: "SEND" }).success).toBe(false);
    expect(savePoSchema.safeParse({ ...po, poDate: "13/12/2026" }).success).toBe(false);
  });
});

describe("updatePoSchema", () => {
  it("needs the order being edited", () => {
    expect(updatePoSchema.safeParse(po).success).toBe(false);
    expect(updatePoSchema.parse({ ...po, poId: "9" }).poId).toBe(9);
  });
});

describe("reasonSchema", () => {
  it("accepts 3 to 250 characters after trimming", () => {
    expect(reasonSchema.safeParse("  abc ").success).toBe(true);
    expect(reasonSchema.safeParse("a".repeat(250)).success).toBe(true);
  });

  it("refuses fewer than 3 and more than 250", () => {
    expect(reasonSchema.safeParse(" ab ").success).toBe(false);
    expect(reasonSchema.safeParse("").success).toBe(false);
    expect(reasonSchema.safeParse("a".repeat(251)).success).toBe(false);
  });
});

describe("grnLineSchema", () => {
  it("turns a blank PO line and expiry into null, a blank free quantity into 0, and upper-cases the batch", () => {
    const d = grnLineSchema.parse({ ...grnLine, poLineId: "", expiryDate: "", freeQuantity: "" });
    expect(d.poLineId).toBeNull();
    expect(d.expiryDate).toBeNull();
    expect(d.freeQuantity).toBe(0);
    expect(d.batchNo).toBe("B-1");
    expect(d.mrp).toBe("15.00");
  });

  it("refuses a quantity of 0", () => {
    expect(grnLineSchema.safeParse({ ...grnLine, quantity: "0" }).success).toBe(false);
  });

  it("refuses a negative free quantity but accepts 0 and a positive one", () => {
    expect(grnLineSchema.safeParse({ ...grnLine, freeQuantity: "-1" }).success).toBe(false);
    expect(grnLineSchema.parse({ ...grnLine, freeQuantity: "0" }).freeQuantity).toBe(0);
    expect(grnLineSchema.parse({ ...grnLine, freeQuantity: "2" }).freeQuantity).toBe(2);
  });

  it("accepts an expiry date only as YYYY-MM-DD", () => {
    expect(grnLineSchema.parse({ ...grnLine, expiryDate: "2027-06-30" }).expiryDate).toBe("2027-06-30");
    expect(grnLineSchema.safeParse({ ...grnLine, expiryDate: "30/06/2027" }).success).toBe(false);
    expect(grnLineSchema.safeParse({ ...grnLine, expiryDate: "2027-6-30" }).success).toBe(false);
  });

  it("keeps a PO line id", () => {
    expect(grnLineSchema.parse({ ...grnLine, poLineId: "44" }).poLineId).toBe(44);
  });
});

describe("saveGrnSchema", () => {
  it("turns blank optional ids into null on a direct receipt", () => {
    const d = saveGrnSchema.parse({ ...grn, poId: "", departmentId: "", notes: "" });
    expect(d.poId).toBeNull();
    expect(d.departmentId).toBeNull();
    expect(d.notes).toBeNull();
  });

  it("needs a purchase order for a PO receipt and none for a direct one", () => {
    expect(saveGrnSchema.safeParse({ ...grn, receiptType: "PO" }).success).toBe(false);
    expect(saveGrnSchema.parse({ ...grn, receiptType: "PO", poId: "5" }).poId).toBe(5);
    expect(saveGrnSchema.safeParse({ ...grn, receiptType: "DIRECT", poId: "5" }).success).toBe(false);
  });

  it("refuses a receipt with no lines and the same batch of an item twice", () => {
    expect(saveGrnSchema.safeParse({ ...grn, lines: [] }).success).toBe(false);
    expect(saveGrnSchema.safeParse({ ...grn, lines: [grnLine, { ...grnLine, batchNo: "B-1" }] }).success).toBe(false);
    expect(saveGrnSchema.safeParse({ ...grn, lines: [grnLine, { ...grnLine, batchNo: "B-2" }] }).success).toBe(true);
  });
});

describe("reorderCreateSchema", () => {
  const input = { departmentId: "4", groups: [{ supplierId: "2", lines: [{ itemId: "3", quantity: "25" }] }], requestId: REQ };

  it("parses the groups per supplier", () => {
    expect(reorderCreateSchema.parse(input)).toEqual({ departmentId: 4, groups: [{ supplierId: 2, lines: [{ itemId: 3, quantity: 25 }] }], requestId: REQ });
  });

  it("refuses no groups, an empty group and a quantity of 0", () => {
    expect(reorderCreateSchema.safeParse({ ...input, groups: [] }).success).toBe(false);
    expect(reorderCreateSchema.safeParse({ ...input, groups: [{ supplierId: "2", lines: [] }] }).success).toBe(false);
    expect(reorderCreateSchema.safeParse({ ...input, groups: [{ supplierId: "2", lines: [{ itemId: "3", quantity: "0" }] }] }).success).toBe(false);
  });
});

describe("poFilterSchema", () => {
  it("drops anything unusable instead of failing", () => {
    expect(poFilterSchema.parse({ status: "NOPE", supplierId: "x", from: "yesterday", page: "-3" })).toEqual({ status: undefined, supplierId: undefined, from: undefined, page: 1 });
  });

  it("keeps valid filters", () => {
    expect(poFilterSchema.parse({ status: "ISSUED", supplierId: "2", from: "2026-12-01", to: "2026-12-31", page: "3" })).toMatchObject({ status: "ISSUED", supplierId: 2, from: "2026-12-01", to: "2026-12-31", page: 3 });
  });
});

describe("saveReturnSchema", () => {
  const ret = { receiptId: "5", returnDate: "2026-12-13", reason: "Damaged in transit", lines: [{ receiptLineId: "11", quantity: "3" }], requestId: REQ };

  it("parses a return and turns a blank credit note number into null", () => {
    expect(saveReturnSchema.parse({ ...ret, supplierCreditNoteNo: "  " })).toEqual({
      receiptId: 5,
      returnDate: "2026-12-13",
      supplierCreditNoteNo: null,
      reason: "Damaged in transit",
      lines: [{ receiptLineId: 11, quantity: 3 }],
      requestId: REQ,
    });
    expect(saveReturnSchema.parse({ ...ret, supplierCreditNoteNo: " CN-7 " }).supplierCreditNoteNo).toBe("CN-7");
  });

  it("refuses a blank or too short reason with 'Give a reason.'", () => {
    for (const bad of ["", "   ", "ab", undefined]) {
      const r = saveReturnSchema.safeParse({ ...ret, reason: bad });
      expect(r.success).toBe(false);
      expect(r.error.issues.some((i) => i.path[0] === "reason" && i.message === "Give a reason.")).toBe(true);
    }
  });

  it("refuses a quantity of 0, a negative one and a decimal one", () => {
    for (const bad of ["0", "-1", "1.5"]) {
      expect(saveReturnSchema.safeParse({ ...ret, lines: [{ receiptLineId: "11", quantity: bad }] }).success).toBe(false);
    }
  });

  it("needs at least one line and at most 100", () => {
    expect(saveReturnSchema.safeParse({ ...ret, lines: [] }).success).toBe(false);
    expect(saveReturnSchema.safeParse({ ...ret, lines: Array.from({ length: 101 }, (_, i) => ({ receiptLineId: String(i + 1), quantity: "1" })) }).success).toBe(false);
  });

  it("refuses a bad request id, receipt, receipt line or date", () => {
    expect(saveReturnSchema.safeParse({ ...ret, requestId: "abc" }).success).toBe(false);
    expect(saveReturnSchema.safeParse({ ...ret, receiptId: "" }).success).toBe(false);
    expect(saveReturnSchema.safeParse({ ...ret, lines: [{ receiptLineId: "x", quantity: "1" }] }).success).toBe(false);
    expect(saveReturnSchema.safeParse({ ...ret, returnDate: "13/12/2026" }).success).toBe(false);
  });

  it("leaves a receipt line named twice to the service", () => {
    expect(saveReturnSchema.safeParse({ ...ret, lines: [{ receiptLineId: "11", quantity: "1" }, { receiptLineId: "11", quantity: "2" }] }).success).toBe(true);
  });
});

describe("saveTransferSchema", () => {
  const tr = { fromDepartmentId: "4", toDepartmentId: "6", transferDate: "2026-12-13", lines: [{ batchId: "21", quantity: "2" }], requestId: REQ };

  it("parses a transfer; the reason is optional and blank becomes null", () => {
    expect(saveTransferSchema.parse({ ...tr, reason: "" })).toEqual({ fromDepartmentId: 4, toDepartmentId: 6, transferDate: "2026-12-13", reason: null, lines: [{ batchId: 21, quantity: 2 }], requestId: REQ });
    expect(saveTransferSchema.parse(tr).reason).toBeNull();
    expect(saveTransferSchema.parse({ ...tr, reason: " Ward top-up " }).reason).toBe("Ward top-up");
  });

  it("refuses a quantity of 0, a negative one and a decimal one", () => {
    for (const bad of ["0", "-1", "1.5"]) {
      expect(saveTransferSchema.safeParse({ ...tr, lines: [{ batchId: "21", quantity: bad }] }).success).toBe(false);
    }
  });

  it("needs both stores, a date, at least one line and a valid request id", () => {
    expect(saveTransferSchema.safeParse({ ...tr, fromDepartmentId: "" }).success).toBe(false);
    expect(saveTransferSchema.safeParse({ ...tr, toDepartmentId: undefined }).success).toBe(false);
    expect(saveTransferSchema.safeParse({ ...tr, transferDate: "" }).success).toBe(false);
    expect(saveTransferSchema.safeParse({ ...tr, lines: [] }).success).toBe(false);
    expect(saveTransferSchema.safeParse({ ...tr, requestId: "not-a-uuid" }).success).toBe(false);
    expect(saveTransferSchema.safeParse({ ...tr, lines: [{ batchId: "0", quantity: "1" }] }).success).toBe(false);
  });

  it("refuses a reason over 250 characters", () => {
    expect(saveTransferSchema.safeParse({ ...tr, reason: "a".repeat(251) }).success).toBe(false);
  });
});

describe("return and transfer list filters", () => {
  it("drop anything unusable instead of failing", () => {
    expect(returnFilterSchema.parse({ supplierId: "x", from: "yesterday", q: "", page: "-3" })).toEqual({ supplierId: undefined, q: undefined, from: undefined, to: undefined, page: 1 });
    expect(transferFilterSchema.parse({ departmentId: "0", to: "31-12-2026", q: "a".repeat(31), page: "abc" })).toEqual({ departmentId: undefined, q: undefined, from: undefined, to: undefined, page: 1 });
  });

  it("keep valid filters", () => {
    expect(returnFilterSchema.parse({ supplierId: "2", q: " DN-0001 ", from: "2026-12-01", to: "2026-12-31", page: "2" })).toEqual({ supplierId: 2, q: "DN-0001", from: "2026-12-01", to: "2026-12-31", page: 2 });
    expect(transferFilterSchema.parse({ departmentId: "4", q: "ST", from: "2026-12-01", page: "1" })).toEqual({ departmentId: 4, q: "ST", from: "2026-12-01", to: undefined, page: 1 });
  });
});
