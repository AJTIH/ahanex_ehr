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

// Items with their totals, from the item rows and the batch rows (quantity above 0).
//   items:   [{ id, reorderLevel, ... }]   batches: [{ itemId, qtyOnHand, unitCost, expiryDate }]
// Adds totalQty, stockValue (text, 2 decimals), batchCount, nearestExpiry and isLow (total at or below a reorder level above 0).
export function summarizeItems(items, batches) {
  const byItem = new Map();
  for (const b of batches) {
    const t = byItem.get(b.itemId) ?? { totalQty: 0, valuePaise: 0, batchCount: 0, nearestExpiry: null };
    t.totalQty += b.qtyOnHand;
    t.valuePaise += b.qtyOnHand * toPaise(b.unitCost);
    t.batchCount += 1;
    if (b.expiryDate && (!t.nearestExpiry || b.expiryDate < t.nearestExpiry)) t.nearestExpiry = b.expiryDate;
    byItem.set(b.itemId, t);
  }
  return items.map((item) => {
    const t = byItem.get(item.id) ?? { totalQty: 0, valuePaise: 0, batchCount: 0, nearestExpiry: null };
    return {
      ...item,
      totalQty: t.totalQty,
      stockValue: fromPaise(t.valuePaise),
      batchCount: t.batchCount,
      nearestExpiry: t.nearestExpiry,
      isLow: item.reorderLevel > 0 && t.totalQty <= item.reorderLevel,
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
