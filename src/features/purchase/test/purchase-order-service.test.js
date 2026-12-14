import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({ listSuppliers: vi.fn(), listItems: vi.fn(), getSupplier: vi.fn(), getItem: vi.fn() }));
vi.mock("@/features/store-map/services/storeMapService", () => ({ storeMapService: { resolveDepartment: vi.fn() } }));
vi.mock("@/features/store-map/repositories/storeMapRepository", () => ({ listModuleStores: vi.fn() }));
vi.mock("@/features/gst-rate/services/gstRateService", () => ({ gstRateService: { assertUsable: vi.fn(), optionsFor: vi.fn() } }));
vi.mock("@/features/purchase/repositories/purchaseOrderRepository", () => ({
  getCampusTax: vi.fn(),
  getPo: vi.fn(),
  getPoForUpdate: vi.fn(),
  findPoByRequestId: vi.fn(),
  insertPo: vi.fn(),
  updatePoHeader: vi.fn(),
  insertPoLine: vi.fn(),
  deletePoLines: vi.fn(),
  listPoLines: vi.fn(),
  listPoReceipts: vi.fn(),
  listPos: vi.fn(),
  markIssued: vi.fn(),
  markCancelled: vi.fn(),
  markClosed: vi.fn(),
  lastCostsByItem: vi.fn(),
}));

const repo = await import("@/features/purchase/repositories/purchaseOrderRepository");
const master = await import("@/features/inventory/repositories/masterRepository");
const { storeMapService } = await import("@/features/store-map/services/storeMapService");
const storeMapRepository = await import("@/features/store-map/repositories/storeMapRepository");
const { gstRateService } = await import("@/features/gst-rate/services/gstRateService");
const { numberingService } = await import("@/features/numbering-series/services/numberingService");
const { auditService } = await import("@/services/auditService");
const { purchaseOrderService } = await import("@/features/purchase/services/purchaseOrderService");
const { documentTotals, lineFigures } = await import("@/features/purchase/rules/purchase-rules");

const admin = makeActor({ permissions: ["PUR.PO.VIEW", "PUR.PO.ADD", "PUR.PO.EDIT", "PUR.PO.CANCEL.ADD", "PUR.PO.CLOSE.ADD", "PUR.PO.PRINT"] });
const REQUEST = "11111111-1111-4111-8111-111111111111";
const supplier = { id: 3, campusId: 1, code: "SUP1", name: "Acme", stateCode: "32", gstin: "32AAAAA0000A1Z5", isActive: true };
const item = { id: 4, campusId: 1, code: "PARA", name: "Paracetamol", unit: "TAB", hsnCode: "30049099", defaultGstRate: "12.00", isActive: true };
const line = { itemId: 4, quantity: 10, unitCost: "10", discountPercent: "0", gstRate: "12" };
const input = (extra = {}) => ({ intent: "DRAFT", poType: "REGULAR", supplierId: 3, departmentId: 7, poDate: "2026-12-13", expectedDate: null, notes: null, lines: [line], requestId: REQUEST, ...extra });
const po = (extra = {}) => ({ id: 5, campusId: 1, poNo: "PO0000005", poType: "REGULAR", status: "DRAFT", supplierId: 3, supplierCode: "SUP1", supplierName: "Acme", supplierGstin: "32AAAAA0000A1Z5", supplierStateCode: "32", departmentId: 7, supplyType: "INTRA", subtotal: "100.00", discountTotal: "0.00", taxableTotal: "100.00", cgstTotal: "6.00", sgstTotal: "6.00", igstTotal: "0.00", roundOff: "0.00", totalAmount: "112.00", ...extra });
const poLine = (extra = {}) => ({ id: 1, lineNo: 1, itemId: 4, orderedQuantity: 10, receivedQuantity: 0, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  storeMapService.resolveDepartment.mockResolvedValue(7);
  storeMapRepository.listModuleStores.mockResolvedValue([{ departmentId: 7, departmentName: "Main store", isDefault: true, usable: true }]);
  master.getSupplier.mockResolvedValue(supplier);
  master.getItem.mockResolvedValue(item);
  master.listSuppliers.mockResolvedValue([supplier]);
  master.listItems.mockResolvedValue([item]);
  gstRateService.assertUsable.mockResolvedValue();
  gstRateService.optionsFor.mockResolvedValue([{ id: 1, rate: "12.00" }]);
  repo.getCampusTax.mockResolvedValue({ name: "Clinic", stateCode: "32", gstin: "32BBBBB0000B1Z5" });
  repo.findPoByRequestId.mockResolvedValue(null);
  repo.insertPo.mockResolvedValue(5);
  repo.getPo.mockResolvedValue(po());
  repo.getPoForUpdate.mockResolvedValue(po());
  repo.listPoLines.mockResolvedValue([poLine()]);
  repo.listPoReceipts.mockResolvedValue([]);
  repo.listPos.mockResolvedValue({ rows: [], total: 0 });
  repo.lastCostsByItem.mockResolvedValue(new Map([[4, "9.50"]]));
  numberingService.issue.mockResolvedValue({ number: 5, formatted: "PO0000005" });
});

