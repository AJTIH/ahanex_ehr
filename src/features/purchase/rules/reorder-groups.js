// Pure helpers of the reorder screen: the chosen rows become the groups the server takes. The server makes one draft order per supplier and
// silently ignores a second group of the same supplier, so the screen sends exactly ONE group per supplier (rows merged here).

// rows: [{ itemId, quantity (text or number), supplierId (text; "" = none yet) }] of the ticked rows only.
// Returns { groups: [{ supplierId: number|null, lines: [{ itemId, quantity }] }], unassigned: [itemId] } ;
// the rows without a supplier form one group with supplierId null (the server refuses it and names the items; the screen blocks it first).
export function buildReorderGroups(rows) {
  const bySupplier = new Map();
  for (const r of rows) {
    const key = r.supplierId ? Number(r.supplierId) : null;
    if (!bySupplier.has(key)) bySupplier.set(key, []);
    const lines = bySupplier.get(key);
    const quantity = Number(r.quantity);
    const existing = lines.find((l) => l.itemId === r.itemId);
    if (existing) existing.quantity += quantity; // the same item twice is merged, never sent twice
    else lines.push({ itemId: r.itemId, quantity });
  }
  const groups = [...bySupplier.entries()].map(([supplierId, lines]) => ({ supplierId, lines }));
  const unassigned = (bySupplier.get(null) ?? []).map((l) => l.itemId);
  return { groups, unassigned };
}

// What is wrong with a ticked row before it is sent: a whole quantity of at least 1, a supplier, and what the server needs to price the line.
export function reorderRowIssue(row, suggestion) {
  const quantity = String(row.quantity ?? "").trim();
  if (!/^\d+$/.test(quantity) || Number(quantity) < 1 || Number(quantity) > 1000000) return "Enter a whole quantity, at least 1.";
  if (!row.supplierId) return "Choose a supplier.";
  if (!suggestion.lastCost) return "No rate yet: this item has not been bought before, so a draft cannot be priced. Make its order from Add purchase order.";
  if (!suggestion.defaultGstRate) return "Set the GST rate of this item in the item master first.";
  return null;
}
