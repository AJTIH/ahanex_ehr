// The reports of the Clinic module. `key` is the URL segment: /clinic/reports/<key>. Columns say how a value is shown (type) and exported.
// `range: true` = the report is for a date range (from / to); false = it is as of now.
export const REPORTS = {
  collection: {
    key: "collection",
    title: "Daily collection",
    description: "Money received and refunded, by day, source and payment mode.",
    range: true,
    totalsKeys: ["cash", "upi", "card", "received", "refunded", "net"],
    columns: [
      { key: "day", label: "Date", type: "date" },
      { key: "source", label: "Source", type: "text" },
      { key: "cash", label: "Cash (net)", type: "money" },
      { key: "upi", label: "UPI (net)", type: "money" },
      { key: "card", label: "Card (net)", type: "money" },
      { key: "received", label: "Received", type: "money" },
      { key: "refunded", label: "Refunded", type: "money" },
      { key: "net", label: "Net", type: "money" },
    ],
  },
  doctors: {
    key: "doctors",
    title: "Doctor-wise visits",
    description: "Visits and consultation fees for each doctor.",
    range: true,
    totalsKeys: ["visits", "newPatients", "revisits", "consulted", "cancelled", "fees"],
    columns: [
      { key: "doctor", label: "Doctor", type: "text" },
      { key: "visits", label: "Visits", type: "int" },
      { key: "newPatients", label: "New patients", type: "int" },
      { key: "revisits", label: "Revisits", type: "int" },
      { key: "consulted", label: "Consulted", type: "int" },
      { key: "cancelled", label: "Cancelled", type: "int" },
      { key: "fees", label: "Fees charged", type: "money" },
    ],
  },
  procedures: {
    key: "procedures",
    title: "Procedure billing",
    description: "What was billed for each procedure, before and after discounts. Cancelled bills are left out.",
    range: true,
    totalsKeys: ["quantity", "gross", "discount", "net"],
    columns: [
      { key: "procedure", label: "Procedure", type: "text" },
      { key: "category", label: "Group / category", type: "text" },
      { key: "quantity", label: "Quantity", type: "int" },
      { key: "gross", label: "Amount", type: "money" },
      { key: "discount", label: "Line discount", type: "money" },
      { key: "net", label: "Net", type: "money" },
    ],
  },
  pharmacy: {
    key: "pharmacy",
    title: "Pharmacy sales",
    description: "What was sold of each medicine, before and after line discounts, and what customers returned in the range (a return counts on the day it was made). Cancelled sales are left out.",
    range: true,
    totalsKeys: ["quantity", "gross", "discount", "net", "returnedQuantity", "returned", "netOfReturns"],
    columns: [
      { key: "item", label: "Medicine", type: "text" },
      { key: "category", label: "Category", type: "text" },
      { key: "quantity", label: "Quantity", type: "int" },
      { key: "gross", label: "Amount", type: "money" },
      { key: "discount", label: "Line discount", type: "money" },
      { key: "net", label: "Net", type: "money" },
      { key: "returnedQuantity", label: "Returned quantity", type: "int" },
      { key: "returned", label: "Returned (net)", type: "money" },
      { key: "netOfReturns", label: "Net of returns", type: "money" },
    ],
  },
  outstanding: {
    key: "outstanding",
    title: "Outstanding balances",
    description: "Consultation visits, procedure bills and pharmacy sales that are not fully paid. Cancelled documents are left out.",
    range: true,
    totalsKeys: ["total", "paid", "balance"],
    columns: [
      { key: "type", label: "Type", type: "text" },
      { key: "number", label: "Number", type: "text" },
      { key: "day", label: "Date", type: "date" },
      { key: "party", label: "Patient", type: "text" },
      { key: "total", label: "Total", type: "money" },
      { key: "paid", label: "Paid", type: "money" },
      { key: "balance", label: "Balance", type: "money" },
      { key: "age", label: "Days open", type: "int" },
    ],
  },
  "stock-value": {
    key: "stock-value",
    title: "Stock valuation",
    description: "Stock on hand now, valued at cost and at MRP.",
    range: false,
    totalsKeys: ["quantity", "costValue", "mrpValue"],
    columns: [
      { key: "item", label: "Item", type: "text" },
      { key: "category", label: "Category", type: "text" },
      { key: "batches", label: "Batches", type: "int" },
      { key: "quantity", label: "On hand", type: "int" },
      { key: "costValue", label: "Value at cost", type: "money" },
      { key: "mrpValue", label: "Value at MRP", type: "money" },
    ],
  },
};

export const REPORT_KEYS = Object.keys(REPORTS);

export function getReport(key) {
  return Object.hasOwn(REPORTS, key) ? REPORTS[key] : null;
}

export const reportsPath = "/clinic/reports";
