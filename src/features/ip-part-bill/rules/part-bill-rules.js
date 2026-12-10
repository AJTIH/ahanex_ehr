// Pure rules of the part bill: which "up to" date applies, and the figures of the bill from the charge rows and the ledger up to that date.
// No database, no framework. Money is in paise inside and text outside.
import { computeAccount, fromPaise, toPaise } from "../../ip-bill/rules/bill-account-rules.js";

const isDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

// The clinic date the part bill counts through: the requested one when it is a real date between the admission day and today, otherwise today.
export function resolveUpTo({ requested, today, admittedOn }) {
  if (!isDate(requested)) return today;
  if (requested > today) return today;
  if (isDate(admittedOn) && requested < admittedOn) return today;
  return requested;
}

// sources: [{ source, category, gross, discount, net, lines: [{ date, description, amount }] }]   (money as text; a source is one category of one part of the stay)
// entries: the ledger up to the date [{ id, entryType, amount, status }]
// Categories with the same name from different sources (a room head and a service category, say) become one row, whatever the capitals.
export function buildPartBill({ sources, entries }) {
  const merged = new Map();
  for (const s of sources) {
    const key = s.category.trim().toLowerCase();
    const row = merged.get(key) ?? { category: s.category.trim(), gross: 0, discount: 0, net: 0, lines: [] };
    row.gross += toPaise(s.gross);
    row.discount += toPaise(s.discount);
    row.net += toPaise(s.net);
    row.lines.push(...(s.lines ?? []));
    merged.set(key, row);
  }
  const categories = [...merged.values()]
    .sort((a, b) => a.category.localeCompare(b.category))
    .map((r) => ({ category: r.category, gross: fromPaise(r.gross), discount: fromPaise(r.discount), net: fromPaise(r.net), lines: r.lines.sort((a, b) => a.date.localeCompare(b.date) || a.description.localeCompare(b.description)) }));
  const sum = (key) => fromPaise(categories.reduce((t, c) => t + toPaise(c[key]), 0));
  const account = computeAccount(categories, entries);
  return {
    categories,
    totals: { gross: sum("gross"), discount: sum("discount"), net: sum("net") },
    account: {
      netCharges: account.charges,
      accountDiscount: account.accountDiscount,
      netPayable: account.netPayable,
      advance: account.advance,
      payments: account.payments,
      depositAdjusted: account.depositAdjusted,
      advanceRefunded: account.advanceRefunded,
      received: account.received,
      balance: account.balance,
      payable: account.maxPayment, // still to be paid
      credit: account.refundable, // paid more than the charges so far
    },
  };
}
