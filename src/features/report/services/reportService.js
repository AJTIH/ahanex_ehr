import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import * as stockRepository from "@/features/inventory/repositories/stockRepository";
import { expiryState, summarizeItems } from "@/features/inventory/rules/stock-rules";
import { fromPaise, toPaise } from "@/features/billing/rules/bill-rules";
import { getReport } from "@/features/report/constants/report-constants";
import * as reportRepository from "@/features/report/repositories/reportRepository";
import { addDays, ageInDays, fileSlug, fromPaiseSigned, pivotCollection, resolveRange, sumColumns, toCsv, toPaiseSigned } from "@/features/report/rules/report-rules";

// The one place the Clinic reports and the dashboard are worked out. Read only: it never writes business data. Reading needs RPT.VIEW, a
// download needs RPT.EXPORT as well, and every download is audited (data leaving the system). A report is always for one campus, and always
// bounded: a date range of at most a year, and a fixed number of rows.

const OUTSTANDING_DAYS = 90;
const ROW_LIMIT = 2000;
const notFound = () => new AppError("Report not found.", { code: "REPORT_NOT_FOUND", status: 404 });

const tile = (label, value, type = "int", note = null) => ({ label, value, type, note });

// Money columns of a list of rows added into a totals row (the first column of the totals row is labelled by the screen).
const totalsFor = (report, rows) => {
  const money = report.columns.filter((c) => report.totalsKeys.includes(c.key));
  const out = {};
  for (const c of money) {
    out[c.key] = c.type === "money" ? sumColumns(rows, [c.key])[c.key] : String(rows.reduce((t, r) => t + Number(r[c.key] ?? 0), 0));
  }
  return out;
};

