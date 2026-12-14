import { describe, expect, it } from "vitest";
import { fromPaise, toPaise } from "../../inventory/rules/stock-rules.js";
import { refundDue, returnableQuantity, returnLineFigures, returnTotals, saleIsReturnable } from "../rules/sale-return-rules.js";

// Runs several returns of one sale line the way the service does: the units and sums already returned are carried to the next return.
function returnInTurn(saleLine, quantities) {
  let before = { quantity: 0, taxable: "0.00", cgst: "0.00", sgst: "0.00" };
  return quantities.map((quantity) => {
    const f = returnLineFigures({ saleLine, returnedBefore: before, quantity });
    const add = (a, b) => fromPaise(toPaise(a) + toPaise(b));
    before = { quantity: before.quantity + quantity, taxable: add(before.taxable, f.taxableAmount), cgst: add(before.cgst, f.cgstAmount), sgst: add(before.sgst, f.sgstAmount) };
    return f;
  });
}
const sum = (results, key) => results.reduce((t, r) => t + toPaise(r[key]), 0);

// 3 units, taxable 83.33, 5% GST = 4.17 (round 4.1665) -> CGST 2.08 (floor), SGST 2.09 (the odd paisa).
const taxed = { quantity: 3, taxableAmount: "83.33", cgstAmount: "2.08", sgstAmount: "2.09" };

describe("returnableQuantity", () => {
  it("is sold less returned, never negative, reading text", () => {
    expect(returnableQuantity({ sold: 10, returned: 3 })).toBe(7);
    expect(returnableQuantity({ sold: 10, returned: 10 })).toBe(0);
    expect(returnableQuantity({ sold: 10, returned: 12 })).toBe(0);
    expect(returnableQuantity({ sold: "5", returned: "2" })).toBe(3);
    expect(returnableQuantity({ sold: 4, returned: 0 })).toBe(4);
  });
});

describe("returnLineFigures", () => {
  it("credits a taxed line with an odd paisa: partials 1+1, then the closing return equals the line exactly", () => {
    const r = returnInTurn(taxed, [1, 1, 1]);
    // c=1: taxable floor(8333/3)=2777, cgst floor(208/3)=69, sgst floor(209/3)=69
    expect(r[0]).toEqual({ taxableAmount: "27.77", cgstAmount: "0.69", sgstAmount: "0.69", lineTotal: "29.15" });
    // c=2: taxable 5555 (-2777 = 2778), cgst 138 (-69 = 69), sgst floor(418/3)=139 (-69 = 70)
    expect(r[1]).toEqual({ taxableAmount: "27.78", cgstAmount: "0.69", sgstAmount: "0.70", lineTotal: "29.17" });
    // closing: 8333-5555=2778, 208-138=70, 209-139=70
    expect(r[2]).toEqual({ taxableAmount: "27.78", cgstAmount: "0.70", sgstAmount: "0.70", lineTotal: "29.18" });
    expect(sum(r, "taxableAmount")).toBe(8333);
    expect(sum(r, "cgstAmount")).toBe(208);
    expect(sum(r, "sgstAmount")).toBe(209);
  });

  it("a full return in one go equals the line", () => {
    expect(returnLineFigures({ saleLine: taxed, quantity: 3 })).toEqual({ taxableAmount: "83.33", cgstAmount: "2.08", sgstAmount: "2.09", lineTotal: "87.50" });
  });

  it("a partial then the rest (2 then 1) equals the line", () => {
    const r = returnInTurn(taxed, [2, 1]);
    expect(r[0]).toEqual({ taxableAmount: "55.55", cgstAmount: "1.38", sgstAmount: "1.39", lineTotal: "58.32" });
    expect(r[1]).toEqual({ taxableAmount: "27.78", cgstAmount: "0.70", sgstAmount: "0.70", lineTotal: "29.18" });
    expect(sum(r, "taxableAmount") + sum(r, "cgstAmount") + sum(r, "sgstAmount")).toBe(8750);
  });

  it("a legacy line with no tax credits no tax at any point", () => {
    const legacy = { quantity: 2, taxableAmount: "50.00", cgstAmount: "0.00", sgstAmount: "0.00" };
    const r = returnInTurn(legacy, [1, 1]);
    expect(r[0]).toEqual({ taxableAmount: "25.00", cgstAmount: "0.00", sgstAmount: "0.00", lineTotal: "25.00" });
    expect(r[1]).toEqual({ taxableAmount: "25.00", cgstAmount: "0.00", sgstAmount: "0.00", lineTotal: "25.00" });
  });

  it("a discounted line (the discount is already inside taxable) is returned in proportion", () => {
    // 4 units, 100.00 less 10.00 = taxable 90.00, 12% = 10.80 -> 5.40 + 5.40
    const line = { quantity: 4, taxableAmount: "90.00", cgstAmount: "5.40", sgstAmount: "5.40" };
    const r = returnInTurn(line, [3, 1]);
    expect(r[0]).toEqual({ taxableAmount: "67.50", cgstAmount: "4.05", sgstAmount: "4.05", lineTotal: "75.60" });
    expect(r[1]).toEqual({ taxableAmount: "22.50", cgstAmount: "1.35", sgstAmount: "1.35", lineTotal: "25.20" });
  });

  it("is monotone, never above the line, and adds up to it for any split into single units", () => {
    const line = { quantity: 7, taxableAmount: "123.45", cgstAmount: "3.09", sgstAmount: "3.10" };
    const r = returnInTurn(line, [1, 1, 1, 1, 1, 1, 1]);
    let runTaxable = 0;
    for (const f of r) {
      expect(toPaise(f.taxableAmount)).toBeGreaterThanOrEqual(0);
      expect(toPaise(f.cgstAmount)).toBeGreaterThanOrEqual(0);
      expect(toPaise(f.sgstAmount)).toBeGreaterThanOrEqual(0);
      runTaxable += toPaise(f.taxableAmount);
      expect(runTaxable).toBeLessThanOrEqual(12345);
    }
    expect(sum(r, "taxableAmount")).toBe(12345);
    expect(sum(r, "cgstAmount")).toBe(309);
    expect(sum(r, "sgstAmount")).toBe(310);
  });

  it("returns zeros for no quantity", () => {
    expect(returnLineFigures({ saleLine: taxed, quantity: 0 }).lineTotal).toBe("0.00");
  });

  it("refuses to take back more than the line sold, and earlier returns that exceed the line", () => {
    expect(() => returnLineFigures({ saleLine: taxed, returnedBefore: { quantity: 2, taxable: "55.55", cgst: "1.38", sgst: "1.39" }, quantity: 2 })).toThrow(/more units/);
    expect(() => returnLineFigures({ saleLine: taxed, returnedBefore: { quantity: 1, taxable: "100.00", cgst: "0.00", sgst: "0.00" }, quantity: 1 })).toThrow(/do not match/);
  });
});

