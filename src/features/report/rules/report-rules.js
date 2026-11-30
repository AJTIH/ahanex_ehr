import { fromPaise, toPaise } from "../../billing/rules/bill-rules.js";
import { addDays } from "../../inventory/rules/stock-rules.js";

// Pure report rules: date ranges, collection pivots, CSV. Money is text with 2 decimals and is added in whole paise (never floating point).

// The clinic's calendar is Asia/Kolkata (UTC+05:30, no daylight saving). Timestamps are stored in UTC, so "which day" is worked out with this offset.
export const CLINIC_UTC_OFFSET = "+05:30";

export const MAX_RANGE_DAYS = 366;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (s) => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

// The range of a report from the query string. A missing or unusable date falls back to the default (the first of this month to today);
// a range that ends before it starts, or is longer than a year, is refused with a plain message so a report is never an unbounded query.
export function resolveRange({ from, to } = {}, today, { defaultFrom = null } = {}) {
  const end = to && isRealDate(to) ? to : today;
  const start = from && isRealDate(from) ? from : (defaultFrom ?? `${today.slice(0, 8)}01`);
  if (start > end) return { error: "The start date is after the end date." };
  if (daysBetween(start, end) + 1 > MAX_RANGE_DAYS) return { error: `Choose at most ${MAX_RANGE_DAYS} days at a time.` };
  return { from: start, to: end };
}

export const SOURCES = {
  CONSULTATION: "Consultation",
  PROCEDURE: "Procedure billing",
  PHARMACY: "Pharmacy",
};

const MODES = ["CASH", "UPI", "CARD"];

// Rows of the collection query -> one row per day and source, with a column per payment mode.
//   raw: [{ day: "2026-11-29", source: "CONSULTATION", mode: "CASH", received: "100.00", refunded: "0.00" }]
export function pivotCollection(raw) {
  const rows = new Map();
  for (const r of raw) {
    const key = `${r.day}|${r.source}`;
    const row = rows.get(key) ?? { day: r.day, source: r.source, cash: 0, upi: 0, card: 0, received: 0, refunded: 0 };
    const net = toPaise(r.received) - toPaise(r.refunded); // per mode: what stayed in the till or the bank
    if (MODES.includes(r.mode)) row[r.mode.toLowerCase()] += net;
    row.received += toPaise(r.received);
    row.refunded += toPaise(r.refunded);
    rows.set(key, row);
  }
  return [...rows.values()]
    .sort((a, b) => a.day.localeCompare(b.day) || Object.keys(SOURCES).indexOf(a.source) - Object.keys(SOURCES).indexOf(b.source))
    .map((r) => ({
      day: r.day,
      source: SOURCES[r.source] ?? r.source,
      cash: fromPaise(r.cash),
      upi: fromPaise(r.upi),
      card: fromPaise(r.card),
      received: fromPaise(r.received),
      refunded: fromPaise(r.refunded),
      net: fromPaise(r.received - r.refunded),
    }));
}

// The totals of the money columns of a list of rows (text in, text out). Negative sums are possible for a refund-only period, so they are
// formatted with a sign.
export function sumColumns(rows, keys) {
  const totals = {};
  for (const k of keys) {
    const paise = rows.reduce((t, r) => t + toPaiseSigned(r[k]), 0);
    totals[k] = fromPaiseSigned(paise);
  }
  return totals;
}

export function toPaiseSigned(value) {
  const s = String(value ?? "0");
  return s.startsWith("-") ? -toPaise(s.slice(1)) : toPaise(s);
}

export function fromPaiseSigned(paise) {
  return paise < 0 ? `-${fromPaise(-paise)}` : fromPaise(paise);
}

// Whole days from a date to today (never negative).
export const ageInDays = (from, today) => Math.max(daysBetween(from, today), 0);

// ---- CSV ----

// One cell. A cell that a spreadsheet would read as a formula (starts with = + - @ or a control character) gets a leading apostrophe, so
// exported data cannot run anything when opened. A negative number is a number, not a formula, and is left as it is.
export function csvCell(value) {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

// columns: [{ key, label }]   rows: [{ [key]: value }]   totals: a row of the same keys, or null. A BOM first so Excel reads the file as UTF-8.
export function toCsv(columns, rows, totals = null) {
  const line = (cells) => cells.map(csvCell).join(",");
  const out = [line(columns.map((c) => c.label)), ...rows.map((r) => line(columns.map((c) => r[c.key])))];
  if (totals) out.push(line(columns.map((c, i) => (i === 0 ? "Total" : (totals[c.key] ?? "")))));
  return `﻿${out.join("\r\n")}\r\n`;
}

export const fileSlug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export { addDays };
