import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({ listItems: vi.fn() }));
vi.mock("@/features/inventory/repositories/stockRepository", () => ({ listStockedBatches: vi.fn() }));
vi.mock("@/features/report/repositories/reportRepository", () => ({
  collectionRows: vi.fn(),
  doctorRows: vi.fn(),
  procedureRows: vi.fn(),
  procedureSummary: vi.fn(),
  pharmacyRows: vi.fn(),
  pharmacyReturnRows: vi.fn(),
  pharmacySummary: vi.fn(),
  outstandingRows: vi.fn(),
  todayCounts: vi.fn(),
}));

const items = await import("@/features/inventory/repositories/masterRepository");
const stock = await import("@/features/inventory/repositories/stockRepository");
const repo = await import("@/features/report/repositories/reportRepository");
const { auditService } = await import("@/services/auditService");
const { reportService } = await import("@/features/report/services/reportService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays } = await import("@/features/inventory/rules/stock-rules");

const today = todayInClinic();
const reader = makeActor({ permissions: ["RPT.ACCESS", "RPT.VIEW"] });
const exporter = makeActor({ permissions: ["RPT.ACCESS", "RPT.VIEW", "RPT.EXPORT"] });
const onlyExport = makeActor({ permissions: ["RPT.EXPORT"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.collectionRows.mockResolvedValue([]);
  repo.doctorRows.mockResolvedValue([]);
  repo.procedureRows.mockResolvedValue([]);
  repo.procedureSummary.mockResolvedValue({ count: 0, cancelled: 0, total: "0.00", billDiscount: "0.00" });
  repo.pharmacyRows.mockResolvedValue([]);
  repo.pharmacyReturnRows.mockResolvedValue([]);
  repo.pharmacySummary.mockResolvedValue({ count: 0, cancelled: 0, total: "0.00", billDiscount: "0.00", returned: "0.00", returnsCount: 0 });
  repo.outstandingRows.mockResolvedValue([]);
  repo.todayCounts.mockResolvedValue({ visits: 0, completed: 0, waiting: 0, inProgress: 0 });
  items.listItems.mockResolvedValue([]);
  stock.listStockedBatches.mockResolvedValue([]);
});

authorizationCases({ name: "reportService.run", right: "RPT.VIEW", call: (a) => reportService.run(a, "collection", {}), untouched: () => expect(repo.collectionRows).not.toHaveBeenCalled() });
authorizationCases({ name: "reportService.dashboard", right: "RPT.VIEW", call: (a) => reportService.dashboard(a), untouched: () => expect(repo.todayCounts).not.toHaveBeenCalled() });
authorizationCases({ name: "reportService.exportCsv", right: "RPT.EXPORT", call: (a) => { const mine = a?.permissions.get(a.activeCampusId); if (mine?.has("RPT.EXPORT")) mine.add("RPT.VIEW"); return reportService.exportCsv(a, "collection", {}); } /* export also needs the view right (tested below) */, untouched: () => expect(repo.collectionRows).not.toHaveBeenCalled() });

describe("run", () => {
  it("refuses an unknown report and a range that is wrong or too long, before touching the database", async () => {
    await expect(reportService.run(reader, "nope", {})).rejects.toMatchObject({ code: "REPORT_NOT_FOUND", status: 404 });
    await expect(reportService.run(reader, "collection", { from: "2026-11-10", to: "2026-11-01" })).rejects.toThrow(/after the end/);
    await expect(reportService.run(reader, "collection", { from: "2020-01-01", to: "2026-11-01" })).rejects.toThrow(/at most/);
    expect(repo.collectionRows).not.toHaveBeenCalled();
  });

  it("reports for this campus only and the range asked for", async () => {
    await reportService.run(reader, "doctors", { from: "2026-11-01", to: "2026-11-15" });
    expect(repo.doctorRows).toHaveBeenCalledWith(1, "2026-11-01", "2026-11-15");
  });

  it("works out the collection report: rows, totals and tiles", async () => {
    repo.collectionRows.mockResolvedValue([
      { day: "2026-11-29", source: "CONSULTATION", mode: "CASH", received: "300.00", refunded: "50.00" },
      { day: "2026-11-29", source: "PHARMACY", mode: "UPI", received: "120.25", refunded: "0.00" },
    ]);
    const r = await reportService.run(reader, "collection", { from: "2026-11-29", to: "2026-11-29" });
    expect(r.rows).toHaveLength(2);
    expect(r.totals).toMatchObject({ cash: "250.00", upi: "120.25", received: "420.25", refunded: "50.00", net: "370.25" });
    expect(r.tiles[0]).toMatchObject({ label: "Net collection", value: "370.25", type: "money" });
  });

  it("adds the money of the procedure report and shows cancelled bills and whole-bill discounts apart", async () => {
    repo.procedureRows.mockResolvedValue([
      { procedure: "ECG (ECG)", category: "Procedures / Cardiology", quantity: 3, gross: "750.00", discount: "75.00", net: "675.00" },
      { procedure: "Dressing (DRESS)", category: "Procedures / Nursing", quantity: 2, gross: "600.00", discount: "0.00", net: "600.00" },
    ]);
    repo.procedureSummary.mockResolvedValue({ count: 4, cancelled: 1, total: "1200.00", billDiscount: "75.00" });
    const r = await reportService.run(reader, "procedures", { from: "2026-11-01", to: "2026-11-29" });
    expect(r.totals).toEqual({ quantity: "5", gross: "1350.00", discount: "75.00", net: "1275.00" });
    expect(r.tiles.map((t) => [t.label, t.value])).toEqual([["Bills", 4], ["Bills cancelled", 1], ["Billed (net of line discounts)", "1275.00"], ["Whole-bill discounts", "75.00"]]);
  });

  it("nets the pharmacy report of returns made in the range, including a medicine only returned and a sale from an earlier range", async () => {
    repo.pharmacyRows.mockResolvedValue([
      { itemId: 1, item: "Paracetamol (PARA)", category: "Tablets", quantity: 10, gross: "100.00", discount: "10.00", net: "90.00" },
      { itemId: 2, item: "Cough syrup (SYR)", category: "Syrups", quantity: 2, gross: "80.00", discount: "0.00", net: "80.00" },
    ]);
    repo.pharmacyReturnRows.mockResolvedValue([
      { itemId: 1, item: "Paracetamol (PARA)", category: "Tablets", quantity: 4, gross: "40.00", discount: "4.00", net: "36.00" },
      { itemId: 3, item: "Aspirin (ASP)", category: "Tablets", quantity: 1, gross: "12.50", discount: "0.00", net: "12.50" }, // sold before the range, returned in it
    ]);
    // Test data: summary.returned (52.50) is the exact credit of the return lines (tax included); the rows are on the report's own basis, before tax
    // (36.00 + 12.50 = 48.50, the "returned" total below). The two figures are different bases and are not expected to match.
    repo.pharmacySummary.mockResolvedValue({ count: 3, cancelled: 0, total: "200.00", billDiscount: "5.00", returned: "52.50", returnsCount: 2 });
    const r = await reportService.run(reader, "pharmacy", { from: "2026-11-01", to: "2026-11-29" });
    expect(repo.pharmacyReturnRows).toHaveBeenCalledWith(1, "2026-11-01", "2026-11-29");
    expect(r.rows.map((x) => [x.item, x.quantity, x.net, x.returnedQuantity, x.returned, x.netOfReturns])).toEqual([
      ["Cough syrup (SYR)", 2, "80.00", 0, "0.00", "80.00"],
      ["Paracetamol (PARA)", 10, "90.00", 4, "36.00", "54.00"],
      ["Aspirin (ASP)", 0, "0.00", 1, "12.50", "-12.50"],
    ]);
    expect(r.totals).toMatchObject({ quantity: "12", net: "170.00", returnedQuantity: "5", returned: "48.50", netOfReturns: "121.50" });
    expect(r.tiles.map((t) => [t.label, t.value])).toContainEqual(["Net of returns", "121.50"]);
  });

  it("merges a returned medicine into its sold row by item id even when it was renamed in between", async () => {
    repo.pharmacyRows.mockResolvedValue([{ itemId: 1, item: "Paracetamol 500 (PARA)", category: "Tablets", quantity: 10, gross: "100.00", discount: "0.00", net: "100.00" }]);
    repo.pharmacyReturnRows.mockResolvedValue([{ itemId: 1, item: "Paracetamol (PARA)", category: "Tablets", quantity: 2, gross: "20.00", discount: "0.00", net: "20.00" }]);
    const r = await reportService.run(reader, "pharmacy", { from: "2026-11-01", to: "2026-11-29" });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ item: "Paracetamol 500 (PARA)", quantity: 10, returnedQuantity: 2, returned: "20.00", netOfReturns: "80.00" });
  });

  it("lists outstanding documents oldest first with their balance and days open, defaulting to the last 90 days", async () => {
    repo.outstandingRows.mockResolvedValue([
      { type: "Procedure bill", number: "IN2", day: addDays(today, -2), party: "Ravi", total: "500.00", paid: "200.00" },
      { type: "Pharmacy sale", number: "PS1", day: addDays(today, -10), party: "Counter customer", total: "40.00", paid: "0.00" },
    ]);
    const r = await reportService.run(reader, "outstanding", {});
    expect(repo.outstandingRows).toHaveBeenCalledWith(1, addDays(today, -90), today);
    expect(r.rows.map((x) => [x.number, x.balance, x.age])).toEqual([["PS1", "40.00", 10], ["IN2", "300.00", 2]]);
    expect(r.totals).toMatchObject({ total: "540.00", paid: "200.00", balance: "340.00" });
  });

  it("values stock at cost and at MRP, item by item, leaving out items with no stock", async () => {
    items.listItems.mockResolvedValue([
      { id: 1, code: "PARA", name: "Paracetamol", categoryName: "Tablets" },
      { id: 2, code: "GAUZE", name: "Gauze", categoryName: "Consumables" },
    ]);
    stock.listStockedBatches.mockResolvedValue([
      { id: 9, itemId: 1, departmentId: 2, qtyOnHand: 100, unitCost: "2.50", mrp: "4.00" },
      { id: 10, itemId: 1, departmentId: 2, qtyOnHand: 10, unitCost: "3.00", mrp: "4.50" },
    ]);
    const r = await reportService.run(reader, "stock-value", {});
    expect(stock.listStockedBatches).toHaveBeenCalledWith(1, {});
    expect(r.rows).toEqual([{ item: "Paracetamol (PARA)", category: "Tablets", batches: 2, quantity: 110, costValue: "280.00", mrpValue: "445.00" }]);
    expect(r.from).toBeNull();
  });

  it("adds every store's stock and counts a batch held in two stores once", async () => {
    items.listItems.mockResolvedValue([{ id: 1, code: "PARA", name: "Paracetamol", categoryName: "Tablets" }]);
    stock.listStockedBatches.mockResolvedValue([
      { id: 9, itemId: 1, departmentId: 2, qtyOnHand: 100, unitCost: "2.50", mrp: "4.00" },
      { id: 9, itemId: 1, departmentId: 4, qtyOnHand: 5, unitCost: "2.50", mrp: "4.00" },
    ]);
    const r = await reportService.run(reader, "stock-value", {});
    expect(r.rows).toEqual([{ item: "Paracetamol (PARA)", category: "Tablets", batches: 1, quantity: 105, costValue: "262.50", mrpValue: "420.00" }]);
  });
});

