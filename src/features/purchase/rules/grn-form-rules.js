import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";
import { normalizeGstRate } from "../../gst-rate/rules/gst-rate-rules.js";
import { lineFigures } from "./purchase-rules.js";

// Pure helpers of the goods receipt screen: what a typed row means and what is wrong with it. The server (saveGrnSchema + goodsReceiptService)
// checks everything again and is the authority; these only let the screen say so before the round trip. A row is text as typed:
//   { uid, itemId, poLineId|null, batchNo, expiryDate, mrp, quantity, freeQuantity, unitCost, discountPercent, gstRate }

const wholeNumber = (text, { min, max = 1000000 }) => {
  const s = String(text ?? "").trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
};

export const readQuantity = (text) => wholeNumber(text, { min: 1 });
// Blank free quantity means none (the server reads blank as 0).
export const readFreeQuantity = (text) => (String(text ?? "").trim() === "" ? 0 : wholeNumber(text, { min: 0 }));
export const batchKey = (row) => `${row.itemId}|${String(row.batchNo ?? "").trim().toUpperCase()}`;

// The billed quantity of every PO line on the receipt: Map(poLineId -> sum). Free quantity is not counted (the server does the same).
export function billedByPoLine(rows) {
  const used = new Map();
  for (const r of rows) {
    if (r.poLineId == null) continue;
    used.set(r.poLineId, (used.get(r.poLineId) ?? 0) + (readQuantity(r.quantity) ?? 0));
  }
  return used;
}

// How many more units a row may take: the PO line's outstanding quantity less what the other rows of the same line already take.
export function allowanceFor(row, rows, outstandingByPoLine) {
  if (row.poLineId == null) return null;
  const others = rows.filter((r) => r !== row && r.poLineId === row.poLineId).reduce((t, r) => t + (readQuantity(r.quantity) ?? 0), 0);
  return Math.max(0, (outstandingByPoLine.get(row.poLineId) ?? 0) - others);
}

// Rows that repeat an item + batch number of another row (the server refuses the receipt: the same batch twice, even across two PO lines).
export function duplicateBatchUids(rows) {
  const seen = new Map();
  for (const r of rows) {
    if (!String(r.batchNo ?? "").trim()) continue;
    const key = batchKey(r);
    seen.set(key, [...(seen.get(key) ?? []), r.uid]);
  }
  return new Set([...seen.values()].filter((uids) => uids.length > 1).flat());
}

// Everything wrong with one row, field by field: { batchNo, expiryDate, mrp, quantity, freeQuantity, unitCost, discountPercent, gstRate } -> message.
//   item: { name, unit, trackExpiry } or undefined      ctx: { today, outstandingByPoLine: Map, rows, duplicates: Set(uid) }
export function rowIssues(row, item, { today, outstandingByPoLine, rows, duplicates }) {
  const issues = {};
  if (!String(row.batchNo ?? "").trim()) issues.batchNo = "Enter the batch number.";
  else if (duplicates.has(row.uid)) issues.batchNo = `Batch ${String(row.batchNo).trim().toUpperCase()} of this item is on the receipt twice. Add the quantities together.`;
  if (item?.trackExpiry && !row.expiryDate) issues.expiryDate = "Enter the expiry date.";
  else if (row.expiryDate && row.expiryDate <= today) issues.expiryDate = "This batch has expired or expires today. It cannot be received.";
  if (normalizeAmount(row.mrp) === null) issues.mrp = "Enter the MRP, for example 15.";
  const quantity = readQuantity(row.quantity);
  if (quantity === null) issues.quantity = "Enter a whole quantity, at least 1.";
  else if (row.poLineId != null) {
    const outstanding = outstandingByPoLine.get(row.poLineId) ?? 0;
    const billed = billedByPoLine(rows).get(row.poLineId) ?? 0;
    if (billed > outstanding) issues.quantity = `Only ${outstanding} still to receive on the order (${billed} entered).`;
  }
  if (readFreeQuantity(row.freeQuantity) === null) issues.freeQuantity = "Enter the free quantity as a whole number, or leave it blank.";
  if (normalizeAmount(row.unitCost) === null) issues.unitCost = "Enter the cost per unit, for example 12.50.";
  if (String(row.discountPercent ?? "").trim() !== "" && normalizeGstRate(row.discountPercent) === null) issues.discountPercent = "Enter the discount as a percent from 0 to 100.";
  if (!row.gstRate) issues.gstRate = "Choose the GST rate.";
  return issues;
}

// The figures of a row for the live summary: the server's lineFigures. Free quantity does not enter (it is stock, not billed). A row not typed
// completely yet counts as zero.
export function rowFigures(row, supply) {
  const quantity = readQuantity(row.quantity) ?? 0;
  const unitCost = normalizeAmount(row.unitCost) ?? "0";
  const discountPercent = String(row.discountPercent ?? "").trim() === "" ? "0" : (normalizeGstRate(row.discountPercent) ?? "0");
  return lineFigures({ quantity, unitCost, discountPercent, gstRate: row.gstRate || "0", supply: supply ?? "INTRA" });
}

// The receipt as the server's saveGrnSchema expects it (only called when no row has an issue).
export function receiptLines(rows) {
  return rows.map((r) => ({
    itemId: r.itemId,
    poLineId: r.poLineId ?? null,
    batchNo: String(r.batchNo).trim(),
    expiryDate: r.expiryDate || null,
    mrp: normalizeAmount(r.mrp),
    quantity: readQuantity(r.quantity),
    freeQuantity: readFreeQuantity(r.freeQuantity),
    unitCost: normalizeAmount(r.unitCost),
    discountPercent: String(r.discountPercent ?? "").trim() === "" ? "0" : normalizeGstRate(r.discountPercent),
    gstRate: r.gstRate,
  }));
}
