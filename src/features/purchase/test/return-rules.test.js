import { describe, expect, it } from "vitest";
import { fromPaise, toPaise } from "../../inventory/rules/stock-rules.js";
import { creditUnits, returnableQuantity, returnLineFigures, returnSupply, returnTotals } from "../rules/return-rules.js";

// Runs several returns of one receipt line the way the service does: the units returned so far and the sums already credited are carried
// from one return to the next. Returns each return's credit units and figures.
function returnInTurn(receiptLine, quantities) {
  let returnedBefore = 0;
  let before = { creditQuantity: 0, taxable: "0.00", cgst: "0.00", sgst: "0.00", igst: "0.00" };
  return quantities.map((quantity) => {
    const units = creditUnits({ billedQuantity: receiptLine.quantity, freeQuantity: receiptLine.freeQuantity, returnedBefore, quantity });
    const figures = returnLineFigures({ receiptLine, creditedBefore: before, creditUnits: units });
    returnedBefore += quantity;
    const add = (a, b) => fromPaise(toPaise(a) + toPaise(b));
    before = {
      creditQuantity: before.creditQuantity + units,
      taxable: add(before.taxable, figures.taxableAmount),
      cgst: add(before.cgst, figures.cgstAmount),
      sgst: add(before.sgst, figures.sgstAmount),
      igst: add(before.igst, figures.igstAmount),
    };
    return { units, figures };
  });
}
const total = (results, key) => results.reduce((t, r) => t + toPaise(r.figures[key]), 0);

describe("returnableQuantity", () => {
  it("is what came in (billed + free) less what was returned, capped by the store's on-hand", () => {
    expect(returnableQuantity({ received: 12, freeQuantity: 2, returned: 0, onHand: 20 })).toBe(12);
    expect(returnableQuantity({ received: 12, freeQuantity: 2, returned: 3, onHand: 20 })).toBe(9);
    expect(returnableQuantity({ received: 12, freeQuantity: 2, returned: 3, onHand: 5 })).toBe(5);
  });

  it("is 0 once everything is back or the store holds none, and never negative", () => {
    expect(returnableQuantity({ received: 12, freeQuantity: 2, returned: 12, onHand: 20 })).toBe(0);
    expect(returnableQuantity({ received: 12, freeQuantity: 2, returned: 13, onHand: 20 })).toBe(0);
    expect(returnableQuantity({ received: 12, freeQuantity: 2, returned: 0, onHand: 0 })).toBe(0);
  });

  it("is the smaller of (received - returned) and on-hand, reading numbers given as text", () => {
    expect(returnableQuantity({ received: "10", freeQuantity: "2", returned: "4", onHand: "7" })).toBe(6);
    expect(returnableQuantity({ received: "10", freeQuantity: "2", returned: "4", onHand: "3" })).toBe(3);
    expect(returnableQuantity({ received: 10, freeQuantity: 2, returned: 4, onHand: -1 })).toBe(0);
  });
});

describe("creditUnits", () => {
  it("credits free units first: returns of 1, 3 and 6 of a line billed 8 with 2 free earn 0, 2 and 6 credit units (8 in all)", () => {
    const line = { billedQuantity: 8, freeQuantity: 2 };
    expect(creditUnits({ ...line, returnedBefore: 0, quantity: 1 })).toBe(0);
    expect(creditUnits({ ...line, returnedBefore: 1, quantity: 3 })).toBe(2);
    expect(creditUnits({ ...line, returnedBefore: 4, quantity: 6 })).toBe(6);
  });

  it("credits the billed quantity on a full return of a line with free units", () => {
    expect(creditUnits({ billedQuantity: 10, freeQuantity: 2, returnedBefore: 0, quantity: 12 })).toBe(10);
  });

  it("is never negative and never takes the running credit past the billed quantity", () => {
    expect(creditUnits({ billedQuantity: 8, freeQuantity: 2, returnedBefore: 5, quantity: 0 })).toBe(0);
    expect(creditUnits({ billedQuantity: 8, freeQuantity: 5, returnedBefore: 0, quantity: 1 })).toBe(0);
    expect(creditUnits({ billedQuantity: 8, freeQuantity: 2, returnedBefore: 0, quantity: -3 })).toBe(0);
    expect(creditUnits({ billedQuantity: 8, freeQuantity: 2, returnedBefore: 10, quantity: 1 })).toBe(0);
    expect(creditUnits({ billedQuantity: 8, freeQuantity: 0, returnedBefore: 0, quantity: 20 })).toBe(8);
  });
});

