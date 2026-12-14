import { fromPaise, toPaise } from "../../inventory/rules/stock-rules.js";

// Pure pharmacy sale-return rules, shared by the server and the return screen. Money is whole paise inside and "123.45" text outside;
// nothing here uses floating point for money. Same approach as the purchase return (Slice 3 Ruling 1): the credit is worked out CUMULATIVELY
// per sale line, so any number of partial returns adds up exactly to the line - a line returned in full credits exactly its taxable amount,
// its CGST and its SGST.

const ZERO_BEFORE = { quantity: 0, taxable: "0.00", cgst: "0.00", sgst: "0.00" };
const whole = (v) => Math.max(0, Math.trunc(Number(v) || 0));
const signed = (paise) => (paise < 0 ? `-${fromPaise(-paise)}` : fromPaise(paise));

// Can this sale be returned by the line maths at all? The credit of a line is its taxable + CGST + SGST, so the lines must add up to the sale's
// total_amount. For every sale made since 0145 they do EXACTLY (computeSaleTax shares the bill discount over the lines and the sale's CGST / SGST
// are the sums of the lines', and the CHECK total = gross - discounts + cgst + sgst holds). A sale made BEFORE 0145 has taxable = net_amount (the
// 0145 backfill, before the whole-sale discount) and no tax: it adds up only when it had no whole-sale discount. So the narrowest correct test is
// exact equality in paise, and it fails only for pre-GST sales with a whole-sale discount (crediting those lines would over-credit the sale).
export function saleIsReturnable({ totalAmount, linesTotal }) {
  return toPaise(linesTotal ?? totalAmount) === toPaise(totalAmount);
}

// The most units of a sale line that can come back now: sold less what earlier returns took back. Never negative.
export function returnableQuantity({ sold, returned }) {
  return Math.max(0, whole(sold) - whole(returned));
}

// floor(amount x c / sold) in paise. BigInt for the product so it can never pass 2^53.
const share = (amountP, c, sold) => Number((BigInt(amountP) * BigInt(c)) / BigInt(sold));

// A negative credit can only come from inconsistent data (earlier returns that do not match these rules): refused loudly, never posted.
const mustNotBeNegative = (paise) => {
  if (paise < 0) throw new Error("The earlier returns of this sale line do not match the line: they credit more than the line allows.");
  return paise;
};

// One return line's credit.
//   saleLine        { quantity (units sold), taxableAmount, cgstAmount, sgstAmount }  (the line's own stored figures; the bill discount is
//                   already inside taxableAmount; a line sold before GST has 0 tax and carries none)
//   returnedBefore  sums over the earlier return lines of this sale line: { quantity, taxable, cgst, sgst } ("123.45" text; zeros if none)
//   quantity        units returned now
// With c = returnedBefore.quantity + quantity (the running return after this one), each part (taxable, CGST, SGST) is credited on its own:
//   - partial (c < sold): floor(partOfLine x c / sold) - creditedBefore;
//   - closing (c = sold): the line's own part - creditedBefore, so a full return equals the line to the paisa.
// Each running figure only grows with c and never exceeds the line's part, so every partial is 0 or more. The odd paisa of a line's tax is
// already in its stored SGST (CGST = floor(tax / 2) at sale time); scaling each part separately keeps that split.
export function returnLineFigures({ saleLine, returnedBefore = ZERO_BEFORE, quantity }) {
  const sold = whole(saleLine.quantity);
  const now = whole(quantity);
  if (now === 0 || sold === 0) return { taxableAmount: "0.00", cgstAmount: "0.00", sgstAmount: "0.00", lineTotal: "0.00" };

  const before = { ...ZERO_BEFORE, ...returnedBefore };
  const c = whole(before.quantity) + now;
  if (c > sold) throw new Error("A return cannot take back more units than the sale line sold.");

  const line = { taxable: toPaise(saleLine.taxableAmount ?? "0"), cgst: toPaise(saleLine.cgstAmount ?? "0"), sgst: toPaise(saleLine.sgstAmount ?? "0") };
  const upTo = c === sold ? line : { taxable: share(line.taxable, c, sold), cgst: share(line.cgst, c, sold), sgst: share(line.sgst, c, sold) };

  const taxableP = mustNotBeNegative(upTo.taxable - toPaise(before.taxable));
  const cgstP = mustNotBeNegative(upTo.cgst - toPaise(before.cgst));
  const sgstP = mustNotBeNegative(upTo.sgst - toPaise(before.sgst));
  return { taxableAmount: fromPaise(taxableP), cgstAmount: fromPaise(cgstP), sgstAmount: fromPaise(sgstP), lineTotal: fromPaise(taxableP + cgstP + sgstP) };
}

// The credit note's header from its lines (each the output of returnLineFigures): exact sums, total rounded to the rupee with a signed
// round-off within 0.50 (as the purchase return).
export function returnTotals(lines) {
  const sum = (key) => lines.reduce((t, l) => t + toPaise(l[key] ?? "0"), 0);
  const taxableP = sum("taxableAmount");
  const cgstP = sum("cgstAmount");
  const sgstP = sum("sgstAmount");
  const exactP = taxableP + cgstP + sgstP;
  const totalP = Math.floor((exactP + 50) / 100) * 100;
  return { taxableTotal: fromPaise(taxableP), cgstTotal: fromPaise(cgstP), sgstTotal: fromPaise(sgstP), roundOff: signed(totalP - exactP), totalAmount: fromPaise(totalP) };
}

// What the sale still owes the patient, as decimal text: max(0, min(paid - (total - returnsCredited) - refunded, paid - refunded)).
// The second term caps the refund at what was actually received and not yet given back (credit can exceed the total through rounding).
// `returnsCredited` must be the sum of the EXACT line totals (taxable + CGST + SGST) of the returns, not the rupee-rounded document totals.
// Refund-now = min(credit note face value, refundDue) is the caller's job.
export function refundDue({ paid, total, returnsCredited, refunded }) {
  const paidP = toPaise(paid ?? "0");
  const refundedP = toPaise(refunded ?? "0");
  const owedP = paidP - (toPaise(total ?? "0") - toPaise(returnsCredited ?? "0")) - refundedP;
  return fromPaise(Math.max(0, Math.min(owedP, paidP - refundedP)));
}
