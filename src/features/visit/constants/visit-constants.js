// OP visit booking: the payment modes accepted at the front desk, and the numbering series the visit and its receipts draw from.
export const PAYMENT_MODES = {
  CASH: { value: "CASH", label: "Cash", needsReference: false },
  UPI: { value: "UPI", label: "UPI", needsReference: true, referenceLabel: "UPI transaction id" },
  CARD: { value: "CARD", label: "Card", needsReference: true, referenceLabel: "Card approval code" },
};

export const PAYMENT_MODE_VALUES = Object.keys(PAYMENT_MODES);

// document_sequences / numbering_prefixes names (see numbering-series constants).
export const VISIT_SERIES = { VISIT: "OP_VISIT", RECEIPT: "PAYMENT", REFUND: "REFUND" };

export const VISIT_TYPES = { NEW: "NEW", REVISIT: "REVISIT" };
