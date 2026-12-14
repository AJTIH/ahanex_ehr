import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/clinic-master/repositories/clinicMasterRepository", () => ({ getRow: vi.fn(), listRows: vi.fn() }));
vi.mock("@/features/gst-rate/repositories/gstRateRepository", () => ({ listRates: vi.fn() }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({
  getItem: vi.fn(),
  findItemByCode: vi.fn(),
  findItemByName: vi.fn(),
  insertItem: vi.fn(),
  updateItem: vi.fn(),
  countBatches: vi.fn(),
  countStockedBatches: vi.fn(),
  getSupplier: vi.fn(),
  listSuppliers: vi.fn(),
  findSupplierByCode: vi.fn(),
  findSupplierByName: vi.fn(),
  insertSupplier: vi.fn(),
  updateSupplier: vi.fn(),
}));

const masters = await import("@/features/inventory/repositories/masterRepository");
const clinicMasters = await import("@/features/clinic-master/repositories/clinicMasterRepository");
const gstRates = await import("@/features/gst-rate/repositories/gstRateRepository");
const { auditService } = await import("@/services/auditService");
const { itemService } = await import("@/features/inventory/services/itemService");
const { supplierService } = await import("@/features/inventory/services/supplierService");

const manager = makeActor({ permissions: ["INV.ITEM.VIEW", "INV.ITEM.ADD", "INV.ITEM.EDIT", "INV.SUPPLIER.VIEW", "INV.SUPPLIER.ADD", "INV.SUPPLIER.EDIT"] });
const rate = (r, extra = {}) => ({ id: Number(r), campusId: 1, rate: r, effectiveFrom: "2017-07-01", effectiveTo: null, isActive: true, ...extra });
const MASTER = [rate("0.00"), rate("5.00"), rate("12.00", { isActive: false }), rate("18.00")];
const supplier = (extra = {}) => ({ id: 4, campusId: 1, code: "MEDCO", name: "MedCo", isActive: true, ...extra });
const existing = (extra = {}) => ({
  id: 7,
  campusId: 1,
  code: "PARA500",
  name: "Paracetamol",
  categoryId: 1,
  unit: "TAB",
  reorderLevel: 0,
  trackExpiry: true,
  hsnCode: null,
  defaultGstRate: "12.00",
  reorderQuantity: 0,
  preferredSupplierId: 4,
  isActive: true,
  ...extra,
});
const newItem = (extra = {}) => ({ code: "AMOX500", name: "Amoxicillin", categoryId: "1", unit: "CAP", reorderLevel: "0", trackExpiry: true, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  clinicMasters.getRow.mockResolvedValue({ id: 1, campus_id: 1, is_active: 1 });
  gstRates.listRates.mockResolvedValue(MASTER);
  masters.getSupplier.mockResolvedValue(supplier());
  masters.listSuppliers.mockResolvedValue([supplier(), supplier({ id: 5, name: "Old Traders", isActive: false })]);
  masters.findItemByCode.mockResolvedValue(null);
  masters.findItemByName.mockResolvedValue(null);
  masters.insertItem.mockResolvedValue(30);
  masters.getItem.mockResolvedValue(existing());
  masters.countBatches.mockResolvedValue(0);
  masters.countStockedBatches.mockResolvedValue(0);
  masters.findSupplierByCode.mockResolvedValue(null);
  masters.findSupplierByName.mockResolvedValue(null);
  masters.insertSupplier.mockResolvedValue(40);
});

authorizationCases({ name: "itemService.purchaseOptions", right: "INV.ITEM.VIEW", call: (a) => itemService.purchaseOptions(a), untouched: () => expect(gstRates.listRates).not.toHaveBeenCalled() });

describe("itemService.create with the purchase fields", () => {
  it("saves HSN code, default GST rate, reorder quantity and preferred supplier, audited in the same transaction", async () => {
    expect(await itemService.create(manager, newItem({ hsnCode: "3004", defaultGstRate: "5", reorderQuantity: "500", preferredSupplierId: "4" }))).toEqual({ id: 30 });
    expect(masters.insertItem).toHaveBeenCalledWith(expect.objectContaining({ hsnCode: "3004", defaultGstRate: "5.00", reorderQuantity: 500, preferredSupplierId: 4, campusId: 1 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityType: "items", entityId: 30 }), TX);
  });

  it("saves an item with none of them set", async () => {
    await itemService.create(manager, newItem());
    expect(masters.insertItem).toHaveBeenCalledWith(expect.objectContaining({ hsnCode: null, defaultGstRate: null, reorderQuantity: 0, preferredSupplierId: null }), TX);
    expect(gstRates.listRates).not.toHaveBeenCalled();
    expect(masters.getSupplier).not.toHaveBeenCalled();
  });

  it("refuses (400) a default GST rate that is not an active rate of the master, and writes nothing", async () => {
    await expect(itemService.create(manager, newItem({ defaultGstRate: "12" }))).rejects.toMatchObject({ status: 400, message: "GST 12% is not an active rate in the GST rates master. Choose another rate." });
    await expect(itemService.create(manager, newItem({ defaultGstRate: "40" }))).rejects.toMatchObject({ status: 400 });
    expect(masters.insertItem).not.toHaveBeenCalled();
  });

  it("refuses (400) a preferred supplier of another campus, one that does not exist and one that is not in use", async () => {
    masters.getSupplier.mockResolvedValue(supplier({ campusId: 2 }));
    await expect(itemService.create(manager, newItem({ preferredSupplierId: "4" }))).rejects.toMatchObject({ status: 400, message: "Choose a preferred supplier that exists." });
    masters.getSupplier.mockResolvedValue(null);
    await expect(itemService.create(manager, newItem({ preferredSupplierId: "4" }))).rejects.toMatchObject({ status: 400, message: "Choose a preferred supplier that exists." });
    masters.getSupplier.mockResolvedValue(supplier({ isActive: false }));
    await expect(itemService.create(manager, newItem({ preferredSupplierId: "4" }))).rejects.toMatchObject({ status: 400, message: "Choose a preferred supplier that is in use." });
    expect(masters.insertItem).not.toHaveBeenCalled();
  });
});

describe("itemService.update with the purchase fields", () => {
  const edit = (extra = {}) => ({ code: "PARA500", name: "Paracetamol", categoryId: "1", unit: "TAB", reorderLevel: "0", trackExpiry: true, isActive: true, ...extra });

  it("lets an item keep a default rate that was retired after it was set, and a preferred supplier deactivated later", async () => {
    masters.getSupplier.mockResolvedValue(supplier({ isActive: false }));
    await itemService.update(manager, 7, edit({ defaultGstRate: "12", preferredSupplierId: "4" }));
    expect(masters.updateItem).toHaveBeenCalledWith(7, expect.objectContaining({ defaultGstRate: "12.00", preferredSupplierId: 4, updatedBy: manager.id }), TX);
  });

  it("refuses to change the default rate to a retired one, or the supplier to one of another campus", async () => {
    masters.getItem.mockResolvedValue(existing({ defaultGstRate: "5.00" }));
    await expect(itemService.update(manager, 7, edit({ defaultGstRate: "12" }))).rejects.toMatchObject({ status: 400 });
    masters.getSupplier.mockResolvedValue(supplier({ id: 9, campusId: 2 }));
    await expect(itemService.update(manager, 7, edit({ defaultGstRate: "5", preferredSupplierId: "9" }))).rejects.toMatchObject({ status: 400, message: "Choose a preferred supplier that exists." });
    expect(masters.updateItem).not.toHaveBeenCalled();
  });
});

describe("itemService.purchaseOptions", () => {
  it("lists the rates in force and the suppliers in use", async () => {
    expect(await itemService.purchaseOptions(manager)).toEqual({ gstRates: ["0.00", "5.00", "18.00"], suppliers: [{ id: 4, name: "MedCo" }] });
  });

  it("keeps the item's own retired rate and deactivated supplier in the lists", async () => {
    expect(await itemService.purchaseOptions(manager, { includeRate: "12.00", includeSupplierId: 5 })).toEqual({
      gstRates: ["0.00", "5.00", "18.00", "12.00"],
      suppliers: [
        { id: 4, name: "MedCo" },
        { id: 5, name: "Old Traders" },
      ],
    });
  });
});

describe("supplierService with the GST fields", () => {
  it("saves GSTIN, PAN, state code, drug licence and payment terms", async () => {
    await supplierService.create(manager, { code: "medco", name: "MedCo", gstin: "32aabcu9603r1zm", pan: "aabcu9603r", stateCode: "32", drugLicenceNo: "KL-1", paymentTerms: "30 days" });
    expect(masters.insertSupplier).toHaveBeenCalledWith(
      expect.objectContaining({ gstin: "32AABCU9603R1ZM", pan: "AABCU9603R", stateCode: "32", drugLicenceNo: "KL-1", paymentTerms: "30 days", campusId: 1 }),
      TX,
    );
  });

  it("refuses a state code that does not match the GSTIN, and writes nothing", async () => {
    await expect(supplierService.create(manager, { code: "medco", name: "MedCo", gstin: "32AABCU9603R1ZM", stateCode: "29" })).rejects.toThrow(/must match the GSTIN/);
    expect(masters.insertSupplier).not.toHaveBeenCalled();
  });

  it("refuses a user without the add right (403)", async () => {
    await expect(supplierService.create(makeActor({ permissions: ["INV.SUPPLIER.VIEW"] }), { code: "medco", name: "MedCo" })).rejects.toMatchObject({ status: 403 });
    expect(masters.insertSupplier).not.toHaveBeenCalled();
  });
});
