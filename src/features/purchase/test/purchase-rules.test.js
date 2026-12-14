import { describe, expect, it } from "vitest";
import { toPaise } from "../../inventory/rules/stock-rules.js";
import { canTransition, documentTotals, lineFigures, poStatusAfterReceipt, reorderShortfall, suggestedQuantity, supplyType } from "../rules/purchase-rules.js";

const taxOnly = (taxable) => ({ taxable, cgst: "0.00", sgst: "0.00", igst: "0.00" });

describe("supplyType", () => {
  it("is INTRA for the same state and INTER for another", () => {
    expect(supplyType("32", "32")).toBe("INTRA");
    expect(supplyType("32", "33")).toBe("INTER");
  });

  it("is null when either state is blank, so the caller refuses instead of guessing", () => {
    expect(supplyType("", "32")).toBeNull();
    expect(supplyType(null, "32")).toBeNull();
    expect(supplyType("32", "")).toBeNull();
    expect(supplyType("32", undefined)).toBeNull();
  });
});

describe("lineFigures", () => {
  it("works out a line: gross, discount, taxable, and tax split in two for the same state", () => {
    const f = lineFigures({ quantity: 10, unitCost: "12.50", discountPercent: "10", gstRate: "12", supply: "INTRA" });
    expect(f).toEqual({ gross: "125.00", discount: "12.50", taxable: "112.50", cgst: "6.75", sgst: "6.75", igst: "0.00", lineTotal: "126.00" });
  });

  it("rounds tax half up (0.505 -> 0.51) and gives the odd paisa to SGST", () => {
    const f = lineFigures({ quantity: 1, unitCost: "10.10", discountPercent: "0", gstRate: "5", supply: "INTRA" });
    expect(f.taxable).toBe("10.10");
    expect(f.cgst).toBe("0.25");
    expect(f.sgst).toBe("0.26");
    expect(toPaise(f.cgst) + toPaise(f.sgst)).toBe(51);
    expect(f.lineTotal).toBe("10.61");
  });

  it("puts all the tax in IGST for another state", () => {
    const f = lineFigures({ quantity: 10, unitCost: "12.50", discountPercent: "10", gstRate: "12", supply: "INTER" });
    expect(f.igst).toBe("13.50");
    expect(f.cgst).toBe("0.00");
    expect(f.sgst).toBe("0.00");
    expect(f.lineTotal).toBe("126.00");
  });

  it("charges no tax at a zero GST rate", () => {
    const f = lineFigures({ quantity: 4, unitCost: "25.00", discountPercent: "0", gstRate: "0", supply: "INTRA" });
    expect(f).toEqual({ gross: "100.00", discount: "0.00", taxable: "100.00", cgst: "0.00", sgst: "0.00", igst: "0.00", lineTotal: "100.00" });
  });

  it("takes everything off at a 100% discount (taxable 0, no tax)", () => {
    const f = lineFigures({ quantity: 5, unitCost: "20.00", discountPercent: "100", gstRate: "12", supply: "INTRA" });
    expect(f).toMatchObject({ gross: "100.00", discount: "100.00", taxable: "0.00", cgst: "0.00", sgst: "0.00", lineTotal: "0.00" });
  });

  it("handles a decimal discount percent (2.5%) with half-up rounding", () => {
    // gross 1.98, discount 0.0495 -> 0.05, taxable 1.93, tax 18% of 1.93 = 0.3474 -> 0.35 -> cgst 0.17, sgst 0.18
    const f = lineFigures({ quantity: 2, unitCost: "0.99", discountPercent: "2.5", gstRate: "18", supply: "INTRA" });
    expect(f).toMatchObject({ gross: "1.98", discount: "0.05", taxable: "1.93", cgst: "0.17", sgst: "0.18", lineTotal: "2.28" });
  });

  it("keeps every paisa on a large amount (99999 x 9999.99)", () => {
    const f = lineFigures({ quantity: 99999, unitCost: "9999.99", discountPercent: "0", gstRate: "0", supply: "INTRA" });
    expect(f.gross).toBe("999989000.01");
    expect(f.lineTotal).toBe("999989000.01");
  });

  it("splits tax exactly on a large amount: cgst + sgst equals the tax", () => {
    const f = lineFigures({ quantity: 99999, unitCost: "9999.99", discountPercent: "0", gstRate: "18", supply: "INTRA" });
    expect(toPaise(f.cgst) + toPaise(f.sgst) + toPaise(f.taxable)).toBe(toPaise(f.lineTotal));
  });
});

