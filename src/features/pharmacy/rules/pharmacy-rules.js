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
