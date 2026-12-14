import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, grantAlso, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({ getSupplier: vi.fn(), getItem: vi.fn() }));
vi.mock("@/features/store-map/services/storeMapService", () => ({ storeMapService: { resolveDepartment: vi.fn() } }));
vi.mock("@/features/store-map/repositories/storeMapRepository", () => ({ listModuleStores: vi.fn() }));
vi.mock("@/features/purchase/repositories/purchaseOrderRepository", () => ({ lastCostsByItem: vi.fn(), findPoByRequestId: vi.fn() }));
vi.mock("@/features/purchase/repositories/reorderRepository", () => ({ listBelowLevel: vi.fn() }));
vi.mock("@/features/purchase/services/purchaseOrderService", () => ({ createPurchaseOrderIn: vi.fn() }));

const master = await import("@/features/inventory/repositories/masterRepository");
const { storeMapService } = await import("@/features/store-map/services/storeMapService");
const storeMapRepository = await import("@/features/store-map/repositories/storeMapRepository");
const poRepo = await import("@/features/purchase/repositories/purchaseOrderRepository");
const reorderRepo = await import("@/features/purchase/repositories/reorderRepository");
const { createPurchaseOrderIn } = await import("@/features/purchase/services/purchaseOrderService");
const { reorderService } = await import("@/features/purchase/services/reorderService");

const admin = makeActor({ permissions: ["PUR.REORDER.ADD", "PUR.PO.ADD"] });
const REQUEST = "11111111-1111-4111-8111-111111111111";
const base = { itemId: 4, code: "PARA", name: "Paracetamol", unit: "TAB", reorderLevel: 20, reorderQuantity: 0, hsnCode: "30049099", defaultGstRate: "12.00", preferredSupplierId: 3, preferredSupplierName: "Acme", onHand: 5, openOrdered: 0 };
const item = (extra = {}) => ({ id: 4, campusId: 1, name: "Paracetamol", isActive: true, defaultGstRate: "12.00", ...extra });
const supplier = (extra = {}) => ({ id: 3, campusId: 1, name: "Acme", isActive: true, ...extra });
const input = (extra = {}) => ({ departmentId: 7, groups: [{ supplierId: 3, lines: [{ itemId: 4, quantity: 15 }] }], requestId: REQUEST, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  storeMapService.resolveDepartment.mockResolvedValue(7);
  storeMapRepository.listModuleStores.mockResolvedValue([{ departmentId: 7, departmentName: "Main store", isDefault: true, usable: true }]);
  reorderRepo.listBelowLevel.mockResolvedValue([base]);
  poRepo.lastCostsByItem.mockResolvedValue(new Map([[4, "9.50"]]));
  poRepo.findPoByRequestId.mockResolvedValue(null);
  master.getItem.mockImplementation(async (id) => item({ id, name: id === 4 ? "Paracetamol" : "Ibuprofen" }));
  master.getSupplier.mockImplementation(async (id) => supplier({ id, name: id === 3 ? "Acme" : "Beta" }));
  let n = 0;
  createPurchaseOrderIn.mockImplementation(async () => ({ id: 100 + ++n, poNo: `PO000000${n}`, status: "DRAFT" }));
});

const nothingMade = () => expect(createPurchaseOrderIn).not.toHaveBeenCalled();

authorizationCases({ name: "reorderService.suggestions", right: "PUR.REORDER.ADD", call: (a) => reorderService.suggestions(a, {}), untouched: () => expect(reorderRepo.listBelowLevel).not.toHaveBeenCalled() });
authorizationCases({ name: "reorderService.createDrafts", right: "PUR.REORDER.ADD", call: (a) => reorderService.createDrafts(grantAlso(a, ["PUR.PO.ADD"]), input()), untouched: nothingMade });

