import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { fromPaise, toPaise } from "@/features/billing/rules/bill-rules";
import { BED_LABELS } from "@/features/ip-bed/constants/ip-bed-constants";
import { fileSlug, resolveRange, sumColumns, toCsv } from "@/features/report/rules/report-rules";
import { getIpReport } from "@/features/ip-report/constants/ip-report-constants";
import * as ipReportRepository from "@/features/ip-report/repositories/ipReportRepository";
import { mergeStatistics, percentText } from "@/features/ip-report/rules/ip-report-rules";

// The one place the IP reports are worked out. Read only: it never writes business data. Reading needs IP.REPORT.VIEW, a download needs IP.REPORT.EXPORT as
// well, and every download is audited (data leaving the system). A report is for one campus and always bounded: a date range of at most a year, and a fixed
// number of rows.

const notFound = () => new AppError("Report not found.", { code: "REPORT_NOT_FOUND", status: 404 });
const tile = (label, value, type = "int", note = null) => ({ label, value, type, note });

// The numeric columns of the rows added into a totals row (money in paise, counts as numbers).
function totalsFor(report, rows) {
  const out = {};
  for (const c of report.columns.filter((x) => report.totalsKeys.includes(x.key))) {
    out[c.key] = c.type === "money" ? sumColumns(rows, [c.key])[c.key] : String(rows.reduce((t, r) => t + Number(r[c.key] ?? 0), 0));
  }
  return out;
}

const BUILDERS = {
  async occupancy(actor) {
    const rows = (await ipReportRepository.bedRows(actor.activeCampusId)).map((r) => ({ ...r, category: BED_LABELS.category[r.category] ?? r.category, percent: percentText(r.occupied, r.beds) }));
    const totals = totalsFor(getIpReport("occupancy"), rows);
    return { rows, totals: { ...totals, percent: percentText(totals.occupied, totals.beds) }, tiles: [tile("Beds in service", totals.beds), tile("Occupied", totals.occupied), tile("Available", totals.available), tile("Occupancy", percentText(totals.occupied, totals.beds), "text")] };
  },

  async census(actor, { from, to }) {
    const [days, beds] = await Promise.all([ipReportRepository.censusRows(actor.activeCampusId, from, to), ipReportRepository.activeBedCount(actor.activeCampusId)]);
    const rows = days.map((d) => ({ ...d, beds, percent: percentText(d.inBed, beds) }));
    const totals = totalsFor(getIpReport("census"), rows);
    const peak = rows.reduce((m, r) => Math.max(m, r.inBed), 0);
    const average = rows.length ? Math.round((rows.reduce((t, r) => t + r.inBed, 0) * 10) / rows.length) / 10 : 0;
    return { rows, totals, tiles: [tile("Admissions", totals.admissions), tile("Discharges", totals.discharges), tile("Average in bed", String(average), "text"), tile("Most in bed in a day", peak)], note: "The beds in service are counted as they are now, for every day of the range." };
  },

  async revenue(actor, { from, to }) {
    const [rows, ledger] = await Promise.all([ipReportRepository.revenueRows(actor.activeCampusId, from, to), ipReportRepository.ledgerTotals(actor.activeCampusId, from, to)]);
    const totals = totalsFor(getIpReport("revenue"), rows);
    const paise = (k) => toPaise(ledger[k] ?? "0");
    const received = paise("ADVANCE") + paise("DEPOSIT") + paise("PAYMENT");
    const refunded = paise("REFUND_ADVANCE") + paise("REFUND_DEPOSIT");
    return {
      rows,
      totals,
      tiles: [tile("Charged (net)", totals.net, "money"), tile("Money received", fromPaise(received), "money", "Advances, deposits and payments"), tile("Money refunded", fromPaise(refunded), "money"), tile("Account discounts", ledger.DISCOUNT ?? "0.00", "money")],
      note: "Charges are counted on the day they were posted (room rent on its charge day). Money received is what was taken on the ledgers in the period, whichever day the charge was for.",
    };
  },

  async statistics(actor, { from, to }) {
    const [admitted, discharged] = await Promise.all([ipReportRepository.admissionsByDepartment(actor.activeCampusId, from, to), ipReportRepository.dischargesByDepartment(actor.activeCampusId, from, to)]);
    const rows = mergeStatistics(admitted, discharged);
    const totals = totalsFor(getIpReport("statistics"), rows);
    return { rows, totals, tiles: [tile("Admissions", totals.admissions), tile("Discharges", totals.discharges), tile("Deaths", totals.deaths), tile("LAMA / absconded", totals.leftEarly)] };
  },
};

async function audit(actor, entry) {
  const { ip } = await getRequestContext();
  await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_reports", ...entry });
}

export const ipReportService = {
  // One report. `query` is the query string ({ from, to }); a missing date takes the default and an unusable range is refused.
  async run(actor, key, query = {}) {
    await requirePermission(actor, "IP.REPORT.VIEW");
    const report = getIpReport(key);
    if (!report) throw notFound();
    let range = { from: null, to: null };
    if (report.range) {
      const resolved = resolveRange(query, todayInClinic());
      if (resolved.error) throw errors.validation(resolved.error);
      range = resolved;
    }
    const built = await BUILDERS[key](actor, range);
    return { report, ...range, columns: report.columns, rows: built.rows, totals: built.totals, tiles: built.tiles, note: built.note ?? null, truncated: built.rows.length >= 2000 };
  },

  // The CSV of a report for the same range. Needs the export right too, and is audited.
  async exportCsv(actor, key, query = {}) {
    await requirePermission(actor, "IP.REPORT.EXPORT");
    const result = await ipReportService.run(actor, key, query);
    await audit(actor, { eventType: "IP_REPORT_EXPORTED", summary: `${result.report.title} exported`, newValues: { report: key, from: result.from, to: result.to, rowCount: result.rows.length } });
    const label = result.from ? `${result.from}_${result.to}` : todayInClinic();
    return { filename: `ip-${fileSlug(result.report.title)}_${label}.csv`, body: toCsv(result.columns, result.rows, result.totals) };
  },

  // The beds and the patients now, for the head of the index page.
  async snapshot(actor) {
    await requirePermission(actor, "IP.REPORT.VIEW");
    const [beds, standing] = await Promise.all([ipReportRepository.bedRows(actor.activeCampusId), ipReportRepository.standingCount(actor.activeCampusId)]);
    const total = beds.reduce((t, b) => t + b.beds, 0);
    const occupied = beds.reduce((t, b) => t + b.occupied, 0);
    return { beds: total, occupied, available: beds.reduce((t, b) => t + b.available, 0), percent: percentText(occupied, total), standing };
  },
};
