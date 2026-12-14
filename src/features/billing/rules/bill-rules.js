// Bill money rules, shared by the billing screen (to show totals while the lines are being typed) and the server (which is the
// authority). Amounts are text with 2 decimals ("250.00"); the arithmetic is done in whole paise, never in floating point.

export const toPaise = (value) => {
  const [rupees, paise = "0"] = String(value ?? "0").split(".");
  return Number(rupees) * 100 + Number(paise.padEnd(2, "0").slice(0, 2));
};

export const fromPaise = (paise) => `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, "0")}`;

// quantity x rate
export const lineAmount = (rate, quantity) => fromPaise(toPaise(rate) * Number(quantity));

export const sumAmounts = (amounts) => fromPaise(amounts.reduce((total, a) => total + toPaise(a), 0));

// A line's rate may be changed at the desk, but only between the procedure's lowest and highest amount.
export const rateInRange = (rate, minAmount, maxAmount) => toPaise(rate) >= toPaise(minAmount) && toPaise(rate) <= toPaise(maxAmount);

export const DISCOUNT_TYPES = {
  PERCENT: { value: "PERCENT", label: "Percent (%)" },
  AMOUNT: { value: "AMOUNT", label: "Amount (₹)" },
};

// A discount is { type: "PERCENT" | "AMOUNT", value: "10" }, or null for none. Returns the discount in paise for a base of `basePaise`.
// A percentage is rounded to the nearest paisa (half up); it is worked out on the base, never on a rounded figure.
export function discountPaise(basePaise, discount) {
  if (!discount) return 0;
  if (discount.type === "PERCENT") return Math.round((basePaise * toPaise(discount.value)) / 10000); // toPaise("12.5") = 1250 hundredths of a percent
  return toPaise(discount.value);
}

// Works out a whole bill from its lines and the bill discount.
//   lines: [{ rate, quantity, discount }]        billDiscount: a discount or null
// Returns { lines: [{ amount, discount, net }], gross, lineDiscountTotal, billDiscount, total, problems: [string] } (all money as text).
// `problems` lists what is wrong (a discount bigger than what it is taken from); the server refuses the bill when it is not empty.
export function computeBill(lines, billDiscount = null) {
  const problems = [];
  const worked = lines.map((line, index) => {
    const amount = toPaise(lineAmount(line.rate, line.quantity));
    const discount = discountPaise(amount, line.discount);
    if (discount > amount) problems.push(`Line ${index + 1}: the discount is more than the amount.`);
    return { amount, discount: Math.min(discount, amount), net: amount - Math.min(discount, amount) };
  });
  const gross = worked.reduce((t, l) => t + l.amount, 0);
  const lineDiscountTotal = worked.reduce((t, l) => t + l.discount, 0);
  const afterLines = gross - lineDiscountTotal;
  const billDiscountPaise = discountPaise(afterLines, billDiscount);
  if (billDiscountPaise > afterLines) problems.push("The bill discount is more than the bill.");
  const applied = Math.min(billDiscountPaise, afterLines);
  return {
    lines: worked.map((l) => ({ amount: fromPaise(l.amount), discount: fromPaise(l.discount), net: fromPaise(l.net) })),
    gross: fromPaise(gross),
    lineDiscountTotal: fromPaise(lineDiscountTotal),
    billDiscount: fromPaise(applied),
    total: fromPaise(afterLines - applied),
    problems,
  };
}

// A sale whose returns credited all of it (a pharmacy sale only: other bills carry no returnsCredited). The row's status code stays as the
// service worked it (NO_CHARGE on a zero effective total); the list words it "Fully returned".
export const isFullyReturned = (bill) => Boolean(bill?.hasReturns) && bill.status !== "CANCELLED" && toPaise(bill.totalAmount) > 0 && toPaise(bill.returnsCredited ?? "0.00") >= toPaise(bill.totalAmount);

// paid - refunded, never below 0 (all text)
export const balanceOf = (total, paid) => fromPaise(Math.max(toPaise(total) - toPaise(paid), 0));

// "PAID" / "PART" / "UNPAID" for a bill that stands; "NO_CHARGE" when the total is zero; "CANCELLED" for a cancelled bill.
export function paymentStatus({ status, totalAmount, paidAmount }) {
  if (status === "CANCELLED") return "CANCELLED";
  if (toPaise(totalAmount) === 0) return "NO_CHARGE";
  const paid = toPaise(paidAmount);
  if (paid >= toPaise(totalAmount)) return "PAID";
  return paid > 0 ? "PART" : "UNPAID";
}