describe("reorderService.suggestions", () => {
  it("suggests an item below its level: shortfall = level - on hand - open orders, with its supplier, last cost, GST and HSN", async () => {
    const result = await reorderService.suggestions(admin, {});
    expect(result.store).toEqual({ id: 7, name: "Main store" });
    expect(result.rows).toEqual([
      {
        itemId: 4,
        code: "PARA",
        name: "Paracetamol",
        unit: "TAB",
        onHand: 5,
        openOrdered: 0,
        reorderLevel: 20,
        shortfall: 15,
        suggestedQuantity: 15,
        preferredSupplier: { id: 3, name: "Acme" },
        lastCost: "9.50",
        defaultGstRate: "12.00",
        hsnCode: "30049099",
      },
    ]);
  });

  it("leaves out an item whose open order quantity covers the shortfall", async () => {
    reorderRepo.listBelowLevel.mockResolvedValue([{ ...base, openOrdered: 15 }]);
    expect((await reorderService.suggestions(admin, {})).rows).toEqual([]);
  });

  it("suggests the remaining shortfall for a partly covered item when its reorder quantity is 0", async () => {
    reorderRepo.listBelowLevel.mockResolvedValue([{ ...base, openOrdered: 10 }]);
    expect((await reorderService.suggestions(admin, {})).rows[0]).toMatchObject({ shortfall: 5, suggestedQuantity: 5 });
  });

  it("suggests the item's reorder quantity when it has one", async () => {
    reorderRepo.listBelowLevel.mockResolvedValue([{ ...base, openOrdered: 10, reorderQuantity: 50 }]);
    expect((await reorderService.suggestions(admin, {})).rows[0]).toMatchObject({ shortfall: 5, suggestedQuantity: 50 });
  });

  it("shows an item with no preferred supplier with preferredSupplier null, and a never-bought item with lastCost null", async () => {
    reorderRepo.listBelowLevel.mockResolvedValue([{ ...base, preferredSupplierId: null, preferredSupplierName: null }]);
    poRepo.lastCostsByItem.mockResolvedValue(new Map());
    expect((await reorderService.suggestions(admin, {})).rows[0]).toMatchObject({ preferredSupplier: null, lastCost: null });
  });

  it("only asks the repository for active items of this campus and the resolved store (inactive items never come back)", async () => {
    await reorderService.suggestions(admin, { departmentId: "7" });
    expect(storeMapService.resolveDepartment).toHaveBeenCalledWith(undefined, admin, "PURCHASE", 7);
    expect(reorderRepo.listBelowLevel).toHaveBeenCalledWith(1, 7);
  });

  it("is refused when the store is not mapped to Purchase", async () => {
    storeMapService.resolveDepartment.mockRejectedValue(Object.assign(new Error("This store is not mapped to Purchase."), { status: 400 }));
    await expect(reorderService.suggestions(admin, { departmentId: 9 })).rejects.toMatchObject({ status: 400 });
    expect(reorderRepo.listBelowLevel).not.toHaveBeenCalled();
  });
});

