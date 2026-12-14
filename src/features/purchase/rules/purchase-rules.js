import { fromPaise, toPaise } from "../../inventory/rules/stock-rules.js";

// Pure purchase rules, shared by the server and the screens. Money is whole paise inside and "123.45" text outside; percents are worked in
// hundredths of a percent ("12" -> 1200, "2.5" -> 250), so nothing here uses floating point. Discount and tax round half up.

// Same state -> INTRA (CGST + SGST), different -> INTER (IGST), either state missing -> null (the caller refuses; never guessed).
export function supplyType(supplierStateCode, clinicStateCode) {
  const a = String(supplierStateCode ?? "").trim();
  const b = String(clinicStateCode ?? "").trim();
  if (!a || !b) return null;
  return a === b ? "INTRA" : "INTER";
}

// A percent text as hundredths of a percent (toPaise reads "x.yz" as x*100+yz).
const percentHundredths = (percent) => toPaise(percent);
// value x percent / 100, rounded half up (paise in, paise out)
const percentOf = (paise, percent) => Math.floor((paise * percentHundredths(percent) + 5000) / 10000);

// A signed paise amount as text ("-0.11"); fromPaise alone does not handle negatives.
const signed = (paise) => (paise < 0 ? `-${fromPaise(-paise)}` : fromPaise(paise));

// One line: gross = quantity x unit cost; discount = gross x discount %; taxable = gross - discount; tax = taxable x GST %.
// INTRA splits tax in two (the odd paisa goes to SGST); INTER is all IGST. lineTotal = taxable + tax. All outputs are "123.45" text.
export function lineFigures({ quantity, unitCost, discountPercent, gstRate, supply }) {
  const grossP = Number(quantity) * toPaise(unitCost);
  const discountP = percentOf(grossP, discountPercent ?? "0");
  const taxableP = grossP - discountP;
  const taxP = percentOf(taxableP, gstRate ?? "0");
  let cgstP = 0;
  let sgstP = 0;
  let igstP = 0;
  if (supply === "INTER") {
    igstP = taxP;
  } else {
    cgstP = Math.floor(taxP / 2);
    sgstP = taxP - cgstP;
  }
  return {
    gross: fromPaise(grossP),
    discount: fromPaise(discountP),
    taxable: fromPaise(taxableP),
    cgst: fromPaise(cgstP),
    sgst: fromPaise(sgstP),
    igst: fromPaise(igstP),
    lineTotal: fromPaise(taxableP + taxP),
  };
}

// The document from its lines' figures (the output of lineFigures; gross and discount may be left out). Header totals are exact sums of the
// lines, so total = taxable + cgst + sgst + igst + roundOff always holds. The total is rounded to the nearest rupee (50 paise rounds up);
// roundOff = total - (taxable + tax) and may be negative.
export function documentTotals(lines) {
  const sum = (key) => lines.reduce((t, l) => t + toPaise(l[key] ?? "0"), 0);
  const subtotalP = sum("gross");
  const discountP = sum("discount");
  const taxableP = sum("taxable");
  const cgstP = sum("cgst");
  const sgstP = sum("sgst");
  const igstP = sum("igst");
  const exactP = taxableP + cgstP + sgstP + igstP;
  const totalP = Math.floor((exactP + 50) / 100) * 100;
  return {
    subtotal: fromPaise(subtotalP),
    discountTotal: fromPaise(discountP),
    taxableTotal: fromPaise(taxableP),
    cgstTotal: fromPaise(cgstP),
    sgstTotal: fromPaise(sgstP),
    igstTotal: fromPaise(igstP),
    roundOff: signed(totalP - exactP),
    totalAmount: fromPaise(totalP),
  };
}

// The PO's status after a receipt: every line fully received -> CLOSED, otherwise PARTLY_RECEIVED.
export function poStatusAfterReceipt(lines) {
  const complete = lines.length > 0 && lines.every((l) => Number(l.receivedQuantity) >= Number(l.orderedQuantity));
  return complete ? "CLOSED" : "PARTLY_RECEIVED";
}

// What may be done to a PO in each status. Close is for a PO that was partly received (short supply); an issued PO with nothing received is
// cancelled instead; a PO that has a receipt cannot be cancelled.
const ALLOWED = {
  issue: ["DRAFT"],
  edit: ["DRAFT"],
  cancel: ["DRAFT", "ISSUED"],
  close: ["PARTLY_RECEIVED"],
  receive: ["ISSUED", "PARTLY_RECEIVED"],
};
export const canTransition = (from, action) => (ALLOWED[action] ?? []).includes(from);

// How many more units to order: reorder level minus what is on hand and already ordered (open PO quantity still to receive). 0 when covered.
export function reorderShortfall({ reorderLevel, onHand, openOrdered }) {
  return Math.max(0, Number(reorderLevel) - (Number(onHand) + Number(openOrdered)));
}

// The quantity to suggest: the item's reorder quantity, or the shortfall when that is 0.
export function suggestedQuantity({ shortfall, reorderQuantity }) {
  return Number(reorderQuantity) > 0 ? Number(reorderQuantity) : Number(shortfall);
}
