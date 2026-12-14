import { fromPaise, toPaise } from "../../inventory/rules/stock-rules.js";
import { documentTotals, lineFigures } from "./purchase-rules.js";

// Pure purchase-return rules, shared by the server and the return screen (so the screen shows what the server will post). Money is whole
// paise inside and "123.45" text outside; nothing here uses floating point for money.
//
// Credit maths (plan Decision 2, ledger Ruling 1): free units come back first at no credit, and the credit is worked out CUMULATIVELY per
// receipt line, so any number of partial returns adds up exactly to the line - a line returned in full credits exactly its taxable amount
// and its CGST / SGST / IGST.

const ZERO = { taxableAmount: "0.00", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "0.00", lineTotal: "0.00" };
const NONE_BEFORE = { creditQuantity: 0, taxable: "0.00", cgst: "0.00", sgst: "0.00", igst: "0.00" };

const whole = (v) => Math.max(0, Math.trunc(Number(v) || 0));

// The most units of a receipt line that can be sent back now: what came in (received = billed + free, all of it went into stock) less what
// earlier returns sent back, and never more than the store holds of the batch today. Never negative. freeQuantity is accepted so callers
// can pass the receipt line as it is; it does not change the limit, because free units are returnable too (they just earn no credit).
export function returnableQuantity({ received, returned, onHand }) {
  return Math.max(0, Math.min(whole(received) - whole(returned), whole(onHand)));
}

// How many of the units in this return earn credit. Free units come back first: of R units already returned and q now, the credit units so
// far are max(0, R + q - F) and before were max(0, R - F); this return earns the difference. The running credit never passes the billed
// quantity, and the result is never negative.
export function creditUnits({ billedQuantity, freeQuantity, returnedBefore, quantity }) {
  const billed = whole(billedQuantity);
  const free = whole(freeQuantity);
  const before = whole(returnedBefore);
  const now = whole(quantity);
  const creditAfter = Math.min(billed, Math.max(0, before + now - free));
  const creditBefore = Math.min(billed, Math.max(0, before - free));
  return Math.max(0, creditAfter - creditBefore);
}

// The CGST/SGST-or-IGST split of a return copies its receipt line (a line that carried IGST stays IGST). State codes are not looked at here.
export const returnSupply = (receiptLine) => (toPaise(receiptLine?.igstAmount ?? "0") > 0 ? "INTER" : "INTRA");

// The taxable value of the first c credit units of a line: floor(lineTaxable x c / billed) in paise, so taxable(billed) = lineTaxable exactly.
// BigInt for the product: lineTaxable (up to 12 digits in paise) x c can pass 2^53, where Number would lose paise.
function taxableOfUnits(lineTaxableP, c, billed) {
  return Number((BigInt(lineTaxableP) * BigInt(c)) / BigInt(billed));
}

// A negative credit can only come from inconsistent data (earlier return lines that do not match these rules, or a receipt line whose tax
// is not its taxable at its rate). Refused loudly rather than posted.
const mustNotBeNegative = (paise) => {
  if (paise < 0) throw new Error("The earlier returns of this receipt line do not match the line: they credit more than the line allows.");
  return paise;
};

// What the first c credit units of a line are worth in all, in paise: taxable(c) and the tax on that cumulative taxable at the line's own
// rate and split (lineFigures on one "unit" worth the whole taxable: odd paisa to SGST). Rounding happens once on the running total, never
// per return, so each field only grows with c (taxable floors, tax rounds half up, CGST = floor(tax / 2), SGST = the rest) and every partial
// return - the difference of two running totals - is 0 or more.
function cumulative(receiptLine, c, billed) {
  const taxableP = taxableOfUnits(toPaise(receiptLine.taxableAmount), c, billed);
  // A legacy line (migration 0150 backfilled zero tax but kept gst_rate) carries no tax: its rate counts as 0, so no tax is credited at any
  // point and the closing return (which uses the line's own zero tax) cannot go negative.
  const carriesTax = toPaise(receiptLine.cgstAmount ?? "0") + toPaise(receiptLine.sgstAmount ?? "0") + toPaise(receiptLine.igstAmount ?? "0") > 0;
  const f = lineFigures({ quantity: 1, unitCost: fromPaise(taxableP), discountPercent: "0", gstRate: carriesTax ? (receiptLine.gstRate ?? "0") : "0", supply: returnSupply(receiptLine) });
  return { taxable: taxableP, cgst: toPaise(f.cgst), sgst: toPaise(f.sgst), igst: toPaise(f.igst) };
}

