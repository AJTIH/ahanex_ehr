import { describe, expect, it } from "vitest";
import { PERMISSIONS, PERMISSION_MODULES } from "../permission-catalogue";
import { getModule, moduleForPath, modules } from "../nav";
import { paths } from "@/features/purchase/constants/purchase-constants";

describe("Purchase module registration", () => {
  const mod = getModule("purchase");
  const items = mod.groups.flatMap((g) => g.items);

  it("is in the module picker, gated by PUR.ACCESS and opened by any PUR. right", () => {
    expect(modules.map((m) => m.key)).toContain("purchase");
    expect(mod.permission).toBe("PUR.ACCESS");
    expect(mod.permissionPrefixes).toEqual(["PUR."]);
    expect(mod.prefixes).toEqual(["/purchase"]);
    expect(mod.heading).toBe("Ahanex Purchase");
  });

  it("has the Orders, Goods receipt, Returns, Transfers and Masters groups with their guards", () => {
    expect(mod.groups.map((g) => g.label)).toEqual(["Orders", "Goods receipt", "Returns", "Transfers", "Masters"]);
    expect(items.map((i) => [i.title, i.url, i.access])).toEqual([
      ["Purchase orders", "/purchase/orders", "PUR.PO.ACCESS"],
      ["New purchase order", "/purchase/orders/new", "PUR.PO.ADD"],
      ["Direct purchase order", "/purchase/direct-orders/new", "PUR.PO.ADD"],
      ["Create PO from reorder", "/purchase/reorder", "PUR.REORDER.ACCESS"],
      ["Goods receipts", "/purchase/receipts", "PUR.GRN.ACCESS"],
      ["New goods receipt", "/purchase/receipts/new", "PUR.GRN.ADD"],
      ["Purchase returns", "/purchase/returns", "PUR.RETURN.ACCESS"],
      ["New purchase return", "/purchase/returns/new", "PUR.RETURN.ADD"],
      ["Stock transfers", "/purchase/transfers", "PUR.TRANSFER.ACCESS"],
      ["New stock transfer", "/purchase/transfers/new", "PUR.TRANSFER.ADD"],
      ["Suppliers", "/settings/inventory/suppliers", "INV.SUPPLIER.ACCESS"],
      ["Items", "/settings/inventory/items", "INV.ITEM.ACCESS"],
      ["GST rates", "/settings/inventory/gst-rates", "INV.GSTRATE.ACCESS"],
    ]);
    expect(mod.soon).toEqual([]);
  });

  it("the Masters entries are shortcuts to the Inventory settings masters: same URL and right as the Settings entry, kept out of the top search", async () => {
    const shortcuts = items.filter((i) => i.shortcut);
    expect(shortcuts.map((i) => i.url)).toEqual(["/settings/inventory/suppliers", "/settings/inventory/items", "/settings/inventory/gst-rates"]);
    const settingsItems = getModule("settings").groups.flatMap((g) => g.items);
    for (const s of shortcuts) {
      const original = settingsItems.find((i) => i.url === s.url);
      expect(original?.access, s.title).toBe(s.access);
      expect(original?.shortcut, s.title).toBeFalsy();
    }
    const { searchableNavItems } = await import("../nav");
    for (const s of shortcuts) expect(searchableNavItems.filter((i) => i.url === s.url).map((i) => i.moduleKey), s.title).toEqual(["settings"]);
  });

  it("every nav item's access right is in the permission catalogue, and no URL appears twice", () => {
    const codes = PERMISSIONS.map((p) => p.code);
    for (const item of items) expect(codes, item.access).toContain(item.access);
    const urls = modules.flatMap((m) => m.groups.flatMap((g) => g.items.filter((i) => !i.shortcut).map((i) => i.url)));
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("uses the same URLs as the purchase paths constant", () => {
    const urls = items.map((i) => i.url);
    // Fixed URLs only: paths also holds builders for one document's view / print page (returnView(id), ...), which are not menu entries.
    for (const url of Object.values(paths).filter((p) => typeof p === "string")) expect(urls).toContain(url);
  });

  it("maps /purchase URLs to the module", () => {
    expect(moduleForPath("/purchase")?.key).toBe("purchase");
    expect(moduleForPath("/purchase/orders/12")?.key).toBe("purchase");
    expect(moduleForPath("/purchases")).toBeNull();
  });

  it("the Clinic module no longer lists Purchase receipts", () => {
    const clinicItems = getModule("clinic").groups.flatMap((g) => g.items);
    expect(clinicItems.some((i) => i.title === "Purchase receipts" || i.url === "/clinic/inventory/receipts")).toBe(false);
  });

  it("is its own module in the role editor, holding every Purchase menu", () => {
    const editor = PERMISSION_MODULES.find((m) => m.key === "purchase");
    expect(editor.title).toBe(mod.title);
    expect(editor.menus.map((m) => m.code)).toEqual(["PUR", "PUR.PO", "PUR.PO.CANCEL", "PUR.PO.CLOSE", "PUR.REORDER", "PUR.GRN", "PUR.RETURN", "PUR.TRANSFER"]);
    for (const m of PERMISSION_MODULES.filter((x) => x.key !== "purchase")) expect(m.menus.some((x) => x.code.startsWith("PUR")), m.key).toBe(false);
  });
});
