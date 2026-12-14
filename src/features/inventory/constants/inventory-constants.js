// Units an item is counted in. The code is stored on the item; the label is shown. Whole units only (no fractions) in this first version.
export const UNITS = {
  TAB: "Tablet",
  CAP: "Capsule",
  STRIP: "Strip",
  ML: "ml",
  VIAL: "Vial",
  AMP: "Ampoule",
  BTL: "Bottle",
  BOX: "Box",
  PKT: "Packet",
  NOS: "Nos",
};
export const UNIT_VALUES = Object.keys(UNITS);

// A batch expiring within this many days is shown as "Near expiry". (A setting for it can come later.)
export const NEAR_EXPIRY_DAYS = 60;

// Stock changes by hand. ISSUE = used or given out; INCREASE / DECREASE = corrections (count difference, damage, expiry write-off).
export const MOVE_KINDS = {
  ISSUE: { value: "ISSUE", label: "Issue for use", right: "INV.ISSUE.ADD", sign: -1, help: "Stock used or given out. Expired batches cannot be issued." },
  INCREASE: { value: "INCREASE", label: "Adjust up", right: "INV.ADJUST.ADD", sign: 1, help: "Add stock that a count found (a correction)." },
  DECREASE: { value: "DECREASE", label: "Adjust down", right: "INV.ADJUST.ADD", sign: -1, help: "Remove stock that is damaged, lost or expired (a write-off)." },
};
export const MOVE_KIND_VALUES = Object.keys(MOVE_KINDS);

export const MOVEMENT_LABELS = { RECEIPT: "Received", ISSUE: "Issued", ADJUST_IN: "Adjusted up", ADJUST_OUT: "Adjusted down", SALE: "Sold", SALE_RETURN: "Sale returned", IP_ISSUE: "Issued to a patient (IP)", IP_RETURN: "Returned from a patient (IP)", TRANSFER_IN: "Transferred in", TRANSFER_OUT: "Transferred out", PURCHASE_RETURN: "Returned to supplier" };

// The modules that draw stock from a store. The store map pins each one to the department(s) it uses; `needsPharmacy` limits the
// choice to departments marked as a pharmacy.
export const STORE_MODULES = {
  PHARMACY: { label: "Pharmacy", needsPharmacy: true },
  IP_MEDICINES: { label: "IP medicines", needsPharmacy: false },
  PURCHASE: { label: "Purchase", needsPharmacy: false },
};
export const STORE_MODULE_CODES = Object.keys(STORE_MODULES);

export const paths = {
  items: "/settings/inventory/items",
  suppliers: "/settings/inventory/suppliers",
  stock: "/clinic/inventory/stock",
  receipts: "/clinic/inventory/receipts",
  ledger: "/clinic/inventory/ledger",
};