// One return line's credit.
//   receiptLine    the goods receipt line: { quantity (billed units), taxableAmount, gstRate, cgstAmount, sgstAmount, igstAmount }
//   creditedBefore sums over the earlier return lines of the same receipt line: { creditQuantity, taxable, cgst, sgst, igst }
//                  (taxable/tax as "123.45" text; zero when this is the first return of the line)
//   creditUnits    this return's credit units (from creditUnits above)
// The split always copies the receipt line (returnSupply); there is no supply override, so a partial and the closing return of a line can
// never disagree. (A `supply` key passed by a caller is ignored.)
// With c = creditedBefore.creditQuantity + creditUnits (the running credit after this return):
//   - partial (c < billed): each field = cumulative(c) - creditedBefore, field by field (taxable, CGST, SGST, IGST);
//   - closing (c = billed): each field = the line's own taxable / CGST / SGST / IGST - creditedBefore, so the line is credited to the paisa.
// A return with no credit units (only free units back) is all zero and still a valid return line.
export function returnLineFigures({ receiptLine, creditedBefore = NONE_BEFORE, creditUnits: units }) {
  const billed = whole(receiptLine.quantity);
  const now = whole(units);
  if (now === 0 || billed === 0) return { ...ZERO };

  const before = { ...NONE_BEFORE, ...creditedBefore };
  const creditAfter = whole(before.creditQuantity) + now;
  if (creditAfter > billed) throw new Error("A return cannot credit more units than the receipt line billed.");

  const upTo =
    creditAfter === billed
      ? { taxable: toPaise(receiptLine.taxableAmount), cgst: toPaise(receiptLine.cgstAmount ?? "0"), sgst: toPaise(receiptLine.sgstAmount ?? "0"), igst: toPaise(receiptLine.igstAmount ?? "0") }
      : cumulative(receiptLine, creditAfter, billed);

  const taxableP = mustNotBeNegative(upTo.taxable - toPaise(before.taxable));
  const cgstP = mustNotBeNegative(upTo.cgst - toPaise(before.cgst));
  const sgstP = mustNotBeNegative(upTo.sgst - toPaise(before.sgst));
  const igstP = mustNotBeNegative(upTo.igst - toPaise(before.igst));
  return {
    taxableAmount: fromPaise(taxableP),
    cgstAmount: fromPaise(cgstP),
    sgstAmount: fromPaise(sgstP),
    igstAmount: fromPaise(igstP),
    lineTotal: fromPaise(taxableP + cgstP + sgstP + igstP),
  };
}

// The debit note's header from its lines (each the output of returnLineFigures): exact sums, total rounded to the rupee with a signed
// round-off within 0.50, exactly as the goods receipt (documentTotals). No discount on a return: discountTotal is "0.00".
export function returnTotals(lines) {
  const t = documentTotals(lines.map((l) => ({ taxable: l.taxableAmount, cgst: l.cgstAmount, sgst: l.sgstAmount, igst: l.igstAmount })));
  return {
    discountTotal: t.discountTotal,
    taxableTotal: t.taxableTotal,
    cgstTotal: t.cgstTotal,
    sgstTotal: t.sgstTotal,
    igstTotal: t.igstTotal,
    roundOff: t.roundOff,
    totalAmount: t.totalAmount,
  };
}
