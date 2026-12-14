// Purchase order types. REGULAR = planned order, DIRECT = bought on the spot (ordered and received together), REORDER = made from the reorder list.
export const PO_TYPES = {
  REGULAR: { value: "REGULAR", label: "Regular" },
  DIRECT: { value: "DIRECT", label: "Direct" },
  REORDER: { value: "REORDER", label: "Reorder" },
};
export const PO_TYPE_VALUES = Object.keys(PO_TYPES);

// Badge tones follow the rest of the app: ok / warn / danger / muted.
export const PO_STATUSES = {
  DRAFT: { value: "DRAFT", label: "Draft", tone: "muted" },
  ISSUED: { value: "ISSUED", label: "Issued", tone: "ok" },
  PARTLY_RECEIVED: { value: "PARTLY_RECEIVED", label: "Partly received", tone: "warn" },
  CLOSED: { value: "CLOSED", label: "Closed", tone: "muted" },
  CANCELLED: { value: "CANCELLED", label: "Cancelled", tone: "danger" },
};
export const PO_STATUS_VALUES = Object.keys(PO_STATUSES);

// PO = received against a purchase order, DIRECT = received without one.
export const RECEIPT_TYPES = {
  PO: { value: "PO", label: "Against a purchase order" },
  DIRECT: { value: "DIRECT", label: "Direct" },
};
export const RECEIPT_TYPE_VALUES = Object.keys(RECEIPT_TYPES);

export const PAGE_SIZE = 25;
// The most batches one store's list returns to the transfer screen (the repository cuts the SQL here; the service says when it did).
export const STORE_BATCH_LIMIT = 1000;

export const paths = {
  orders: "/purchase/orders",
  newOrder: "/purchase/orders/new",
  directOrder: "/purchase/direct-orders/new",
  reorder: "/purchase/reorder",
  receipts: "/purchase/receipts",
  newReceipt: "/purchase/receipts/new",
  // Purchase returns (debit notes) and stock transfers: posted once, never edited, so no status and no edit route.
  returns: "/purchase/returns",
  newReturn: "/purchase/returns/new",
  returnView: (id) => `/purchase/returns/${id}`,
  returnPrint: (id) => `/purchase/returns/${id}/print`,
  transfers: "/purchase/transfers",
  newTransfer: "/purchase/transfers/new",
  transferView: (id) => `/purchase/transfers/${id}`,
  transferPrint: (id) => `/purchase/transfers/${id}/print`,
};