describe("returnLineFigures", () => {
  it("credits exactly the line's taxable 100.00 and tax on a full return of a line billed 10 with 2 free", () => {
    const receiptLine = { quantity: 10, freeQuantity: 2, taxableAmount: "100.00", gstRate: "12", cgstAmount: "6.00", sgstAmount: "6.00", igstAmount: "0.00" };
    const units = creditUnits({ billedQuantity: 10, freeQuantity: 2, returnedBefore: 0, quantity: 12 });
    expect(returnLineFigures({ receiptLine, creditUnits: units })).toEqual({ taxableAmount: "100.00", cgstAmount: "6.00", sgstAmount: "6.00", igstAmount: "0.00", lineTotal: "112.00" });
  });

  it("returns 1, 3 and 6 of a line billed 8 (2 free) at taxable 99.99: credits 0.00, 24.99 and 75.00 - exactly the line", () => {
    const receiptLine = { quantity: 8, freeQuantity: 2, taxableAmount: "99.99", gstRate: "5", cgstAmount: "2.50", sgstAmount: "2.50", igstAmount: "0.00" };
    const r = returnInTurn(receiptLine, [1, 3, 6]);
    expect(r.map((x) => x.units)).toEqual([0, 2, 6]);
    expect(r[0].figures).toEqual({ taxableAmount: "0.00", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "0.00", lineTotal: "0.00" });
    // floor(9999 x 2 / 8) = 2499; 5% of 24.99 = 1.2495 -> 1.25, odd paisa to SGST
    expect(r[1].figures).toEqual({ taxableAmount: "24.99", cgstAmount: "0.62", sgstAmount: "0.63", igstAmount: "0.00", lineTotal: "26.24" });
    // the line is now fully credited: the remainder of the taxable and of each tax
    expect(r[2].figures).toEqual({ taxableAmount: "75.00", cgstAmount: "1.88", sgstAmount: "1.87", igstAmount: "0.00", lineTotal: "78.75" });
    expect(total(r, "taxableAmount")).toBe(9999);
    expect(total(r, "cgstAmount")).toBe(250);
    expect(total(r, "sgstAmount")).toBe(250);
  });

  it("returns 2, 2 and 3 of a line billed 7 at taxable 100.00 (does not divide): 28.57 + 28.57 + 42.86 = 100.00, tax 12.00 exactly", () => {
    const receiptLine = { quantity: 7, freeQuantity: 0, taxableAmount: "100.00", gstRate: "12", cgstAmount: "6.00", sgstAmount: "6.00", igstAmount: "0.00" };
    const r = returnInTurn(receiptLine, [2, 2, 3]);
    expect(r.map((x) => x.units)).toEqual([2, 2, 3]);
    // taxable(2) = floor(20000 / 7) = 2857; 12% of 28.57 = 3.4284 -> 3.43 -> 1.71 + 1.72
    expect(r[0].figures).toEqual({ taxableAmount: "28.57", cgstAmount: "1.71", sgstAmount: "1.72", igstAmount: "0.00", lineTotal: "32.00" });
    // running totals at 4 units: taxable floor(40000 / 7) = 5714, tax 12% = 685.68 -> 686 -> CGST 343, SGST 343;
    // this return = running - credited: taxable 2857, CGST 343 - 171 = 172, SGST 343 - 172 = 171
    expect(r[1].figures).toEqual({ taxableAmount: "28.57", cgstAmount: "1.72", sgstAmount: "1.71", igstAmount: "0.00", lineTotal: "32.00" });
    // closing: 10000 - 5714 = 4286; CGST 600 - 343 = 257, SGST 600 - 343 = 257
    expect(r[2].figures).toEqual({ taxableAmount: "42.86", cgstAmount: "2.57", sgstAmount: "2.57", igstAmount: "0.00", lineTotal: "48.00" });
    expect(total(r, "taxableAmount")).toBe(10000);
    expect(total(r, "cgstAmount")).toBe(600);
    expect(total(r, "sgstAmount")).toBe(600);
    expect(total(r, "lineTotal")).toBe(11200);
  });

  it("returns a line billed 10 at 13.00 (5%) one unit at a time without ever passing the line's tax: 13.00, CGST 0.32, SGST 0.33", () => {
    const receiptLine = { quantity: 10, freeQuantity: 0, taxableAmount: "13.00", gstRate: "5", cgstAmount: "0.32", sgstAmount: "0.33", igstAmount: "0.00" };
    const r = returnInTurn(receiptLine, Array(10).fill(1));
    expect(r.map((x) => x.units)).toEqual(Array(10).fill(1));
    expect(r.every((x) => x.figures.taxableAmount === "1.30")).toBe(true);
    // running tax at c units = 6.5c rounded half up: 7, 13, 20, 26, 33, 39, 46, 52, 59, then the line's own 65
    expect(r.map((x) => x.figures.cgstAmount)).toEqual(["0.03", "0.03", "0.04", "0.03", "0.03", "0.03", "0.04", "0.03", "0.03", "0.03"]);
    expect(r.map((x) => x.figures.sgstAmount)).toEqual(["0.04", "0.03", "0.03", "0.03", "0.04", "0.03", "0.03", "0.03", "0.04", "0.03"]);
    expect(total(r, "taxableAmount")).toBe(1300);
    expect(total(r, "cgstAmount")).toBe(32);
    expect(total(r, "sgstAmount")).toBe(33);
    expect(total(r, "lineTotal")).toBe(1365);
  });

  it("returns an IGST line billed 8 with 2 free one unit at a time: the free units credit nothing, the rest add up to the line", () => {
    // 18% of 77.77 = 13.9986 -> 14.00, all IGST
    const receiptLine = { quantity: 8, freeQuantity: 2, taxableAmount: "77.77", gstRate: "18", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "14.00" };
    const r = returnInTurn(receiptLine, Array(10).fill(1));
    expect(r.map((x) => x.units)).toEqual([0, 0, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(r[0].figures.lineTotal).toBe("0.00");
    expect(r[1].figures.lineTotal).toBe("0.00");
    expect(r.every((x) => x.figures.cgstAmount === "0.00" && x.figures.sgstAmount === "0.00")).toBe(true);
    expect(total(r, "taxableAmount")).toBe(7777);
    expect(total(r, "igstAmount")).toBe(1400);
    expect(total(r, "lineTotal")).toBe(9177);
  });

  it("credits no tax on a legacy line (rate 12% but zero tax amounts): partial 4 of 10 and closing 6 give 0.00 tax and add up to the taxable", () => {
    const receiptLine = { quantity: 10, freeQuantity: 0, taxableAmount: "100.00", gstRate: "12", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "0.00" };
    const r = returnInTurn(receiptLine, [4, 6]);
    expect(r[0].figures).toEqual({ taxableAmount: "40.00", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "0.00", lineTotal: "40.00" });
    expect(r[1].figures).toEqual({ taxableAmount: "60.00", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "0.00", lineTotal: "60.00" });
    expect(total(r, "taxableAmount")).toBe(10000);
    expect(total(r, "lineTotal")).toBe(10000);
  });

  it("gives the odd paisa to SGST", () => {
    const receiptLine = { quantity: 10, freeQuantity: 0, taxableAmount: "10.10", gstRate: "5", cgstAmount: "0.25", sgstAmount: "0.26", igstAmount: "0.00" };
    // taxable(1) = 1.01; 5% = 0.0505 -> 0.05 -> CGST 0.02, SGST 0.03
    expect(returnLineFigures({ receiptLine, creditUnits: 1 })).toEqual({ taxableAmount: "1.01", cgstAmount: "0.02", sgstAmount: "0.03", igstAmount: "0.00", lineTotal: "1.06" });
  });

  it("keeps an IGST line in IGST, on a partial and on the closing return", () => {
    const receiptLine = { quantity: 10, freeQuantity: 0, taxableAmount: "112.50", gstRate: "12", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "13.50" };
    expect(returnSupply(receiptLine)).toBe("INTER");
    const r = returnInTurn(receiptLine, [3, 7]);
    expect(r[0].figures).toEqual({ taxableAmount: "33.75", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "4.05", lineTotal: "37.80" });
    expect(r[1].figures).toEqual({ taxableAmount: "78.75", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "9.45", lineTotal: "88.20" });
    expect(total(r, "igstAmount")).toBe(1350);
  });

  it("reads a line with no IGST as CGST + SGST", () => {
    expect(returnSupply({ cgstAmount: "6.00", sgstAmount: "6.00", igstAmount: "0.00" })).toBe("INTRA");
    expect(returnSupply({ cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "0.00" })).toBe("INTRA");
  });

  it("is all zero for a return of free units only (still a valid return line)", () => {
    const receiptLine = { quantity: 8, freeQuantity: 2, taxableAmount: "99.99", gstRate: "5", cgstAmount: "2.50", sgstAmount: "2.50", igstAmount: "0.00" };
    expect(returnLineFigures({ receiptLine, creditUnits: 0 })).toEqual({ taxableAmount: "0.00", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "0.00", lineTotal: "0.00" });
  });

  it("refuses to credit more units than the line billed", () => {
    const receiptLine = { quantity: 8, freeQuantity: 0, taxableAmount: "80.00", gstRate: "0", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "0.00" };
    expect(() => returnLineFigures({ receiptLine, creditedBefore: { creditQuantity: 7, taxable: "70.00", cgst: "0", sgst: "0", igst: "0" }, creditUnits: 2 })).toThrow();
  });
});

describe("returnTotals", () => {
  it("makes the header the exact sum of the lines (100.00 + 6.00 + 6.00 = 112.00, no round-off)", () => {
    const receiptLine = { quantity: 7, freeQuantity: 0, taxableAmount: "100.00", gstRate: "12", cgstAmount: "6.00", sgstAmount: "6.00", igstAmount: "0.00" };
    const lines = returnInTurn(receiptLine, [2, 2, 3]).map((x) => x.figures);
    expect(returnTotals(lines)).toEqual({ discountTotal: "0.00", taxableTotal: "100.00", cgstTotal: "6.00", sgstTotal: "6.00", igstTotal: "0.00", roundOff: "0.00", totalAmount: "112.00" });
  });

  it("rounds the total to the rupee with a signed round-off (26.24 -> 26.00, -0.24)", () => {
    const t = returnTotals([{ taxableAmount: "24.99", cgstAmount: "0.62", sgstAmount: "0.63", igstAmount: "0.00", lineTotal: "26.24" }]);
    expect(t).toMatchObject({ taxableTotal: "24.99", totalAmount: "26.00", roundOff: "-0.24" });
    expect(toPaise(t.taxableTotal) + toPaise(t.cgstTotal) + toPaise(t.sgstTotal) + toPaise(t.igstTotal) - 24).toBe(toPaise(t.totalAmount));
  });

  it("totals a return of free units only as 0.00", () => {
    const t = returnTotals([{ taxableAmount: "0.00", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "0.00", lineTotal: "0.00" }]);
    expect(t).toMatchObject({ taxableTotal: "0.00", totalAmount: "0.00", roundOff: "0.00" });
  });
});
