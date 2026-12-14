// The starting inventory lists: GST rates, item categories and a few example items (doc/plan: basic inventory, 2026-11-29). The items are examples to
// browse with: Clinic -> Masters -> Items changes them. No stock is seeded: stock only comes in through a purchase receipt, so the ledger is
// always complete. Loaded by database/seed.js; idempotent: a row whose code already exists for the campus is left as it is.

// [code, name]
export const ITEM_CATEGORIES = [
  ["TABLET", "Tablets"],
  ["INJECT", "Injections"],
  ["SYRUP", "Syrups"],
  ["CONSUM", "Consumables"],
];

// [code, name, categoryCode, unit, reorderLevel, trackExpiry]
export const ITEMS = [
  ["PARA500", "Paracetamol 500 mg", "TABLET", "TAB", 200, 1],
  ["AMOX500", "Amoxicillin 500 mg", "TABLET", "CAP", 100, 1],
  ["INJDIC", "Diclofenac injection 75 mg", "INJECT", "AMP", 30, 1],
  ["CPSYR", "Cough syrup 100 ml", "SYRUP", "BTL", 20, 1],
  ["GAUZE", "Gauze roll", "CONSUM", "NOS", 50, 0],
  ["GLOVE", "Examination gloves (pair)", "CONSUM", "NOS", 100, 0],
];

// The GST rates the campus starts with (the same five migration 0148 gives every campus that existed when it ran): active from 2017-07-01,
// no end. The accountant adds or retires slabs in Clinic -> Masters -> GST rates.
export const GST_RATES = ["0.00", "5.00", "12.00", "18.00", "28.00"];

export async function seedInventoryMasters(conn, campusId) {
  for (const rate of GST_RATES) {
    await conn.execute("INSERT IGNORE INTO gst_rates (campus_id, rate, effective_from) VALUES (?, ?, '2017-07-01')", [campusId, rate]);
  }
  for (const [code, name] of ITEM_CATEGORIES) {
    await conn.execute("INSERT IGNORE INTO item_categories (campus_id, code, name) VALUES (?, ?, ?)", [campusId, code, name]);
  }
  for (const [code, name, categoryCode, unit, reorderLevel, trackExpiry] of ITEMS) {
    await conn.execute(
      `INSERT IGNORE INTO items (campus_id, code, name, category_id, unit, reorder_level, track_expiry)
       SELECT ?, ?, ?, id, ?, ?, ? FROM item_categories WHERE campus_id = ? AND code = ?`,
      [campusId, code, name, unit, reorderLevel, trackExpiry, campusId, categoryCode],
    );
  }
}
