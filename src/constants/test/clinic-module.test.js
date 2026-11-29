import { describe, expect, it } from "vitest";
import { PERMISSIONS, PERMISSION_MODULES, splitPermissionCode } from "../permission-catalogue";
import { getModule, moduleForPath, modules } from "../nav";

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

  it("links the two masters to their own Access rights, and every master permission has a menu", () => {
    const items = getModule("clinic").groups.flatMap((g) => g.items);
    expect(items.find((i) => i.url === "/clinic/masters/patient-categories")?.access).toBe("CLINIC.CATEGORY.ACCESS");
    expect(items.find((i) => i.url === "/clinic/masters/relationships")?.access).toBe("CLINIC.RELATION.ACCESS");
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
    };
    const codes = PERMISSIONS.map((p) => p.code);
    const menus = PERMISSION_MODULES.find((m) => m.key === "clinic").menus.map((m) => m.code);
    for (const [right, menu] of Object.entries(pages)) {
      expect(codes, right).toContain(right);
      expect(menus, menu).toContain(menu);
      expect(splitPermissionCode(right).menu).toBe(menu);
    }
  });

  it("keeps the page rights apart from the action rights: a page menu holds only Access", () => {
    for (const menu of ["PATIENT.REGISTER", "PATIENT.RECORD", "PATIENT.UPDATE", "VISIT.NEW"]) {
      const rights = PERMISSIONS.filter((p) => splitPermissionCode(p.code).menu === menu).map((p) => splitPermissionCode(p.code).action);
      expect(rights, menu).toEqual(["ACCESS"]);
    }
  });
});