describe("reorderService.createDrafts", () => {
  it("makes one DRAFT REORDER order for a supplier at the item's last cost and default GST, in the caller's transaction", async () => {
    const result = await reorderService.createDrafts(admin, input());
    expect(result).toEqual({ orders: [{ id: 101, poNo: "PO0000001", supplierName: "Acme", lineCount: 1 }] });
    const [conn, actor, data] = createPurchaseOrderIn.mock.calls[0];
    expect(conn).toBe(TX);
    expect(actor).toBe(admin);
    expect(data).toMatchObject({ intent: "DRAFT", poType: "REORDER", supplierId: 3, departmentId: 7, lines: [{ itemId: 4, quantity: 15, unitCost: "9.50", gstRate: "12.00", discountPercent: "0.00" }] });
  });

  it("makes two drafts for two suppliers, each with its own lines and its own request key", async () => {
    poRepo.lastCostsByItem.mockResolvedValue(new Map([[4, "9.50"], [6, "20.00"]]));
    const result = await reorderService.createDrafts(
      admin,
      input({
        groups: [
          { supplierId: 3, lines: [{ itemId: 4, quantity: 15 }] },
          { supplierId: 5, lines: [{ itemId: 6, quantity: 8 }] },
        ],
      }),
    );
    expect(result.orders.map((o) => o.supplierName)).toEqual(["Acme", "Beta"]);
    const [a, b] = createPurchaseOrderIn.mock.calls.map((c) => c[2]);
    expect(a).toMatchObject({ supplierId: 3, lines: [{ itemId: 4, quantity: 15, unitCost: "9.50" }] });
    expect(b).toMatchObject({ supplierId: 5, lines: [{ itemId: 6, quantity: 8, unitCost: "20.00" }] });
    expect(a.requestId).not.toBe(b.requestId);
    expect(a.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("gives the same request key to the same group of the same form (a repeated submit finds the same order)", async () => {
    await reorderService.createDrafts(admin, input());
    await reorderService.createDrafts(admin, input());
    expect(createPurchaseOrderIn.mock.calls[0][2].requestId).toBe(createPurchaseOrderIn.mock.calls[1][2].requestId);
  });

  it("refuses a group without a supplier, naming its items, and makes nothing (not even the other group)", async () => {
    await expect(
      reorderService.createDrafts(
        admin,
        input({
          groups: [
            { supplierId: 3, lines: [{ itemId: 4, quantity: 15 }] },
            { supplierId: null, lines: [{ itemId: 6, quantity: 8 }] },
          ],
        }),
      ),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Ibuprofen") });
    nothingMade();
  });

  it("refuses an inactive supplier", async () => {
    master.getSupplier.mockResolvedValue(supplier({ isActive: false }));
    await expect(reorderService.createDrafts(admin, input())).rejects.toMatchObject({ status: 400 });
    nothingMade();
  });

  it("refuses a line with no last cost: Enter the rate", async () => {
    poRepo.lastCostsByItem.mockResolvedValue(new Map());
    await expect(reorderService.createDrafts(admin, input())).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Enter the rate") });
    nothingMade();
  });

  it("refuses an item with no default GST rate", async () => {
    master.getItem.mockResolvedValue(item({ defaultGstRate: null }));
    await expect(reorderService.createDrafts(admin, input())).rejects.toMatchObject({ status: 400, message: expect.stringContaining("GST") });
    nothingMade();
  });

  it("refuses an item of another campus and an item chosen twice", async () => {
    master.getItem.mockResolvedValue(item({ campusId: 2 }));
    await expect(reorderService.createDrafts(admin, input())).rejects.toMatchObject({ status: 400 });
    master.getItem.mockImplementation(async (id) => item({ id }));
    await expect(
      reorderService.createDrafts(
        admin,
        input({
          groups: [
            { supplierId: 3, lines: [{ itemId: 4, quantity: 1 }] },
            { supplierId: 5, lines: [{ itemId: 4, quantity: 1 }] },
          ],
        }),
      ),
    ).rejects.toMatchObject({ status: 400 });
    nothingMade();
  });

  it("refuses two groups naming the same supplier and makes nothing", async () => {
    await expect(
      reorderService.createDrafts(
        admin,
        input({
          groups: [
            { supplierId: 3, lines: [{ itemId: 4, quantity: 1 }] },
            { supplierId: 3, lines: [{ itemId: 6, quantity: 1 }] },
          ],
        }),
      ),
    ).rejects.toMatchObject({ status: 400, message: "A supplier is chosen twice. Combine its items into one group." });
    nothingMade();
  });

  it("refuses without the right to make purchase orders, even with the reorder right", async () => {
    const reorderOnly = makeActor({ permissions: ["PUR.REORDER.ADD"] });
    await expect(reorderService.createDrafts(reorderOnly, input())).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    nothingMade();
  });

  it("returns the orders the other submit made when a racing request wins the unique key", async () => {
    createPurchaseOrderIn.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    poRepo.findPoByRequestId.mockResolvedValue({ id: 101, poNo: "PO0000001", supplierName: "Acme" });
    const result = await reorderService.createDrafts(admin, input());
    expect(result).toEqual({ orders: [{ id: 101, poNo: "PO0000001", supplierName: "Acme", lineCount: 1 }] });
  });

  it("passes on a refusal from the order service (for example a missing state code)", async () => {
    createPurchaseOrderIn.mockRejectedValue(Object.assign(new Error("Set the clinic state and the supplier's state first."), { status: 400 }));
    await expect(reorderService.createDrafts(admin, input())).rejects.toMatchObject({ status: 400 });
  });
});
