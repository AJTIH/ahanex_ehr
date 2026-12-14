// Pure stock-transfer rules, shared by the server and the transfer screen.

// Why a batch cannot be moved, or null when it can. Checked in this order: the two stores, the batch's expiry (an expired batch is written
// off, not moved - plan Decision 3, as stockService.move does for an issue), the quantity, and what the source store holds.
export function canTransfer({ onHand, quantity, expired, sameStore }) {
  if (sameStore) return "Choose a different store to send to.";
  if (expired) return "This batch has expired and cannot be transferred. Write it off instead.";
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1) return "Enter a quantity of at least 1.";
  const available = Math.max(0, Math.trunc(Number(onHand) || 0));
  if (qty > available) return `Only ${available} of this batch is in the source store.`;
  return null;
}
