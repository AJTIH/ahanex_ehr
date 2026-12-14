import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/mysql", () => ({ db: {} }));

const repo = await import("@/features/pharmacy/repositories/pharmacySaleReturnRepository");
const { PAGE_SIZE } = await import("@/features/pharmacy/constants/pharmacy-constants");

// SQL shape only: the lock clauses, the bounds and the mapping. The behaviour under real locks is in the integration tests.
const conn = (...results) => {
  const execute = vi.fn();
  for (const r of results) execute.mockResolvedValueOnce(r);
  return { execute };
};
const sqlOf = (c, i = 0) => c.execute.mock.calls[i][0].replace(/\s+/g, " ");
const paramsOf = (c, i = 0) => c.execute.mock.calls[i][1];

describe("pharmacySaleReturnRepository: locks", () => {
  it("lockSale takes the sale row by primary key FOR UPDATE, campus-scoped, and says whether it exists", async () => {
    const c = conn([[{ id: 5 }]]);
    expect(await repo.lockSale(c, 5, 1)).toBe(true);
    expect(sqlOf(c)).toMatch(/FROM pharmacy_sales WHERE id = \? AND campus_id = \? FOR UPDATE$/);
    expect(paramsOf(c)).toEqual([5, 1]);
    expect(await repo.lockSale(conn([[]]), 6, 1)).toBe(false);
  });

  it("sumReturnedBySaleLine is a FOR SHARE read, returns exact text, and fills zeros for lines with no return", async () => {
    const c = conn([[{ sale_line_id: 11, quantity: "3", taxable: "10.50", cgst: "0.63", sgst: "0.63" }]]);
    const sums = await repo.sumReturnedBySaleLine(c, 7, [11, 12]);
    expect(sqlOf(c)).toMatch(/GROUP BY rl\.sale_line_id FOR SHARE$/);
    expect(paramsOf(c)).toEqual([7]);
    expect(sums.get(11)).toEqual({ quantity: 3, taxable: "10.50", cgst: "0.63", sgst: "0.63" });
    expect(sums.get(12)).toEqual({ quantity: 0, taxable: "0.00", cgst: "0.00", sgst: "0.00" });
  });

  it("the locking sum and the writes refuse to run without the transaction's connection", async () => {
    await expect(repo.sumReturnedBySaleLine(undefined, 7)).rejects.toThrow(/needs a connection/);
    await expect(repo.lockSale(undefined, 7, 1)).rejects.toThrow(/needs a connection/);
    await expect(repo.insertReturn(undefined, {})).rejects.toThrow(/needs a connection/);
  });

  it("sumReturnsCreditedForSale sums exact line totals, without a lock", async () => {
    const c = conn([[{ credited: "123.45" }]]);
    expect(await repo.sumReturnsCreditedForSale(c, 7)).toBe("123.45");
    expect(sqlOf(c)).toMatch(/SUM\(rl\.line_total\)/);
    expect(sqlOf(c)).not.toMatch(/FOR (SHARE|UPDATE)/);
    expect(paramsOf(c)).toEqual([7]);
  });
});

