// The clinic number series an administrator can set a prefix for. The list is fixed by the application (a series exists because a
// module issues numbers from it), so this screen has no Add. `documentType` is the name used in document_sequences.
// `defaultPrefix` is what is used until a prefix is saved (the seed also loads it). `width` is the zero padding of the number part.
// Series reserved for later modules are listed so their prefix can be set before they go live.
export const NUMBERING_SERIES = {
  PATIENT_UHID: {
    documentType: "PATIENT_UHID",
    title: "Patient UHID",
    description: "The permanent number of every patient, issued once on registration.",
    defaultPrefix: "UH",
    width: 7,
    live: true,
  },
  OP_VISIT: {
    documentType: "OP_VISIT",
    title: "OP visit number",
    description: "The number of each consultation visit.",
    defaultPrefix: "OP",
    width: 7,
    live: true,
  },
  INVOICE: {
    documentType: "INVOICE",
    title: "Bill / invoice number",
    description: "The number of each patient bill.",
    defaultPrefix: "IN",
    width: 7,
    live: true,
  },
  PAYMENT: {
    documentType: "PAYMENT",
    title: "Receipt number",
    description: "The number of each payment receipt.",
    defaultPrefix: "RC",
    width: 7,
    live: true,
  },
  REFUND: {
    documentType: "REFUND",
    title: "Refund number",
    description: "The number of each refund given back to a patient.",
    defaultPrefix: "RF",
    width: 7,
    live: true,
  },
  GOODS_RECEIPT: {
    documentType: "GOODS_RECEIPT",
    title: "Goods receipt number",
    description: "The number of each stock receipt from a supplier.",
    defaultPrefix: "GR",
    width: 7,
    live: true,
  },
  PURCHASE_ORDER: {
    documentType: "PURCHASE_ORDER",
    title: "Purchase order number",
    description: "The number of each purchase order to a supplier, issued when the order is created (a draft already has one).",
    defaultPrefix: "PO",
    width: 7,
    live: true,
  },
  DEBIT_NOTE: {
    documentType: "DEBIT_NOTE",
    title: "Debit note number",
    description: "The number of each purchase return (the debit note for stock sent back to a supplier).",
    defaultPrefix: "DN",
    width: 7,
    live: true,
  },
  STOCK_TRANSFER: {
    documentType: "STOCK_TRANSFER",
    title: "Stock transfer number",
    description: "The number of each transfer of stock from one store to another.",
    defaultPrefix: "ST",
    width: 7,
    live: true,
  },
  SALE_CREDIT_NOTE: {
    documentType: "SALE_CREDIT_NOTE",
    title: "Sale credit note number",
    description: "The number of each pharmacy sale return (the credit note for medicines a customer brings back).",
    defaultPrefix: "CN",
    width: 7,
    live: true,
  },
  PHARMACY_SALE: {
    documentType: "PHARMACY_SALE",
    title: "Pharmacy sale number",
    description: "The number of each pharmacy sale (prescription or counter).",
    defaultPrefix: "PS",
    width: 7,
    live: true,
  },
  IP_ADMISSION: {
    documentType: "IP_ADMISSION",
    title: "IP number",
    description: "The number of each inpatient admission (one patient can have many IP numbers, one per admission).",
    defaultPrefix: "IP",
    width: 6,
    live: true,
  },
  IP_FINAL_BILL: {
    documentType: "IP_FINAL_BILL",
    title: "IP final bill number",
    description: "The number of the final bill made when an inpatient is discharged.",
    defaultPrefix: "FB",
    width: 6,
    live: true,
  },
  IP_BILL: {
    documentType: "IP_BILL",
    title: "IP interim bill number",
    description: "The number of each interim bill of an inpatient account.",
    defaultPrefix: "IB",
    width: 6,
    live: true,
  },
  IP_SERVICE: {
    documentType: "IP_SERVICE",
    title: "IP service entry number",
    description: "The number of each service entry saved on an inpatient admission (one entry can hold several services).",
    defaultPrefix: "SE",
    width: 6,
    live: true,
  },
  IP_ADVANCE: {
    documentType: "IP_ADVANCE",
    title: "IP advance number",
    description: "The number of each advance taken on an inpatient admission (one advance can be paid in cash, by cheque or transfer, and by card together).",
    defaultPrefix: "AD",
    width: 6,
    live: true,
  },
};

export function getSeries(documentType) {
  return Object.hasOwn(NUMBERING_SERIES, documentType) ? NUMBERING_SERIES[documentType] : null;
}

// prefix + zero-padded number, e.g. UH0000042. Grows past the width instead of repeating.
export function formatNumber(series, prefix, number) {
  return `${prefix}${String(number).padStart(series.width, "0")}`;
}

export const numberingPath = "/settings/clinic/numbering";
