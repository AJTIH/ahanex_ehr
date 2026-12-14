import { describe, expect, it } from "vitest";
import { PERMISSIONS, PERMISSION_MODULES } from "../permission-catalogue";
import { getModule, moduleForPath, modules } from "../nav";
import { paths } from "@/features/pharmacy/constants/pharmacy-constants";

describe("Pharmacy module registration", () => {
  const mod = getModule("pharmacy");
  const items = mod.groups.flatMap((g) => g.items);

  it("is in the module picker, gated by PHARM.ACCESS and opened by any PHARM. right", () => {
    expect(modules.map((m) => m.key)).toContain("pharmacy");
    expect(mod.permission).toBe("PHARM.ACCESS");
    expect(mod.permissionPrefixes).toEqual(["PHARM."]);
    expect(mod.prefixes).toEqual(["/pharmacy"]);
    expect(mod.heading).toBe("Ahanex Pharmacy");
    expect(mod.landing.url).toBe(paths.sales);
  });

  it("has the Sales, Collections and Sale returns groups with their guards", () => {
    expect(mod.groups.map((g) => g.label)).toEqual(["Sales", "Collections", "Sale returns"]);
    expect(items.map((i) => [i.title, i.url, i.access])).toEqual([
      ["Pharmacy sales", "/pharmacy/sales", "PHARM.ACCESS"],
      ["Collections and pay-outs", "/pharmacy/collections", "PHARM.ACCESS"],
      ["Sale returns", "/pharmacy/returns", "PHARM.RETURN.ACCESS"],
      ["New sale return", "/pharmacy/returns/new", "PHARM.RETURN.ADD"],
    ]);
    expect(mod.soon).toEqual([]);
  });

  it("every nav item's access right is in the permission catalogue, and no URL appears twice", () => {
    const codes = PERMISSIONS.map((p) => p.code);
    for (const item of items) expect(codes, item.access).toContain(item.access);
    const urls = modules.flatMap((m) => m.groups.flatMap((g) => g.items.filter((i) => !i.shortcut).map((i) => i.url)));
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("uses the same URLs as the pharmacy paths constant", () => {
    const urls = items.map((i) => i.url);
    // Fixed URLs only: paths also holds builders for one document's view / print page, which are not menu entries.
    for (const url of Object.values(paths).filter((p) => typeof p === "string")) expect(urls).toContain(url);
  });

  it("maps /pharmacy URLs to the module, and the old /clinic/pharmacy URL to Clinic", () => {
    expect(moduleForPath("/pharmacy/sales")?.key).toBe("pharmacy");
    expect(moduleForPath("/pharmacy/returns/12")?.key).toBe("pharmacy");
    expect(moduleForPath("/pharmacies")).toBeNull();
    expect(moduleForPath("/clinic/pharmacy/sales")?.key).toBe("clinic");
  });

  it("the Clinic module no longer lists Pharmacy sales nor opens on PHARM. rights", () => {
    const clinic = getModule("clinic");
    const clinicItems = clinic.groups.flatMap((g) => g.items);
    expect(clinicItems.some((i) => i.url === "/clinic/pharmacy/sales")).toBe(false);
    expect(clinic.groups.some((g) => g.label === "Pharmacy")).toBe(false);
    expect(clinic.permissionPrefixes).not.toContain("PHARM.");
    // The pharmacy sales report link stays where it was (the Reports group), and is not part of the Pharmacy module.
    const allItems = modules.flatMap((m) => m.groups.flatMap((g) => g.items));
    expect(allItems.some((i) => i.url === "/clinic/reports/pharmacy")).toBe(true);
    expect(mod.groups.flatMap((g) => g.items).some((i) => i.url === "/clinic/reports/pharmacy")).toBe(false);
  });

  it("is its own module in the role editor, holding every Pharmacy menu", () => {
    const editor = PERMISSION_MODULES.find((m) => m.key === "pharmacy");
    expect(editor.title).toBe(mod.title);
    expect(editor.menus.map((m) => m.code)).toEqual(["PHARM", "PHARM.PENDING", "PHARM.DISCOUNT", "PHARM.PAYMENT", "PHARM.CANCEL", "PHARM.REFUND", "PHARM.RETURN"]);
    for (const m of PERMISSION_MODULES.filter((x) => x.key !== "pharmacy")) expect(m.menus.some((x) => x.code.startsWith("PHARM")), m.key).toBe(false);
  });

  it("describes PHARM.ACCESS as the module gate", () => {
    expect(PERMISSIONS.find((p) => p.code === "PHARM.ACCESS").description).toBe("Open the Pharmacy module");
  });
});