describe("pharmacySaleReturnRepository: sale reads", () => {
  it("getSaleForReturn is campus-scoped, limited to one row, and maps the store, status and money as text", async () => {
    const row = { id: 7, campus_id: 1, department_id: 3, sale_no: "PS1", sale_date: "2026-12-01", sale_type: "COUNTER", patient_id: null, uhid: null, party_name: null, status: "ACTIVE", total_amount: "100.00", cgst_total: "2.50", sgst_total: "2.50", created_at: new Date("2026-12-01T05:00:00Z"), paid_amount: "100.00", refunded_amount: "0.00" };
    const c = conn([[row]]);
    expect(await repo.getSaleForReturn(c, 7, 1)).toMatchObject({ id: 7, departmentId: 3, status: "ACTIVE", totalAmount: "100.00", paidAmount: "100.00", refundedAmount: "0.00", partyName: "Counter customer", saleDate: "2026-12-01" });
    expect(sqlOf(c)).toMatch(/WHERE s\.id = \? AND s\.campus_id = \? LIMIT 1$/);
    expect(paramsOf(c)).toEqual([7, 1]);
    expect(await repo.getSaleForReturn(conn([[]]), 8, 1)).toBeNull();
  });

  it("getSaleLinesForReturn reads every line of the sale in order, bounded, taxable falling back to the net amount", async () => {
    const c = conn([[{ id: 11, line_no: 1, item_id: 4, batch_id: 9, item_code: "P", item_name: "Para", batch_no: "B1", expiry_date: null, quantity: 10, rate: "5.00", net_amount: "50.00", gst_rate: "0.00", taxable_amount: "50.00", cgst_amount: "0.00", sgst_amount: "0.00" }]]);
    const lines = await repo.getSaleLinesForReturn(c, 7);
    expect(sqlOf(c)).toMatch(/COALESCE\(l\.taxable_amount, l\.net_amount\)/);
    expect(sqlOf(c)).toMatch(/ORDER BY l\.line_no LIMIT 200$/);
    expect(lines[0]).toMatchObject({ id: 11, quantity: 10, taxableAmount: "50.00", cgstAmount: "0.00", batchId: 9, expiryDate: null });
  });

  it("listReturnableSales: ACTIVE only, campus-scoped, from the cut-off, newest first, at most 200; q adds an escaped search", async () => {
    const c = conn([[]], [[]]);
    await repo.listReturnableSales(c, 1, { from: "2025-12-13" });
    expect(sqlOf(c)).toMatch(/s\.campus_id = \? AND s\.status = 'ACTIVE' AND s\.sale_date >= \? ORDER BY s\.sale_date DESC, s\.id DESC LIMIT 200$/);
    expect(paramsOf(c)).toEqual([1, "2025-12-13"]);
    await repo.listReturnableSales(c, 1, { from: "2025-12-13", q: "50%_" });
    expect(sqlOf(c, 1)).toMatch(/s\.sale_no LIKE \?/);
    expect(paramsOf(c, 1)).toEqual([1, "2025-12-13", ...Array(6).fill("%50\\%\\_%")]);
  });

  it("the sale reads carry the sum of the lines' taxable + GST (linesTotal), the total when the column is absent", async () => {
    const base = { id: 1, campus_id: 1, department_id: 3, sale_no: "PS1", sale_date: "2026-12-01", sale_type: "COUNTER", patient_id: null, status: "ACTIVE", total_amount: "90.00", cgst_total: "0", sgst_total: "0", paid_amount: "0.00", refunded_amount: "0.00" };
    const c = conn([[{ ...base, lines_total: "100.00" }]]);
    expect((await repo.getSaleForReturn(c, 1, 1)).linesTotal).toBe("100.00");
    expect(sqlOf(c)).toMatch(/AS lines_total/);
    expect((await repo.getSaleForReturn(conn([[base]]), 1, 1)).linesTotal).toBe("90.00");
  });

  it("listReturnableSales marks a sale fully returned when every sold unit is back (and never one with no lines)", async () => {
    const base = { id: 1, campus_id: 1, department_id: 3, sale_no: "PS1", sale_date: "2026-12-01", sale_type: "COUNTER", patient_id: null, status: "ACTIVE", total_amount: "10.00", cgst_total: "0", sgst_total: "0", paid_amount: "10.00", refunded_amount: "0.00" };
    const c = conn([[{ ...base, sold_quantity: "5", returned_quantity: "5" }, { ...base, id: 2, sold_quantity: "5", returned_quantity: "2" }, { ...base, id: 3, sold_quantity: "0", returned_quantity: "0" }]]);
    const rows = await repo.listReturnableSales(c, 1, { from: "2025-12-13" });
    expect(sqlOf(c)).toMatch(/AS sold_quantity/);
    expect(rows.map((r) => [r.fullyReturned, r.soldQuantity, r.returnedQuantity])).toEqual([[true, 5, 5], [false, 5, 2], [false, 0, 0]]);
  });
});

