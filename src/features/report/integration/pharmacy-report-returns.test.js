// The pharmacy reports against sale returns, through the real report repository and schema (plan-pharmacy-slice4, Task 7b): a sale, a partial return,
// then pharmacyRows / pharmacyReturnRows / pharmacySummary / outstandingRows for today. The shared test database holds other tests' sales, so the
// summary is read as a before / after difference and the per-medicine and per-sale rows are found by their own item name / sale number.
// Not run by the agent: `npm run test:integration -- pharmacy-report-returns` (needs migration 0152 in chams_test).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { pharmacyService } from "@/features/pharmacy/services/pharmacyService";
import { pharmacySaleReturnService } from "@/features/pharmacy/services/pharmacySaleReturnService";
import { storeMapService } from "@/features/store-map/services/storeMapService";
import * as reportRepository from "@/features/report/repositories/reportRepository";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { ipActor, stockInto } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

let seq = 0;
const short = (prefix, max = 10) => `${prefix}${process.pid.toString(36)}${(Date.now() % 1679616).toString(36)}${(++seq).toString(36)}`.slice(0, max).toUpperCase();
async function insert(sql, params) {
  const [result] = await db.execute(sql, params);
  return Number(result.insertId);
}
const paise = (v) => Math.round(Number(v) * 100);

const today = todayInClinic();
let campus;
let actor;
let categoryId;
let pharmacyStore;

beforeAll(async () => {
  campus = await campusId();
  actor = await ipActor("ADMIN");
  categoryId = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, ?, ?)", [campus, short("K"), unique("Report return category")]);
  pharmacyStore = await storeMapService.resolveDepartment(undefined, actor, "PHARMACY");
});

describe("pharmacy reports with sale returns", () => {
  it("per-medicine sales and returns, the exact summary credit, and the outstanding list net of the credit", async () => {
    // A fresh medicine: 10 sold at MRP 10.00 (gross = net = 100.00, GST 12% -> sale total 112.00), unpaid.
    const itemName = unique("Report medicine");
    const itemCode = short("M", 15);
    const itemId = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, ?, ?, ?, 'TAB')", [campus, itemCode, itemName, categoryId]);
    const batchId = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, gst_rate) VALUES (?, ?, ?, '2099-01-01', '6.00', '10.00', '12.00')", [campus, itemId, short("RB", 20)]);
    await stockInto(pharmacyStore, batchId, 10);
    const sale = await pharmacyService.create(actor, { customerName: "Report customer", customerMobile: "9876543210", lines: [{ batchId, quantity: 10 }] });
    expect(sale.totalAmount).toBe("112.00");
    const line = await one("SELECT id FROM pharmacy_sale_lines WHERE sale_id = ?", [sale.id]);
    const label = `${itemName} (${itemCode})`;
    const rowOf = (rows) => rows.find((r) => r.item === label);

    const summaryBefore = await reportRepository.pharmacySummary(campus, today, today);
    const outstandingBefore = (await reportRepository.outstandingRows(campus, today, today)).find((r) => r.number === sale.saleNo);
    expect(outstandingBefore).toMatchObject({ type: "Pharmacy sale", total: "112.00", paid: "0.00" });

    // Return 4: credit = taxable 40.00 + CGST 2.40 + SGST 2.40 = 44.80 exact (the credit note itself is 45.00, rounded).
    const ret = await pharmacySaleReturnService.save(actor, { saleId: sale.id, returnDate: today, reason: "Wrong medicine", lines: [{ saleLineId: Number(line.id), quantity: 4 }], requestId: randomUUID() });
    expect(ret.totalAmount).toBe("45.00");

    // Sold: unchanged by the return (a return is its own row, netted by the report service).
    expect(rowOf(await reportRepository.pharmacyRows(campus, today, today))).toMatchObject({ quantity: 10, gross: "100.00", discount: "0.00", net: "100.00" });
    // Returned: 4 of 10 -> quantity 4, gross 40.00, net 40.00 (the line's share).
    expect(rowOf(await reportRepository.pharmacyReturnRows(campus, today, today))).toMatchObject({ quantity: 4, gross: "40.00", discount: "0.00", net: "40.00" });

    // Summary: the returned figure grew by the EXACT 44.80 (not the rounded 45.00) and by one return; the sale count is unchanged.
    const summaryAfter = await reportRepository.pharmacySummary(campus, today, today);
    expect(paise(summaryAfter.returned) - paise(summaryBefore.returned)).toBe(4480);
    expect(summaryAfter.returnsCount - summaryBefore.returnsCount).toBe(1);
    expect(summaryAfter.count).toBe(summaryBefore.count);
    expect(summaryAfter.total).toBe(summaryBefore.total);

    // Outstanding: the sale now owes 112.00 - 44.80 = 67.20 (nothing paid).
    const outstandingAfter = (await reportRepository.outstandingRows(campus, today, today)).find((r) => r.number === sale.saleNo);
    expect(outstandingAfter).toMatchObject({ type: "Pharmacy sale", total: "67.20", paid: "0.00" });

    // Paying that leaves the sale off the list.
    await pharmacyService.addPayments(actor, sale.id, { payments: [{ mode: "CASH", amount: "67.20" }] });
    expect((await reportRepository.outstandingRows(campus, today, today)).find((r) => r.number === sale.saleNo)).toBeUndefined();
  });
});
