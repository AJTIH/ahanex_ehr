import { NEAR_EXPIRY_DAYS } from "../constants/inventory-constants.js";

// Pure stock rules, shared by the server and the screens. Dates are plain "YYYY-MM-DD" strings (a DATE has no time zone).

export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// "NONE" (no expiry date), "EXPIRED" (before today), "NEAR" (within the warning window, today included), "OK".
export function expiryState(expiryDate, today, nearDays = NEAR_EXPIRY_DAYS) {
  if (!expiryDate) return "NONE";
  if (expiryDate < today) return "EXPIRED";
  if (expiryDate <= addDays(today, nearDays)) return "NEAR";
  return "OK";
}

// Items with their totals, from the item rows and the stock rows (one per store and batch, quantity above 0). An item's rows are summed across
// every store; a batch held in two stores counts once in batchCount.
//   items:   [{ id, reorderLevel, ... }]   batches: [{ id (the batch), itemId, qtyOnHand, unitCost, expiryDate, departmentId }]
// Adds totalQty, stockValue (text, 2 decimals), batchCount, nearestExpiry and isLow (total at or below a reorder level above 0).
// `lowFrom` (optional) gives the rows isLow is measured on, when they differ from `batches`: the reorder level is campus-wide, so a view of one
// store passes that store's rows as `batches` and every store's rows as `lowFrom`. Left out, isLow uses `batches` (as before).
export function summarizeItems(items, batches, { lowFrom = null } = {}) {
  const lowQty = new Map();
  for (const b of lowFrom ?? []) lowQty.set(b.itemId, (lowQty.get(b.itemId) ?? 0) + b.qtyOnHand);
  const byItem = new Map();
  for (const b of batches) {
    const t = byItem.get(b.itemId) ?? { totalQty: 0, valuePaise: 0, batchIds: new Set(), nearestExpiry: null };
    t.totalQty += b.qtyOnHand;
    t.valuePaise += b.qtyOnHand * toPaise(b.unitCost);
    t.batchIds.add(b.id);
    if (b.expiryDate && (!t.nearestExpiry || b.expiryDate < t.nearestExpiry)) t.nearestExpiry = b.expiryDate;
    byItem.set(b.itemId, t);
  }
  return items.map((item) => {
    const t = byItem.get(item.id) ?? { totalQty: 0, valuePaise: 0, batchIds: new Set(), nearestExpiry: null };
    return {
      ...item,
      totalQty: t.totalQty,
      stockValue: fromPaise(t.valuePaise),
      batchCount: t.batchIds.size,
      nearestExpiry: t.nearestExpiry,
      isLow: item.reorderLevel > 0 && (lowFrom ? (lowQty.get(item.id) ?? 0) : t.totalQty) <= item.reorderLevel,
    };
  });
}

export const toPaise = (value) => {
  const [rupees, paise = "0"] = String(value ?? "0").split(".");
  return Number(rupees) * 100 + Number(paise.padEnd(2, "0").slice(0, 2));
};

export const fromPaise = (paise) => `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, "0")}`;

// quantity x unit cost, exact
export const lineAmount = (unitCost, quantity) => fromPaise(toPaise(unitCost) * Number(quantity));

export const sumAmounts = (amounts) => fromPaise(amounts.reduce((t, a) => t + toPaise(a), 0));

// A GSTIN: 15 characters - the two-digit state code (01 to 38), the holder's PAN (5 letters, 4 digits, 1 letter), the registration number
// within the PAN (1-9 or a letter), "Z", and a check character. Upper case only (the schemas upper-case the input first). The check
// character itself is not verified.
const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export function isValidGstin(value) {
  if (typeof value !== "string" || !GSTIN_PATTERN.test(value)) return false;
  const state = Number(value.slice(0, 2));
  return state >= 1 && state <= 38;
}