describe("documentTotals", () => {
  it("rounds 231.11 to 231.00 with a round-off of -0.11", () => {
    const t = documentTotals([
      { taxable: "112.50", cgst: "6.75", sgst: "6.75", igst: "0.00" },
      { taxable: "100.10", cgst: "2.50", sgst: "2.51", igst: "0.00" },
    ]);
    expect(t).toMatchObject({ taxableTotal: "212.60", cgstTotal: "9.25", sgstTotal: "9.26", igstTotal: "0.00", totalAmount: "231.00", roundOff: "-0.11" });
  });

  it("rounds half up at 50 paise and keeps the round-off within 0.50", () => {
    expect(documentTotals([taxOnly("10.49")])).toMatchObject({ totalAmount: "10.00", roundOff: "-0.49" });
    expect(documentTotals([taxOnly("10.50")])).toMatchObject({ totalAmount: "11.00", roundOff: "0.50" });
    expect(documentTotals([taxOnly("10.51")])).toMatchObject({ totalAmount: "11.00", roundOff: "0.49" });
    expect(documentTotals([taxOnly("10.00")])).toMatchObject({ totalAmount: "10.00", roundOff: "0.00" });
    expect(documentTotals([taxOnly("0.49")])).toMatchObject({ totalAmount: "0.00", roundOff: "-0.49" });
  });

  it("makes the header the exact sum of three lines, and the total equals taxable + tax + round-off", () => {
    const a = lineFigures({ quantity: 3, unitCost: "99.99", discountPercent: "5", gstRate: "12", supply: "INTRA" });
    const b = lineFigures({ quantity: 7, unitCost: "3.33", discountPercent: "0", gstRate: "5", supply: "INTRA" });
    const c = lineFigures({ quantity: 2, unitCost: "0.99", discountPercent: "2.5", gstRate: "18", supply: "INTRA" });
    const lines = [a, b, c];
    const t = documentTotals(lines);
    const sum = (key) => lines.reduce((s, l) => s + toPaise(l[key]), 0);
    expect(toPaise(t.taxableTotal)).toBe(sum("taxable"));
    expect(toPaise(t.cgstTotal)).toBe(sum("cgst"));
    expect(toPaise(t.sgstTotal)).toBe(sum("sgst"));
    expect(toPaise(t.igstTotal)).toBe(sum("igst"));
    expect(t).toMatchObject({ subtotal: "325.26", discountTotal: "15.05", taxableTotal: "310.21", cgstTotal: "17.85", sgstTotal: "17.87", totalAmount: "346.00", roundOff: "0.07" });
    expect(toPaise(t.taxableTotal) + toPaise(t.cgstTotal) + toPaise(t.sgstTotal) + toPaise(t.igstTotal) + toPaise(t.roundOff)).toBe(toPaise(t.totalAmount));
  });

  it("totals an INTER document with the tax in IGST only", () => {
    const l = lineFigures({ quantity: 10, unitCost: "12.50", discountPercent: "10", gstRate: "12", supply: "INTER" });
    expect(documentTotals([l])).toMatchObject({ taxableTotal: "112.50", cgstTotal: "0.00", sgstTotal: "0.00", igstTotal: "13.50", totalAmount: "126.00", roundOff: "0.00" });
  });
});

describe("poStatusAfterReceipt", () => {
  it("is PARTLY_RECEIVED while any line is short", () => {
    expect(
      poStatusAfterReceipt([
        { orderedQuantity: 10, receivedQuantity: 10 },
        { orderedQuantity: 5, receivedQuantity: 3 },
      ]),
    ).toBe("PARTLY_RECEIVED");
  });

  it("is CLOSED when every line is fully received", () => {
    expect(
      poStatusAfterReceipt([
        { orderedQuantity: 10, receivedQuantity: 10 },
        { orderedQuantity: 5, receivedQuantity: 5 },
      ]),
    ).toBe("CLOSED");
  });
});

describe("canTransition", () => {
  it("allows editing and issuing only a draft", () => {
    expect(canTransition("DRAFT", "edit")).toBe(true);
    expect(canTransition("DRAFT", "issue")).toBe(true);
    expect(canTransition("ISSUED", "edit")).toBe(false);
    expect(canTransition("ISSUED", "issue")).toBe(false);
  });

  it("cannot receive a cancelled, closed or draft order", () => {
    expect(canTransition("CANCELLED", "receive")).toBe(false);
    expect(canTransition("CLOSED", "receive")).toBe(false);
    expect(canTransition("DRAFT", "receive")).toBe(false);
    expect(canTransition("ISSUED", "receive")).toBe(true);
    expect(canTransition("PARTLY_RECEIVED", "receive")).toBe(true);
  });

  it("cancels only an order with no receipt, and closes only a partly received one", () => {
    expect(canTransition("DRAFT", "cancel")).toBe(true);
    expect(canTransition("ISSUED", "cancel")).toBe(true);
    expect(canTransition("PARTLY_RECEIVED", "cancel")).toBe(false);
    expect(canTransition("CLOSED", "cancel")).toBe(false);
    expect(canTransition("PARTLY_RECEIVED", "close")).toBe(true);
    expect(canTransition("ISSUED", "close")).toBe(false);
    expect(canTransition("CANCELLED", "close")).toBe(false);
  });

  it("refuses an unknown action", () => {
    expect(canTransition("DRAFT", "delete")).toBe(false);
  });
});

describe("reorder rules", () => {
  it("counts open order quantity against the shortfall", () => {
    expect(reorderShortfall({ reorderLevel: 20, onHand: 5, openOrdered: 10 })).toBe(5);
  });

  it("is 0 when stock and open orders cover the level", () => {
    expect(reorderShortfall({ reorderLevel: 20, onHand: 5, openOrdered: 15 })).toBe(0);
    expect(reorderShortfall({ reorderLevel: 20, onHand: 30, openOrdered: 0 })).toBe(0);
  });

  it("suggests the reorder quantity, or the shortfall when that is 0", () => {
    expect(suggestedQuantity({ shortfall: 5, reorderQuantity: 50 })).toBe(50);
    expect(suggestedQuantity({ shortfall: 5, reorderQuantity: 0 })).toBe(5);
  });
});
