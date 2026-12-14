import { fromPaise, toPaise } from "../../billing/rules/bill-rules.js";

// Pure pharmacy rules, shared by the sale screen (to fill batches while the sale is being built) and the server (which checks everything again).

// A prescription can be dispensed for this many days after the consultation was completed.
export const PRESCRIPTION_WINDOW_DAYS = 30;

// First-expiry-first: which batches to take `quantity` from. `batches`: [{ id, expiryDate, qtyOnHand }] with stock and not expired (the caller
// leaves expired ones out). The earliest expiry goes first; a batch with no expiry date goes last; the lower id breaks a tie.
// Returns { allocations: [{ batchId, quantity }], shortage } where shortage is how much could not be found (0 when it is all there).
export function allocateFefo(batches, quantity) {
  const order = [...batches].filter((b) => b.qtyOnHand > 0).sort((a, b) => (a.expiryDate ?? "9999-12-31").localeCompare(b.expiryDate ?? "9999-12-31") || a.id - b.id);
  const allocations = [];
  let left = quantity;
  for (const b of order) {
    if (left <= 0) break;
    const take = Math.min(left, b.qtyOnHand);
    allocations.push({ batchId: b.id, quantity: take });
    left -= take;
  }
  return { allocations, shortage: Math.max(left, 0) };
}

// What is still to be dispensed of a prescription line. `prescribed` null = the doctor gave no quantity: unknown, nothing to guard.
export const remainingToDispense = (prescribed, dispensed) => (prescribed == null ? null : Math.max(prescribed - dispensed, 0));

// GST on a sale (decided 2026-12-12): the batch MRP is exclusive of GST, so the tax is added on top of what remains after the line discount
// and the line's share of the bill discount, and it is split into CGST and SGST (half each).
//   worked: computeBill(...) of the sale      rates: the GST % of each line's batch, as text ("12.00"), in line order
// The bill discount is shared over the lines in proportion to their net amount (largest remainder, so the shares add up to it exactly).
// Returns { lines: [{ taxable, cgst, sgst }], cgstTotal, sgstTotal, taxTotal, payable } (money as text; payable = total + tax).
export function computeSaleTax(worked, rates) {
  const nets = worked.lines.map((l) => toPaise(l.net));
  const netSum = nets.reduce((t, n) => t + n, 0);
  const discount = toPaise(worked.billDiscount);
  const exact = nets.map((n) => (netSum > 0 ? (discount * n) / netSum : 0));
  const shares = exact.map(Math.floor);
  let left = discount - shares.reduce((t, n) => t + n, 0);
  [...exact.keys()]
    .sort((a, b) => exact[b] - shares[b] - (exact[a] - shares[a]) || a - b)
    .forEach((i) => {
      if (left > 0) {
        shares[i] += 1;
        left -= 1;
      }
    });
  let cgstTotal = 0;
  let sgstTotal = 0;
  const lines = nets.map((n, i) => {
    const taxable = n - shares[i];
    const gst = Math.round((taxable * toPaise(rates[i] ?? "0")) / 10000); // toPaise("12.00") = 1200 hundredths of a percent
    const cgst = Math.floor(gst / 2);
    const sgst = gst - cgst;
    cgstTotal += cgst;
    sgstTotal += sgst;
    return { taxable: fromPaise(taxable), cgst: fromPaise(cgst), sgst: fromPaise(sgst) };
  });
  return { lines, cgstTotal: fromPaise(cgstTotal), sgstTotal: fromPaise(sgstTotal), taxTotal: fromPaise(cgstTotal + sgstTotal), payable: fromPaise(toPaise(worked.total) + cgstTotal + sgstTotal) };
}