const BUILDERS = {
  async collection(actor, { from, to }) {
    const rows = pivotCollection(await reportRepository.collectionRows(actor.activeCampusId, from, to));
    const totals = totalsFor(getReport("collection"), rows);
    return { rows, totals, tiles: [tile("Net collection", totals.net, "money"), tile("Cash (net)", totals.cash, "money"), tile("UPI (net)", totals.upi, "money"), tile("Card (net)", totals.card, "money")] };
  },

  async doctors(actor, { from, to }) {
    const rows = await reportRepository.doctorRows(actor.activeCampusId, from, to);
    const totals = totalsFor(getReport("doctors"), rows);
    return { rows, totals, tiles: [tile("Visits", totals.visits), tile("Consulted", totals.consulted), tile("Cancelled", totals.cancelled), tile("Fees charged", totals.fees, "money")] };
  },

  async procedures(actor, { from, to }) {
    const [rows, summary] = await Promise.all([reportRepository.procedureRows(actor.activeCampusId, from, to), reportRepository.procedureSummary(actor.activeCampusId, from, to)]);
    const totals = totalsFor(getReport("procedures"), rows);
    return {
      rows,
      totals,
      tiles: [tile("Bills", summary.count), tile("Bills cancelled", summary.cancelled), tile("Billed (net of line discounts)", totals.net, "money"), tile("Whole-bill discounts", summary.billDiscount, "money")],
      note: "The net of the lines is before any discount given on a whole bill; those discounts are shown apart.",
    };
  },

  async pharmacy(actor, { from, to }) {
    const [sold, returnedRows, summary] = await Promise.all([
      reportRepository.pharmacyRows(actor.activeCampusId, from, to),
      reportRepository.pharmacyReturnRows(actor.activeCampusId, from, to),
      reportRepository.pharmacySummary(actor.activeCampusId, from, to),
    ]);
    // One row per medicine: what was sold in the range, what came back in the range (a medicine only returned still gets a row), and the net.
    // Merged on the item id (the SQL groups by it): a medicine renamed between the sale and the return stays one row, not two.
    const keyOf = (r) => r.itemId ?? r.item;
    const byItem = new Map(sold.map((r) => [keyOf(r), { ...r, returnedQuantity: 0, returned: "0.00" }]));
    for (const r of returnedRows) {
      const row = byItem.get(keyOf(r)) ?? { itemId: r.itemId, item: r.item, category: r.category, quantity: 0, gross: "0.00", discount: "0.00", net: "0.00" };
      byItem.set(keyOf(r), { ...row, returnedQuantity: r.quantity, returned: r.net });
    }
    const rows = [...byItem.values()]
      .map((r) => ({ ...r, netOfReturns: fromPaiseSigned(toPaise(r.net) - toPaise(r.returned)) }))
      .sort((a, b) => toPaiseSigned(b.netOfReturns) - toPaiseSigned(a.netOfReturns) || a.item.localeCompare(b.item));
    const totals = totalsFor(getReport("pharmacy"), rows);
    return {
      rows,
      totals,
      tiles: [
        tile("Sales", summary.count),
        tile("Sales cancelled", summary.cancelled),
        tile("Sold (net of line discounts)", totals.net, "money"),
        tile("Returned (net of line discounts)", totals.returned, "money"),
        tile("Net of returns", totals.netOfReturns, "money"),
        tile("Whole-sale discounts", summary.billDiscount, "money"),
      ],
      note: "The net of the lines is before any discount given on a whole sale (shown apart) and before GST. A return is counted on the day it was made, at its share of the line it returns.",
    };
  },

  async outstanding(actor, { from, to }) {
    const today = todayInClinic();
    const rows = (await reportRepository.outstandingRows(actor.activeCampusId, from, to))
      .map((r) => ({ ...r, balance: fromPaise(toPaise(r.total) - toPaise(r.paid)), age: ageInDays(r.day, today) }))
      .sort((a, b) => a.day.localeCompare(b.day) || a.number.localeCompare(b.number));
    const totals = totalsFor(getReport("outstanding"), rows);
    return { rows, totals, tiles: [tile("Documents", rows.length), tile("Balance to collect", totals.balance, "money"), tile("Oldest open", rows.length ? `${Math.max(...rows.map((r) => r.age))} days` : "—", "text")] };
  },

  async "stock-value"(actor) {
    // Every store's stock: one row per store and batch, so a batch held in two stores is counted once.
    const [items, batches] = await Promise.all([masterRepository.listItems(actor.activeCampusId), stockRepository.listStockedBatches(actor.activeCampusId, {})]);
    const byItem = new Map();
    for (const b of batches) {
      const t = byItem.get(b.itemId) ?? { quantity: 0, cost: 0, mrp: 0, batchIds: new Set() };
      t.quantity += b.qtyOnHand;
      t.cost += b.qtyOnHand * toPaise(b.unitCost);
      t.mrp += b.qtyOnHand * toPaise(b.mrp);
      t.batchIds.add(b.id);
      byItem.set(b.itemId, t);
    }
    const rows = items
      .filter((i) => byItem.has(i.id))
      .map((i) => {
        const t = byItem.get(i.id);
        return { item: `${i.name} (${i.code})`, category: i.categoryName, batches: t.batchIds.size, quantity: t.quantity, costValue: fromPaise(t.cost), mrpValue: fromPaise(t.mrp) };
      });
    const totals = totalsFor(getReport("stock-value"), rows);
    return { rows, totals, tiles: [tile("Items in stock", rows.length), tile("Units on hand", totals.quantity), tile("Value at cost", totals.costValue, "money"), tile("Value at MRP", totals.mrpValue, "money")] };
  },
};

async function audit(actor, entry) {
  const { ip } = await getRequestContext();
  await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "reports", ...entry });
}

