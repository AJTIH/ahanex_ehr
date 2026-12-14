import "server-only";
import { db } from "@/lib/db/mysql";
import { CLINIC_UTC_OFFSET } from "@/features/report/rules/report-rules";

// SQL only, and READ only: the part bill is worked out on demand from the charge tables of the other parts of the IP module and from the ledger; nothing is
// written here. "Up to" is a clinic date: everything dated through the end of that day. Totals are summed in SQL over every line; the lines shown under a
// category are bounded (rule 16).
const LINE_LIMIT = 1000;
const OFFSET = CLINIC_UTC_OFFSET;
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const money = (v) => String(v ?? "0.00");
const endUtc = `CONVERT_TZ(DATE_ADD(?, INTERVAL 1 DAY), '${OFFSET}', '+00:00')`; // the first instant after the up-to day, in UTC
const localDay = (column) => `DATE(CONVERT_TZ(${column}, '+00:00', '${OFFSET}'))`;

// One entry for each part of the stay that is charged. `from` has its own placeholders in `params` (the up-to date; the admission id comes first unless said).
//   category / gross / discount / net / date / description are SQL expressions over the `from` tables; `order` is the SQL ordering of the lines.
function sources(admissionId, upTo) {
  return [
    {
      source: "ROOM_RENT",
      kind: "'rent'",
      category: "COALESCE(pc.name, 'Room rent')",
      from: "ip_room_charges c LEFT JOIN procedure_categories pc ON pc.id = c.procedure_category_id WHERE c.admission_id = ? AND c.status = 'ACTIVE' AND c.charge_date <= ?",
      params: [admissionId, upTo],
      gross: "c.amount",
      discount: "c.discount_amount",
      net: "c.net_amount",
      date: "c.charge_date",
      description: "c.description",
      order: "c.charge_date, c.id",
    },
    {
      source: "SERVICE",
      kind: "IF(s.surgery_id IS NOT NULL, 'surgery', IF(s.procedure_id IS NULL OR vc.id IS NOT NULL, 'visit', 'service'))",
      category: "s.category_name",
      from: `ip_service_entries s LEFT JOIN procedures sp ON sp.id = s.procedure_id LEFT JOIN ip_visit_categories vc ON vc.procedure_category_id = sp.category_id AND vc.campus_id = s.campus_id AND vc.is_active = 1 WHERE s.admission_id = ? AND s.status = 'ACTIVE' AND s.performed_at < ${endUtc}`,
      params: [admissionId, upTo],
      gross: "s.amount",
      discount: "s.discount_amount",
      net: "s.net_amount",
      date: localDay("s.performed_at"),
      description: "CONCAT(s.procedure_name, IF(s.quantity > 1, CONCAT(' x ', s.quantity), ''))",
      order: "s.performed_at, s.id",
    },
    {
      source: "INVESTIGATION",
      kind: "'investigation'",
      category: "pc.name",
      from: `ip_investigation_orders o JOIN procedures p ON p.id = o.procedure_id JOIN procedure_categories pc ON pc.id = p.category_id
       WHERE o.admission_id = ? AND o.status IN ('COLLECTED', 'RESULTED', 'APPROVED') AND o.collected_at < ${endUtc}`,
      params: [admissionId, upTo],
      gross: "COALESCE(o.rate, 0)",
      discount: "0",
      net: "COALESCE(o.rate, 0)",
      date: localDay("o.collected_at"),
      description: "o.procedure_name",
      order: "o.collected_at, o.id",
    },
    {
      source: "PHARMACY",
      kind: "'medicine'",
      category: "'Pharmacy'",
      // The quantity returned up to the end of the day is taken off the quantity issued.
      from: `ip_medicine_issues i LEFT JOIN (SELECT issue_id, SUM(quantity) AS q FROM ip_medicine_returns WHERE returned_at < ${endUtc} GROUP BY issue_id) r ON r.issue_id = i.id
       WHERE i.admission_id = ? AND i.issued_at < ${endUtc} AND (i.quantity - COALESCE(r.q, 0)) > 0`,
      params: [upTo, admissionId, upTo],
      gross: "(i.quantity - COALESCE(r.q, 0)) * i.rate",
      discount: "0",
      net: "(i.quantity - COALESCE(r.q, 0)) * i.rate",
      date: localDay("i.issued_at"),
      description: "CONCAT(i.item_name, ' x ', i.quantity - COALESCE(r.q, 0))",
      order: "i.issued_at, i.id",
    },
  ];
}

// The charges of an admission up to a clinic date, as the rows of `buildPartBill`: [{ source, category, gross, discount, net, lines: [{ date, description, amount }] }].
export async function listSources(admissionId, upTo, conn = db) {
  const out = [];
  for (const s of sources(admissionId, upTo)) {
    const [totals] = await conn.execute(
      `SELECT ${s.category} AS category, SUM(${s.gross}) AS gross, SUM(${s.discount}) AS discount, SUM(${s.net}) AS net FROM ${s.from} GROUP BY ${s.category} ORDER BY category LIMIT 200`,
      s.params,
    );
    if (totals.length === 0) continue;
    const [lines] = await conn.execute(`SELECT ${s.category} AS category, ${s.date} AS date, ${s.kind} AS kind, ${s.description} AS description, ${s.net} AS amount FROM ${s.from} ORDER BY ${s.order} LIMIT ${LINE_LIMIT}`, s.params);
    for (const t of totals) {
      out.push({
        source: s.source,
        category: t.category,
        gross: money(t.gross),
        discount: money(t.discount),
        net: money(t.net),
        lines: lines.filter((l) => l.category === t.category).map((l) => ({ date: isoDate(l.date), kind: l.kind, description: l.description, amount: money(l.amount) })),
      });
    }
  }
  return out;
}

// The ledger entries that stand and were made through the end of the up-to day: [{ id, entryType, amount, status }].
export async function listEntriesUpTo(admissionId, upTo, conn = db) {
  const [rows] = await conn.execute(`SELECT id, entry_type, amount, status FROM ip_account_entries WHERE admission_id = ? AND status = 'ACTIVE' AND created_at < ${endUtc} ORDER BY id LIMIT 500`, [admissionId, upTo]);
  return rows.map((r) => ({ id: Number(r.id), entryType: r.entry_type, amount: money(r.amount), status: r.status }));
}
