import { PAYMENT_MODES } from "@/features/visit/constants/visit-constants";

export { PAYMENT_MODES };

// Every mode a ledger entry can carry: the three of the billing dialog and the cheque-type modes of an IP advance. Used to show an entry; the dialog and the
// OP visit keep PAYMENT_MODES.
export const LEDGER_MODES = {
  ...PAYMENT_MODES,
  CHQ: { value: "CHQ", label: "Cheque", needsReference: true, referenceLabel: "Cheque number" },
  DD: { value: "DD", label: "Demand draft", needsReference: true, referenceLabel: "Demand draft number" },
  TRF: { value: "TRF", label: "Bank transfer", needsReference: true, referenceLabel: "Transaction id" },
};

// The entries of the patient's ledger (functional design 10.C). "in" = money received, "out" = money given back, "adj" = no money moves.
export const ENTRY_TYPES = {
  ADVANCE: { label: "Advance", kind: "in", help: "Counts against the bill" },
  DEPOSIT: { label: "Security deposit", kind: "in", help: "Held apart and refundable until it is adjusted against the bill" },
  PAYMENT: { label: "Payment", kind: "in", help: "Against the outstanding amount" },
  DEPOSIT_ADJUST: { label: "Deposit adjusted", kind: "adj", help: "A deposit moved into the bill" },
  REFUND_ADVANCE: { label: "Excess refunded", kind: "out", help: "Money given back from a credit" },
  REFUND_DEPOSIT: { label: "Deposit refunded", kind: "out", help: "A deposit given back" },
  DISCOUNT: { label: "Discount", kind: "adj", help: "A discount on the whole account" },
};
export const AUTH_STATUSES = [
  { value: "PENDING", label: "Pending" },
  { value: "APPROVED", label: "Approved" },
  { value: "PARTIAL", label: "Partly approved" },
  { value: "REJECTED", label: "Rejected" },
  { value: "SETTLED", label: "Settled" },
];
export const AUTH_LABELS = Object.fromEntries(AUTH_STATUSES.map((s) => [s.value, s.label]));
export const paths = { home: "/ip/billing", admission: (id) => `/ip/admissions/${id}/bill`, statement: (id, billId) => `/ip/admissions/${id}/bill/statement/${billId}`, receipt: (id, entryId) => `/ip/admissions/${id}/bill/receipt/${entryId}` };