export const reportService = {
  // One report. `query` is the query string ({ from, to }); a missing date takes the default and an unusable range is refused.
  async run(actor, key, query = {}) {
    await requirePermission(actor, "RPT.VIEW");
    const report = getReport(key);
    if (!report) throw notFound();
    const today = todayInClinic();
    let range = { from: null, to: null };
    if (report.range) {
      const resolved = resolveRange(query, today, { defaultFrom: key === "outstanding" ? addDays(today, -OUTSTANDING_DAYS) : null });
      if (resolved.error) throw errors.validation(resolved.error);
      range = resolved;
    }
    const built = await BUILDERS[key](actor, range);
    return { report, ...range, columns: report.columns, rows: built.rows, totals: built.totals, tiles: built.tiles, note: built.note ?? null, truncated: built.rows.length >= ROW_LIMIT };
  },

  // The CSV of a report for the same range. Needs the export right too, and is audited.
  async exportCsv(actor, key, query = {}) {
    await requirePermission(actor, "RPT.EXPORT");
    const result = await reportService.run(actor, key, query);
    await audit(actor, { eventType: "REPORT_EXPORTED", summary: `${result.report.title} exported`, newValues: { report: key, from: result.from, to: result.to, rowCount: result.rows.length } });
    const label = result.from ? `${result.from}_${result.to}` : todayInClinic();
    return { filename: `${fileSlug(result.report.title)}_${label}.csv`, body: toCsv(result.columns, result.rows, result.totals) };
  },

  // The figures of the day and the last seven days, for the dashboard.
  async dashboard(actor) {
    await requirePermission(actor, "RPT.VIEW");
    const campusId = actor.activeCampusId;
    const today = todayInClinic();
    const weekStart = addDays(today, -6);
    const [counts, collectionRaw, procedures, pharmacy, outstanding, items, batches] = await Promise.all([
      reportRepository.todayCounts(campusId, today),
      reportRepository.collectionRows(campusId, weekStart, today),
      reportRepository.procedureSummary(campusId, today, today),
      reportRepository.pharmacySummary(campusId, today, today),
      reportRepository.outstandingRows(campusId, addDays(today, -OUTSTANDING_DAYS), today),
      masterRepository.listItems(campusId),
      stockRepository.listStockedBatches(campusId, {}), // every store
    ]);

    // Net collection per day for the chart (every day of the week, even one with nothing), and today's split by mode.
    const week = pivotCollection(collectionRaw);
    const trend = Array.from({ length: 7 }, (_, i) => {
      const day = addDays(weekStart, i);
      const net = week.filter((r) => r.day === day).reduce((t, r) => t + toPaiseSigned(r.net), 0);
      return { day, label: day.slice(5).split("-").reverse().join("/"), net: net / 100 }; // a number only for the chart axis; every figure shown as text comes from paise
    });
    const todayRows = week.filter((r) => r.day === today);
    const todayTotals = sumColumns(todayRows, ["cash", "upi", "card", "net"]);

    const owed = outstanding.reduce((t, r) => t + (toPaise(r.total) - toPaise(r.paid)), 0);
    const summary = summarizeItems(items.filter((i) => i.isActive), batches);
    // Batches, not store rows: a batch held in two stores counts once.
    const countBatches = (state) => new Set(batches.filter((b) => expiryState(b.expiryDate, today) === state).map((b) => b.id)).size;
    const near = countBatches("NEAR");
    const expired = countBatches("EXPIRED");
    const costValue = batches.reduce((t, b) => t + b.qtyOnHand * toPaise(b.unitCost), 0);

    return {
      today,
      visits: { total: counts.visits, completed: counts.completed, inProgress: counts.inProgress, waiting: Math.max(counts.waiting - counts.inProgress, 0) },
      collection: { net: todayTotals.net, cash: todayTotals.cash, upi: todayTotals.upi, card: todayTotals.card },
      trend,
      procedures: { count: procedures.count, total: procedures.total },
      // The day's sale documents, and the day's sales less the credit given back by returns made today (exact line totals).
      pharmacy: { count: pharmacy.count, total: fromPaiseSigned(toPaiseSigned(pharmacy.total) - toPaiseSigned(pharmacy.returned ?? "0.00")), returned: pharmacy.returned ?? "0.00" },
      outstanding: { count: outstanding.length, balance: fromPaiseSigned(owed), days: OUTSTANDING_DAYS },
      stock: { lowItems: summary.filter((i) => i.isLow).length, nearExpiry: near, expired, costValue: fromPaise(costValue) },
    };
  },
};
