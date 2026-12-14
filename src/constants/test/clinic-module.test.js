import { describe, expect, it } from "vitest";
import { PERMISSIONS, PERMISSION_MODULES, splitPermissionCode } from "../permission-catalogue";
import { getModule, moduleForPath, modules, settingsSectionForPath } from "../nav";
import { CLINIC_SETTINGS_MASTERS, DOC_SETTINGS_MASTERS, INVENTORY_SETTINGS_MASTERS, masterRedirects } from "../master-redirects";

describe("Clinic module registration", () => {
  it("has its own module-access permission, shown in the role editor", () => {
    expect(PERMISSIONS.map((p) => p.code)).toContain("CLINIC.ACCESS");
    expect(PERMISSION_MODULES.find((m) => m.key === "clinic")?.menus.map((m) => m.code)).toContain("CLINIC");
  });

  it("appears in the module picker, gated by CLINIC.ACCESS", () => {
    expect(getModule("clinic").permission).toBe("CLINIC.ACCESS");
    expect(modules.map((m) => m.key)).toContain("clinic");
  });

  it("maps /clinic URLs to the Clinic module only", () => {
    expect(moduleForPath("/clinic")?.key).toBe("clinic");
    expect(moduleForPath("/clinic/patients/12")?.key).toBe("clinic");
    expect(moduleForPath("/clinics")).toBeNull();
  });

  it("gives every patient permission a menu in the role editor", () => {
    const menus = PERMISSION_MODULES.find((m) => m.key === "clinic").menus.map((m) => m.code);
    const patientCodes = PERMISSIONS.filter((p) => p.code.startsWith("PATIENT.")).map((p) => p.code);
    expect(patientCodes.length).toBeGreaterThan(0);
    for (const code of patientCodes) expect(menus).toContain(splitPermissionCode(code).menu);
  });

  it("guards the Patients menu with PATIENT.ACCESS", () => {
    const items = getModule("clinic").groups.flatMap((g) => g.items);
    expect(items.find((i) => i.url === "/clinic/patients")?.access).toBe("PATIENT.ACCESS");
  });

  it("links the two masters to their own Access rights (in Clinic settings), and every master permission has a menu", () => {
    const items = getModule("settings").groups.flatMap((g) => g.items);
    expect(items.find((i) => i.url === "/settings/clinic/patient-categories")?.access).toBe("CLINIC.CATEGORY.ACCESS");
    expect(items.find((i) => i.url === "/settings/clinic/relationships")?.access).toBe("CLINIC.RELATION.ACCESS");
    const menus = PERMISSION_MODULES.find((m) => m.key === "clinic").menus.map((m) => m.code);
    for (const p of PERMISSIONS.filter((x) => x.code.startsWith("CLINIC.") && x.code !== "CLINIC.ACCESS")) expect(menus).toContain(splitPermissionCode(p.code).menu);
  });

  it("gives every clinic page its own Access right, each with a menu of its own in the role editor", () => {
    const pages = {
      "PATIENT.ACCESS": "PATIENT", // Patients list
      "PATIENT.REGISTER.ACCESS": "PATIENT.REGISTER",
      "PATIENT.RECORD.ACCESS": "PATIENT.RECORD",
      "PATIENT.UPDATE.ACCESS": "PATIENT.UPDATE",
      "VISIT.NEW.ACCESS": "VISIT.NEW",
      "CLINIC.DOCTOR.ACCESS": "CLINIC.DOCTOR",
      "CLINIC.FEE.ACCESS": "CLINIC.FEE",
      "CLINIC.CONSULT.ACCESS": "CLINIC.CONSULT",
      "CLINIC.NUMBERING.ACCESS": "CLINIC.NUMBERING",
      "CLINIC.CATEGORY.ACCESS": "CLINIC.CATEGORY",
      "CLINIC.RELATION.ACCESS": "CLINIC.RELATION",
      "INV.STOREMAP.ACCESS": "INV.STOREMAP",
      "INV.GSTRATE.ACCESS": "INV.GSTRATE",
    };
    const codes = PERMISSIONS.map((p) => p.code);
    const menus = PERMISSION_MODULES.find((m) => m.key === "clinic").menus.map((m) => m.code);
    for (const [right, menu] of Object.entries(pages)) {
      expect(codes, right).toContain(right);
      expect(menus, menu).toContain(menu);
      expect(splitPermissionCode(right).menu).toBe(menu);
    }
  });

  it("lists Store map and GST rates in Inventory settings, each guarded by its own Access right", () => {
    const items = getModule("settings").groups.flatMap((g) => g.items);
    expect(items.filter((i) => i.url === "/settings/inventory/store-map")).toHaveLength(1);
    expect(items.filter((i) => i.url === "/settings/inventory/gst-rates")).toHaveLength(1);
    expect(items.find((i) => i.url === "/settings/inventory/store-map")?.access).toBe("INV.STOREMAP.ACCESS");
    expect(items.find((i) => i.url === "/settings/inventory/gst-rates")?.access).toBe("INV.GSTRATE.ACCESS");
    const menus = PERMISSION_MODULES.find((m) => m.key === "clinic").menus;
    expect(menus.find((m) => m.code === "INV.STOREMAP")?.label).toBe("Store map");
    expect(menus.find((m) => m.code === "INV.GSTRATE")?.label).toBe("GST rates");
  });

  it("keeps the page rights apart from the action rights: a page menu holds only Access", () => {
    for (const menu of ["PATIENT.REGISTER", "PATIENT.RECORD", "PATIENT.UPDATE", "VISIT.NEW"]) {
      const rights = PERMISSIONS.filter((p) => splitPermissionCode(p.code).menu === menu).map((p) => splitPermissionCode(p.code).action);
      expect(rights, menu).toEqual(["ACCESS"]);
    }
  });

  it("keeps no master in the Clinic module: they live in the Clinic / Inventory sections of Settings, each URL once", () => {
    const clinicUrls = getModule("clinic").groups.flatMap((g) => g.items.map((i) => i.url));
    expect(clinicUrls.filter((u) => u.includes("/masters"))).toEqual([]);
    const settings = getModule("settings");
    expect(settings.sections.map((s) => s.key)).toEqual(expect.arrayContaining(["clinic", "inventory"]));
    const moved = {
      clinic: ["patient-categories", "relationships", "specialities", "specializations", "doctors", "fees", "procedure-groups", "procedure-categories", "procedures", "dosages", "frequencies", "consultation", "numbering"],
      inventory: ["item-categories", "items", "suppliers", "gst-rates", "store-map"],
    };
    const all = settings.groups.flatMap((g) => g.items.map((i) => i.url));
    for (const [section, names] of Object.entries(moved)) {
      const urls = settings.groups.filter((g) => g.section === section).flatMap((g) => g.items.map((i) => i.url));
      expect(urls.sort()).toEqual(names.map((n) => `/settings/${section}/${n}`).sort());
      for (const url of urls) expect(all.filter((u) => u === url), url).toHaveLength(1);
    }
    expect(settingsSectionForPath("/settings/inventory/items/new")).toBe("inventory");
    expect(settingsSectionForPath("/settings/clinic/doctors")).toBe("clinic");
    expect(moduleForPath("/settings/clinic/doctors")?.key).toBe("settings");
  });

  it("opens Settings, not Clinic, for a role holding only a master right", () => {
    const clinic = getModule("clinic");
    const settings = getModule("settings");
    const startsWithAny = (prefixes, code) => prefixes.some((p) => code.startsWith(p));
    for (const code of ["CLINIC.DOCTOR.ACCESS", "CLINIC.NUMBERING.EDIT", "INV.ITEM.ACCESS", "INV.SUPPLIER.ACCESS", "INV.GSTRATE.ACCESS", "INV.STOREMAP.ACCESS", "INV.CATEGORY.ACCESS"]) {
      expect(startsWithAny(settings.permissionPrefixes, code), code).toBe(true);
      expect(startsWithAny(clinic.permissionPrefixes, code), code).toBe(false);
    }
    for (const code of ["CLINIC.ACCESS", "INV.STOCK.ACCESS", "INV.DEPTSTOCK.ACCESS", "INV.RECEIPT.ADD", "INV.ISSUE.ADD", "INV.ADJUST.ADD"]) expect(startsWithAny(clinic.permissionPrefixes, code), code).toBe(true);
  });

  it("redirects every old /clinic/masters URL (and its sub-pages) to its new Settings URL", () => {
    const rules = masterRedirects();
    const find = (source) => rules.find((r) => r.source === source);
    for (const name of CLINIC_SETTINGS_MASTERS) {
      expect(find(`/clinic/masters/${name}`), name).toMatchObject({ destination: `/settings/clinic/${name}`, permanent: true });
      expect(find(`/clinic/masters/${name}/:path*`), name).toMatchObject({ destination: `/settings/clinic/${name}/:path*`, permanent: true });
    }
    for (const name of INVENTORY_SETTINGS_MASTERS) {
      expect(find(`/clinic/masters/${name}`), name).toMatchObject({ destination: `/settings/inventory/${name}`, permanent: true });
      expect(find(`/clinic/masters/${name}/:path*`), name).toMatchObject({ destination: `/settings/inventory/${name}/:path*`, permanent: true });
    }
    // Every master a Settings menu item points at has a redirect from its old URL.
    const settingsUrls = getModule("settings").groups.filter((g) => ["clinic", "inventory"].includes(g.section)).flatMap((g) => g.items.map((i) => i.url));
    for (const url of settingsUrls) expect(rules.some((r) => r.destination === url), url).toBe(true);
  });

  it("moves the Doc masters into Doc settings, keeping rights, and redirects the old Doc URLs", () => {
    const settings = getModule("settings");
    const doc = getModule("doc");
    const startsWithAny = (prefixes, code) => prefixes.some((p) => code.startsWith(p));
    const items = settings.groups.filter((g) => g.section === "doc").flatMap((g) => g.items);
    expect(items.map((i) => i.url)).toEqual(["/settings/doc/categories", "/settings/doc/legal-entities", "/settings/doc/streams", "/settings/doc/groups"]);
    expect(items.map((i) => i.access)).toEqual(["DOC.CATEGORY.ACCESS", "DOC.ENTITY.ACCESS", "DOC.STREAM.ACCESS", "DOC.GROUP.ACCESS"]);
    expect(settings.sections.some((s) => s.key === "doc" && s.url === "/settings/doc")).toBe(true);
    expect(doc.groups.flatMap((g) => g.items).some((i) => i.url.startsWith("/doc/masters") || i.url === "/doc/categories")).toBe(false);
    for (const code of ["DOC.CATEGORY.ACCESS", "DOC.ENTITY.ADD", "DOC.STREAM.EDIT", "DOC.GROUP.VIEW"]) {
      expect(startsWithAny(settings.permissionPrefixes, code), code).toBe(true);
      expect(startsWithAny(doc.permissionPrefixes, code), code).toBe(false);
    }
    for (const code of ["DOC.ACCESS", "DOC.DOCUMENT.ADD", "DOC.RIGHTS.MANAGE"]) expect(startsWithAny(doc.permissionPrefixes, code), code).toBe(true);
    expect(settingsSectionForPath("/settings/doc/streams")).toBe("doc");
    const rules = masterRedirects();
    for (const name of DOC_SETTINGS_MASTERS) expect(rules.find((r) => r.source === `/doc/masters/${name}`), name).toMatchObject({ destination: `/settings/doc/${name}`, permanent: true });
    expect(rules.find((r) => r.source === "/doc/categories")).toMatchObject({ destination: "/settings/doc/categories", permanent: true });
  });
});
