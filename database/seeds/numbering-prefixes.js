// The starting prefix of each clinic number series (Clinic -> Masters -> Numbering changes them afterwards). Loaded by database/seed.js;
// idempotent: a series that already has a prefix keeps it.
export const DEFAULT_PREFIXES = [
  ["PATIENT_UHID", "UH"],
  ["OP_VISIT", "OP"],
  ["INVOICE", "IN"],
  ["PAYMENT", "RC"],
  ["REFUND", "RF"],
  ["GOODS_RECEIPT", "GR"],
  ["PURCHASE_ORDER", "PO"],
  ["DEBIT_NOTE", "DN"],
  ["STOCK_TRANSFER", "ST"],
  ["SALE_CREDIT_NOTE", "CN"],
  ["PHARMACY_SALE", "PS"],
  ["IP_ADMISSION", "IP"],
  ["IP_BILL", "IB"],
  ["IP_FINAL_BILL", "FB"],
  ["IP_ADVANCE", "AD"],
  ["IP_SERVICE", "SE"],
];

export async function seedNumberingPrefixes(conn, campusId) {
  for (const [documentType, prefix] of DEFAULT_PREFIXES) {
    await conn.execute("INSERT IGNORE INTO numbering_prefixes (campus_id, document_type, prefix) VALUES (?, ?, ?)", [campusId, documentType, prefix]);
  }
}
