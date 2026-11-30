// The starting inventory lists: item categories and a few example items (doc/plan: basic inventory, 2026-11-29). The items are examples to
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

export async function seedInventoryMasters(conn, campusId) {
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