describe("exportCsv", () => {
  it("returns a CSV named after the report and the range, and audits the download without any report data", async () => {
    repo.doctorRows.mockResolvedValue([{ doctor: "Dr. A", visits: 3, newPatients: 1, revisits: 2, consulted: 3, cancelled: 0, fees: "900.00" }]);
    const file = await reportService.exportCsv(exporter, "doctors", { from: "2026-11-01", to: "2026-11-29" });
    expect(file.filename).toBe("doctor-wise-visits_2026-11-01_2026-11-29.csv");
    expect(file.body).toContain("Doctor,Visits,New patients");
    expect(file.body).toContain("Dr. A,3,1,2,3,0,900.00");
    const entry = auditService.recordSafe.mock.calls.at(-1)[0];
    expect(entry).toMatchObject({ eventType: "REPORT_EXPORTED", newValues: { report: "doctors", from: "2026-11-01", to: "2026-11-29", rowCount: 1 } });
    expect(JSON.stringify(entry)).not.toContain("Dr. A");
  });

  it("needs the view right as well as the export right", async () => {
    await expect(reportService.exportCsv(onlyExport, "doctors", {})).rejects.toMatchObject({ status: 403 });
  });
});

describe("dashboard", () => {
  it("gives today's figures, a seven-day trend with every day present, and the stock watch list", async () => {
    repo.todayCounts.mockResolvedValue({ visits: 10, completed: 4, waiting: 6, inProgress: 2 });
    repo.collectionRows.mockResolvedValue([
      { day: today, source: "CONSULTATION", mode: "CASH", received: "300.00", refunded: "0.00" },
      { day: addDays(today, -3), source: "PHARMACY", mode: "UPI", received: "100.00", refunded: "20.00" },
    ]);
    repo.procedureSummary.mockResolvedValue({ count: 2, cancelled: 0, total: "700.00", billDiscount: "0.00" });
    repo.outstandingRows.mockResolvedValue([{ day: today, number: "IN1", total: "500.00", paid: "200.00" }]);
    items.listItems.mockResolvedValue([{ id: 1, isActive: true, reorderLevel: 200 }, { id: 2, isActive: true, reorderLevel: 0 }]);
    stock.listStockedBatches.mockResolvedValue([
      { id: 9, itemId: 1, departmentId: 2, qtyOnHand: 30, unitCost: "2.00", mrp: "3.00", expiryDate: addDays(today, 10) },
      { id: 9, itemId: 1, departmentId: 4, qtyOnHand: 20, unitCost: "2.00", mrp: "3.00", expiryDate: addDays(today, 10) }, // the same batch in a second store
      { id: 11, itemId: 2, departmentId: 2, qtyOnHand: 5, unitCost: "10.00", mrp: "12.00", expiryDate: addDays(today, -1) },
    ]);
    const d = await reportService.dashboard(reader);
    expect(stock.listStockedBatches).toHaveBeenCalledWith(1, {});
    expect(d.visits).toEqual({ total: 10, completed: 4, inProgress: 2, waiting: 4 });
    expect(d.collection).toMatchObject({ net: "300.00", cash: "300.00" });
    expect(d.trend).toHaveLength(7);
    expect(d.trend.at(-1)).toMatchObject({ day: today, net: 300 });
    expect(d.trend.find((t) => t.day === addDays(today, -3)).net).toBe(80);
    expect(d.trend.find((t) => t.day === addDays(today, -1)).net).toBe(0);
    expect(d.outstanding).toEqual({ count: 1, balance: "300.00", days: 90 });
    expect(d.stock).toEqual({ lowItems: 1, nearExpiry: 1, expired: 1, costValue: "150.00" });
    expect(d.procedures).toEqual({ count: 2, total: "700.00" });
  });

  it("shows the day's pharmacy sales less the credit given back by returns made today", async () => {
    repo.pharmacySummary.mockResolvedValue({ count: 3, cancelled: 0, total: "500.00", billDiscount: "0.00", returned: "118.50", returnsCount: 1 });
    const d = await reportService.dashboard(reader);
    expect(d.pharmacy).toEqual({ count: 3, total: "381.50", returned: "118.50" });
  });
});
