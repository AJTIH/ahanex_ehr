// Pure rules of an IP account: what is owed, what has been received and what can still be refunded. Money is in paise (whole numbers); no float.
// categories: [{ category, gross, discount, net }] (the charges, from their own parts)   entries: the ledger [{ entryType, amount, status }]

export const toPaise = (value) => Math.round(Number(value) * 100);
export const fromPaise = (paise) => `${paise < 0 ? "-" : ""}${Math.floor(Math.abs(paise) / 100)}.${String(Math.abs(paise) % 100).padStart(2, "0")}`;

const sumOf = (entries, type) => entries.filter((e) => e.status === "ACTIVE" && e.entryType === type).reduce((t, e) => t + toPaise(e.amount), 0);

export function computeAccount(categories, entries) {
  const gross = categories.reduce((t, c) => t + toPaise(c.gross), 0);
  const lineDiscount = categories.reduce((t, c) => t + toPaise(c.discount), 0);
  const charges = categories.reduce((t, c) => t + toPaise(c.net), 0);
  const accountDiscount = sumOf(entries, "DISCOUNT");
  const netPayable = charges - accountDiscount;
  const advance = sumOf(entries, "ADVANCE");
  const payments = sumOf(entries, "PAYMENT");
  const deposits = sumOf(entries, "DEPOSIT");
  const depositAdjusted = sumOf(entries, "DEPOSIT_ADJUST");
  const advanceRefunded = sumOf(entries, "REFUND_ADVANCE");
  const depositRefunded = sumOf(entries, "REFUND_DEPOSIT");
  const received = advance + payments + depositAdjusted - advanceRefunded;
  const balance = netPayable - received; // positive = still owed; negative = a credit with the patient
  const depositHeld = deposits - depositRefunded - depositAdjusted;
  return {
    gross: fromPaise(gross),
    lineDiscount: fromPaise(lineDiscount),
    charges: fromPaise(charges),
    accountDiscount: fromPaise(accountDiscount),
    netPayable: fromPaise(netPayable),
    advance: fromPaise(advance),
    payments: fromPaise(payments),
    depositAdjusted: fromPaise(depositAdjusted),
    advanceRefunded: fromPaise(advanceRefunded),
    received: fromPaise(received),
    balance: fromPaise(balance),
    depositHeld: fromPaise(depositHeld),
    // What may still be taken or given: a payment up to the outstanding, a refund up to the credit, a deposit refund or adjustment up to what is held,
    // a discount up to what is still owed.
    maxPayment: fromPaise(Math.max(balance, 0)),
    refundable: fromPaise(Math.max(-balance, 0)),
    discountable: fromPaise(Math.max(Math.min(balance, netPayable), 0)),
    // Raw paise for the checks (the service compares in paise).
    paise: { balance, depositHeld, received, netPayable, charges },
  };
}

// Would the ledger still make sense without this entry? (a receipt cannot be cancelled when what was refunded or adjusted from it would then be more than
// what is left.)
export function cancelBreaksLedger(categories, entries, entryIds) {
  const ids = new Set([].concat(entryIds)); // one entry, or every entry of an advance
  const without = entries.map((e) => (ids.has(e.id) ? { ...e, status: "CANCELLED" } : e));
  const a = computeAccount(categories, without);
  return a.paise.depositHeld < 0 || a.paise.received < 0;
}