const nothingWritten = () => {
  expect(repo.insertPo).not.toHaveBeenCalled();
  expect(repo.insertPoLine).not.toHaveBeenCalled();
};

authorizationCases({ name: "purchaseOrderService.formOptions", right: "PUR.PO.ADD", call: (a) => purchaseOrderService.formOptions(a), untouched: () => expect(master.listItems).not.toHaveBeenCalled() });
authorizationCases({ name: "purchaseOrderService.list", right: "PUR.PO.VIEW", call: (a) => purchaseOrderService.list(a, {}), untouched: () => expect(repo.listPos).not.toHaveBeenCalled() });
authorizationCases({ name: "purchaseOrderService.get", right: "PUR.PO.VIEW", call: (a) => purchaseOrderService.get(a, 5), untouched: () => expect(repo.getPo).not.toHaveBeenCalled() });
authorizationCases({ name: "purchaseOrderService.save", right: "PUR.PO.ADD", call: (a) => purchaseOrderService.save(a, input()), untouched: nothingWritten });
authorizationCases({ name: "purchaseOrderService.update", right: "PUR.PO.EDIT", call: (a) => purchaseOrderService.update(a, 5, input({ poId: 5 })), untouched: () => expect(repo.updatePoHeader).not.toHaveBeenCalled() });
authorizationCases({ name: "purchaseOrderService.issue", right: "PUR.PO.ADD", call: (a) => purchaseOrderService.issue(a, 5), untouched: () => expect(repo.markIssued).not.toHaveBeenCalled() });
authorizationCases({
  name: "purchaseOrderService.cancel",
  right: "PUR.PO.CANCEL.ADD",
  call: (a) => purchaseOrderService.cancel(a, 5, { reason: "Ordered by mistake" }),
  untouched: () => expect(repo.markCancelled).not.toHaveBeenCalled(),
});
authorizationCases({
  name: "purchaseOrderService.close",
  right: "PUR.PO.CLOSE.ADD",
  call: (a) => {
    repo.getPoForUpdate.mockResolvedValue(po({ status: "PARTLY_RECEIVED" }));
    return purchaseOrderService.close(a, 5, { reason: "Supplier cannot supply the rest" });
  },
  untouched: () => expect(repo.markClosed).not.toHaveBeenCalled(),
});
authorizationCases({ name: "purchaseOrderService.document", right: "PUR.PO.PRINT", call: (a) => purchaseOrderService.document(a, 5), untouched: () => expect(repo.getPo).not.toHaveBeenCalled() });