describe("returnTotals", () => {
  it("sums the lines and rounds the total to the rupee with a signed round-off", () => {
    // 27.77 + 0.69 + 0.69 = 29.15 -> 29.00, round-off -0.15
    expect(returnTotals([{ taxableAmount: "27.77", cgstAmount: "0.69", sgstAmount: "0.69" }])).toEqual({ taxableTotal: "27.77", cgstTotal: "0.69", sgstTotal: "0.69", roundOff: "-0.15", totalAmount: "29.00" });
    // 27.78 + 0.69 + 0.70 = 29.17, plus 0.33 -> 29.50 up to 30.00, round-off +0.50
    expect(returnTotals([{ taxableAmount: "27.78", cgstAmount: "0.69", sgstAmount: "0.70" }, { taxableAmount: "0.33", cgstAmount: "0.00", sgstAmount: "0.00" }])).toEqual({
      taxableTotal: "28.11",
      cgstTotal: "0.69",
      sgstTotal: "0.70",
      roundOff: "0.50",
      totalAmount: "30.00",
    });
  });

  it("an exact rupee has no round-off", () => {
    expect(returnTotals([{ taxableAmount: "25.00", cgstAmount: "0.00", sgstAmount: "0.00" }]).roundOff).toBe("0.00");
  });
});

describe("refundDue", () => {
  it("is paid - (total - returns credited) - refunded, never below zero", () => {
    expect(refundDue({ paid: "100.00", total: "100.00", returnsCredited: "0.00", refunded: "0.00" })).toBe("0.00");
    expect(refundDue({ paid: "100.00", total: "100.00", returnsCredited: "40.00", refunded: "0.00" })).toBe("40.00");
    expect(refundDue({ paid: "100.00", total: "100.00", returnsCredited: "40.00", refunded: "25.00" })).toBe("15.00");
    expect(refundDue({ paid: "50.00", total: "100.00", returnsCredited: "40.00", refunded: "0.00" })).toBe("0.00");
    expect(refundDue({ paid: "100.00", total: "100.00", returnsCredited: "100.00", refunded: "0.00" })).toBe("100.00");
    expect(refundDue({ paid: "100.00", total: "100.00", returnsCredited: "40.00", refunded: "60.00" })).toBe("0.00");
  });

  it("never gives back more than was received and not yet refunded", () => {
    expect(refundDue({ paid: "87.50", total: "87.50", returnsCredited: "90.00", refunded: "0.00" })).toBe("87.50");
    expect(refundDue({ paid: "87.50", total: "87.50", returnsCredited: "90.00", refunded: "20.00" })).toBe("67.50");
  });
});

describe("saleIsReturnable", () => {
  it("is true when the lines add up to the total to the paisa (any sale since GST, or an older one without a whole-sale discount)", () => {
    expect(saleIsReturnable({ totalAmount: "112.00", linesTotal: "112.00" })).toBe(true);
    expect(saleIsReturnable({ totalAmount: "50", linesTotal: "50.00" })).toBe(true);
    expect(saleIsReturnable({ totalAmount: "50.00" })).toBe(true); // no lines total known: not refused
  });
  it("is false for an older sale whose whole-sale discount is not inside its lines, and for a one-paisa gap", () => {
    expect(saleIsReturnable({ totalAmount: "90.00", linesTotal: "100.00" })).toBe(false);
    expect(saleIsReturnable({ totalAmount: "112.00", linesTotal: "112.01" })).toBe(false);
  });
});