describe("pharmacySaleReturnRepository: writes", () => {
  it("insertReturn writes every column with its parameter, in order, and returns the id as a number", async () => {
    const c = conn([{ insertId: 31 }]);
    const id = await repo.insertReturn(c, { campusId: 1, departmentId: 3, saleId: 7, returnNo: "CN1", returnDate: "2026-12-13", reason: "Wrong", taxableTotal: "10.00", cgstTotal: "0.25", sgstTotal: "0.25", roundOff: "0.50", totalAmount: "11.00", createdBy: 12 });
    expect(id).toBe(31);
    expect(sqlOf(c)).toMatch(/^INSERT INTO pharmacy_sale_returns \(campus_id, department_id, sale_id, return_no, return_date, reason,/);
    expect(paramsOf(c)).toEqual([1, 3, 7, "CN1", "2026-12-13", "Wrong", "10.00", "0.25", "0.25", "0.50", "11.00", null, 12]);
    expect((sqlOf(c).match(/\?/g) ?? []).length).toBe(paramsOf(c).length);
  });

  it("insertReturnLine and insertRefundForReturn match their placeholders to their parameters", async () => {
    const c = conn([{ insertId: 1 }], [{ insertId: 2 }]);
    await repo.insertReturnLine(c, { returnId: 31, lineNo: 1, saleLineId: 11, itemId: 4, batchId: 9, quantity: 2, taxableAmount: "10.00", cgstAmount: "0.25", sgstAmount: "0.25", lineTotal: "10.50" });
    expect(paramsOf(c)).toEqual([31, 1, 11, 4, 9, 2, "10.00", "0.25", "0.25", "10.50"]);
    expect((sqlOf(c).match(/\?/g) ?? []).length).toBe(10);
    expect(await repo.insertRefundForReturn(c, { campusId: 1, saleId: 7, returnId: 31, amount: "11.00", mode: "CASH", refundedBy: 12 })).toBe(2);
    expect(sqlOf(c, 1)).toMatch(/INSERT INTO pharmacy_refunds \(campus_id, sale_id, return_id, amount, mode, reference, refunded_by\)/);
    expect(paramsOf(c, 1)).toEqual([1, 7, 31, "11.00", "CASH", null, 12]);
  });
});

describe("pharmacySaleReturnRepository: return reads", () => {
  const head = { id: 31, campus_id: 1, department_id: 3, department_name: "Pharmacy", sale_id: 7, sale_no: "PS1", sale_date: "2026-12-01", patient_id: 2, uhid: "U1", party_name: "A", return_no: "CN1", return_date: "2026-12-13", reason: "Wrong", taxable_total: "10.00", cgst_total: "0.25", sgst_total: "0.25", round_off: "0.50", total_amount: "11.00", request_id: "r", created_at: new Date("2026-12-13T05:00:00Z"), created_by: 12, created_by_name: "Asha", line_count: 1, refunded_amount: "11.00" };

  it("getReturn is campus-scoped, reads the lines from the sale line snapshots in order, bounded", async () => {
    const c = conn([[head]], [[{ id: 1, line_no: 1, sale_line_id: 11, sale_line_no: 1, item_id: 4, item_code: "P", item_name: "Para", batch_id: 9, batch_no: "B1", expiry_date: "2027-01-31", sold_quantity: 10, gst_rate: "5.00", quantity: 2, taxable_amount: "10.00", cgst_amount: "0.25", sgst_amount: "0.25", line_total: "10.50" }]]);
    const r = await repo.getReturn(c, 31, 1);
    expect(paramsOf(c)).toEqual([31, 1]);
    expect(sqlOf(c)).toMatch(/WHERE t\.id = \? AND t\.campus_id = \? LIMIT 1$/);
    expect(sqlOf(c, 1)).toMatch(/sl\.item_name, .* sl\.batch_no, sl\.expiry_date/);
    expect(sqlOf(c, 1)).toMatch(/ORDER BY rl\.line_no LIMIT 200$/);
    expect(r).toMatchObject({ returnNo: "CN1", totalAmount: "11.00", refundedAmount: "11.00", departmentId: 3 });
    expect(r.lines[0]).toMatchObject({ batchNo: "B1", expiryDate: "2027-01-31", quantity: 2, lineTotal: "10.50", soldQuantity: 10 });
    expect(await repo.getReturn(conn([[]]), 99, 1)).toBeNull();
  });

  it("findReturnByRequestId looks up by campus and request key, one row", async () => {
    const c = conn([[head]]);
    expect((await repo.findReturnByRequestId(c, 1, "r")).id).toBe(31);
    expect(sqlOf(c)).toMatch(/WHERE t\.campus_id = \? AND t\.request_id = \? LIMIT 1$/);
    expect(paramsOf(c)).toEqual([1, "r"]);
  });

  it("listReturns is date-bounded, newest first, one page with a total; q searches number, sale and patient", async () => {
    const c = conn([[{ n: 60 }]], [[head]]);
    const out = await repo.listReturns(c, 1, { from: "2026-11-13", to: "2026-12-13", q: "CN", page: 3 });
    expect(sqlOf(c)).toMatch(/^SELECT COUNT\(\*\) AS n FROM pharmacy_sale_returns t .* t\.return_date BETWEEN \? AND \?/);
    expect(sqlOf(c)).toMatch(/t\.return_no LIKE \? OR s\.sale_no LIKE \? OR p\.uhid LIKE \? OR p\.full_name LIKE \?/);
    expect(sqlOf(c, 1)).toMatch(new RegExp(`ORDER BY t\\.return_date DESC, t\\.id DESC LIMIT ${PAGE_SIZE} OFFSET ${2 * PAGE_SIZE}$`));
    expect(paramsOf(c, 1)).toEqual([1, "2026-11-13", "2026-12-13", ...Array(5).fill("%CN%")]);
    expect(out.total).toBe(60);
    expect(out.rows).toHaveLength(1);
  });
});