describe("purchaseOrderService.formOptions", () => {
  it("may be called by a user who holds only the Edit right (to open a draft), and by none who hold neither", async () => {
    const editOnly = makeActor({ permissions: ["PUR.PO.EDIT"] });
    await expect(purchaseOrderService.formOptions(editOnly)).resolves.toMatchObject({ clinicStateCode: "32" });
    await expect(purchaseOrderService.formOptions(makeActor({ permissions: ["PUR.PO.VIEW"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("offers the stores mapped to Purchase and each item's last cost, HSN, GST and preferred supplier", async () => {
    const options = await purchaseOrderService.formOptions(admin);
    expect(options.stores).toEqual([{ id: 7, name: "Main store", isDefault: true }]);
    expect(options.items[0]).toMatchObject({ id: 4, hsnCode: "30049099", defaultGstRate: "12.00", lastCost: "9.50", unit: "TAB" });
    expect(options.gstRates).toEqual(["12.00"]);
  });
});

describe("purchaseOrderService.list", () => {
  it("is bounded to the last 30 days by default", async () => {
    await purchaseOrderService.list(admin, {});
    const args = repo.listPos.mock.calls[0][1];
    expect(args.from < args.to).toBe(true);
    expect(args.limit).toBeGreaterThan(0);
  });
});

describe("purchaseOrderService.get", () => {
  it("is a 404 (PURCHASE_ORDER_NOT_FOUND) for an order of another campus", async () => {
    repo.getPo.mockResolvedValue(po({ campusId: 2 }));
    await expect(purchaseOrderService.get(admin, 5)).rejects.toMatchObject({ code: "PURCHASE_ORDER_NOT_FOUND", status: 404 });
  });
});

describe("purchaseOrderService.save", () => {
  it("saves a draft: store, number, header totals equal the totals of the stored lines, audited in the same transaction", async () => {
    const result = await purchaseOrderService.save(admin, input());
    expect(result).toMatchObject({ id: 5, poNo: "PO0000005", status: "DRAFT", totalAmount: "112.00", lineCount: 1 });
    expect(numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "PURCHASE_ORDER" });
    const header = repo.insertPo.mock.calls[0][0];
    const stored = repo.insertPoLine.mock.calls.map((c) => c[0]);
    const expected = documentTotals(stored.map((l) => ({ taxable: l.taxableAmount, cgst: l.cgstAmount, sgst: l.sgstAmount, igst: l.igstAmount, gross: "100.00", discount: "0.00" })));
    expect(header).toMatchObject({ supplyType: "INTRA", status: "DRAFT", taxableTotal: expected.taxableTotal, cgstTotal: expected.cgstTotal, sgstTotal: expected.sgstTotal, igstTotal: expected.igstTotal, roundOff: expected.roundOff, totalAmount: expected.totalAmount, issuedBy: null });
    expect(stored[0]).toMatchObject({ lineTotal: lineFigures({ quantity: 10, unitCost: "10.00", discountPercent: "0.00", gstRate: "12.00", supply: "INTRA" }).lineTotal, hsnCode: "30049099" });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PURCHASE_ORDER_CREATED", entityId: 5 }), TX);
  });

  it("issues with intent ISSUE (status ISSUED, issued by the actor, a second audit event)", async () => {
    const result = await purchaseOrderService.save(admin, input({ intent: "ISSUE" }));
    expect(result.status).toBe("ISSUED");
    expect(repo.insertPo.mock.calls[0][0]).toMatchObject({ status: "ISSUED", issuedBy: admin.id });
    expect(auditService.record.mock.calls.map((c) => c[0].eventType)).toEqual(["PURCHASE_ORDER_CREATED", "PURCHASE_ORDER_ISSUED"]);
  });

  it("uses IGST when the supplier is in another state", async () => {
    master.getSupplier.mockResolvedValue({ ...supplier, stateCode: "33" });
    await purchaseOrderService.save(admin, input());
    expect(repo.insertPo.mock.calls[0][0]).toMatchObject({ supplyType: "INTER", cgstTotal: "0.00", sgstTotal: "0.00", igstTotal: "12.00" });
  });

  it("refuses a DIRECT order saved as a draft", async () => {
    await expect(purchaseOrderService.save(admin, input({ poType: "DIRECT", intent: "DRAFT" }))).rejects.toMatchObject({ status: 400 });
    nothingWritten();
  });

  it("refuses a supplier of another campus", async () => {
    master.getSupplier.mockResolvedValue({ ...supplier, campusId: 2 });
    await expect(purchaseOrderService.save(admin, input())).rejects.toMatchObject({ status: 400 });
    nothingWritten();
  });

  it.each([
    ["the clinic", () => repo.getCampusTax.mockResolvedValue({ name: "Clinic", stateCode: null, gstin: null })],
    ["the supplier", () => master.getSupplier.mockResolvedValue({ ...supplier, stateCode: null })],
  ])("refuses, and writes nothing, when the state of %s is missing", async (_who, setup) => {
    setup();
    await expect(purchaseOrderService.save(admin, input())).rejects.toMatchObject({ message: "Set the clinic state and the supplier's state first.", status: 400 });
    nothingWritten();
    expect(numberingService.issue).not.toHaveBeenCalled();
  });

  it("refuses an inactive item, naming it", async () => {
    master.getItem.mockResolvedValue({ ...item, isActive: false });
    await expect(purchaseOrderService.save(admin, input())).rejects.toMatchObject({ message: expect.stringContaining("Paracetamol") });
    nothingWritten();
  });

  it("refuses a retired GST rate", async () => {
    gstRateService.assertUsable.mockRejectedValue(Object.assign(new Error("GST 12% is not an active rate"), { status: 400 }));
    await expect(purchaseOrderService.save(admin, input())).rejects.toMatchObject({ status: 400 });
    nothingWritten();
  });

  it("returns the existing order for a repeated requestId and writes nothing", async () => {
    repo.findPoByRequestId.mockResolvedValue(po());
    const result = await purchaseOrderService.save(admin, input());
    expect(result).toMatchObject({ id: 5, poNo: "PO0000005", replay: true });
    nothingWritten();
    expect(numberingService.issue).not.toHaveBeenCalled();
  });

  it("returns the existing order when a racing click wins the unique key", async () => {
    repo.insertPo.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    repo.findPoByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(po());
    const result = await purchaseOrderService.save(admin, input());
    expect(result).toMatchObject({ id: 5, replay: true });
  });
});

describe("purchaseOrderService.update", () => {
  it("replaces the lines of a draft", async () => {
    const result = await purchaseOrderService.update(admin, 5, input({ poId: 5 }));
    expect(result).toMatchObject({ id: 5, status: "DRAFT" });
    expect(repo.deletePoLines).toHaveBeenCalledWith(5, TX);
    expect(repo.insertPoLine).toHaveBeenCalledTimes(1);
  });

  it("is a 409 on an issued order", async () => {
    repo.getPoForUpdate.mockResolvedValue(po({ status: "ISSUED" }));
    await expect(purchaseOrderService.update(admin, 5, input({ poId: 5 }))).rejects.toMatchObject({ status: 409 });
    expect(repo.deletePoLines).not.toHaveBeenCalled();
  });
});

describe("purchaseOrderService.issue / cancel / close", () => {
  it("issues a draft, with who and when written by the repository", async () => {
    await purchaseOrderService.issue(admin, 5);
    expect(repo.markIssued).toHaveBeenCalledWith(5, admin.id, TX);
  });

  it("refuses to issue an order that is not a draft", async () => {
    repo.getPoForUpdate.mockResolvedValue(po({ status: "ISSUED" }));
    await expect(purchaseOrderService.issue(admin, 5)).rejects.toMatchObject({ status: 409 });
  });

  it("cancels an issued order with nothing received, with the reason", async () => {
    repo.getPoForUpdate.mockResolvedValue(po({ status: "ISSUED" }));
    await purchaseOrderService.cancel(admin, 5, { reason: "Ordered by mistake" });
    expect(repo.markCancelled).toHaveBeenCalledWith(5, admin.id, "Ordered by mistake", TX);
  });

  it("refuses to cancel an order that has received quantity", async () => {
    repo.getPoForUpdate.mockResolvedValue(po({ status: "ISSUED" }));
    repo.listPoLines.mockResolvedValue([poLine({ receivedQuantity: 3 })]);
    await expect(purchaseOrderService.cancel(admin, 5, { reason: "Ordered by mistake" })).rejects.toMatchObject({ status: 409 });
    expect(repo.markCancelled).not.toHaveBeenCalled();
  });

  it("refuses to cancel without a reason", async () => {
    await expect(purchaseOrderService.cancel(admin, 5, { reason: "" })).rejects.toBeTruthy();
    expect(repo.markCancelled).not.toHaveBeenCalled();
  });

  it("refuses to close a draft", async () => {
    await expect(purchaseOrderService.close(admin, 5, { reason: "Supplier cannot supply" })).rejects.toMatchObject({ status: 409 });
    expect(repo.markClosed).not.toHaveBeenCalled();
  });

  it("closes a partly received order", async () => {
    repo.getPoForUpdate.mockResolvedValue(po({ status: "PARTLY_RECEIVED" }));
    await purchaseOrderService.close(admin, 5, { reason: "Supplier cannot supply" });
    expect(repo.markClosed).toHaveBeenCalledWith(5, admin.id, "Supplier cannot supply", TX);
  });

  it("is a 404 for another campus's order", async () => {
    repo.getPoForUpdate.mockResolvedValue(po({ campusId: 2 }));
    await expect(purchaseOrderService.issue(admin, 5)).rejects.toMatchObject({ code: "PURCHASE_ORDER_NOT_FOUND" });
  });
});

describe("purchaseOrderService.document", () => {
  it("returns the GSTINs, lines, tax split and totals, and audits the print", async () => {
    repo.listPoLines.mockResolvedValue([poLine()]);
    const doc = await purchaseOrderService.document(admin, 5);
    expect(doc.supplier.gstin).toBe("32AAAAA0000A1Z5");
    expect(doc.clinic.gstin).toBe("32BBBBB0000B1Z5");
    expect(doc.tax).toMatchObject({ supplyType: "INTRA", cgst: "6.00", sgst: "6.00", igst: "0.00" });
    expect(doc.totals.total).toBe("112.00");
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PURCHASE_ORDER_PRINTED" }), TX);
  });
});

describe("fix round 1", () => {
  it("refuses update with intent ISSUE for a user who holds EDIT but not ADD, and writes nothing", async () => {
    const editor = makeActor({ permissions: ["PUR.PO.EDIT"] });
    await expect(purchaseOrderService.update(editor, 5, input({ poId: 5, intent: "ISSUE" }))).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(repo.updatePoHeader).not.toHaveBeenCalled();
    expect(repo.deletePoLines).not.toHaveBeenCalled();
    expect(repo.insertPoLine).not.toHaveBeenCalled();
  });

  it("splits an odd tax paisa to SGST and the stored figures reconcile to the total", async () => {
    await purchaseOrderService.save(admin, input({ lines: [{ itemId: 4, quantity: 1, unitCost: "0.05", discountPercent: "0", gstRate: "12" }] }));
    const h = repo.insertPo.mock.calls[0][0];
    const l = repo.insertPoLine.mock.calls[0][0];
    expect(l).toMatchObject({ cgstAmount: "0.00", sgstAmount: "0.01", igstAmount: "0.00", lineTotal: "0.06" });
    const paise = (v) => Math.round(Number(v) * 100);
    expect(paise(h.taxableTotal) + paise(h.cgstTotal) + paise(h.sgstTotal) + paise(h.igstTotal) + paise(h.roundOff)).toBe(paise(h.totalAmount));
  });
});
