import { describe, expect, it } from "vitest";
import {
  OTHER_MODULE,
  PERMISSIONS,
  SENSITIVE_ADMIN_ROLES,
  SENSITIVE_PERMISSIONS,
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  actionLabel,
  actionRank,
  menuAccessCode,
  splitPermissionCode,
} from "@/constants/permission-catalogue";
import { modules } from "@/constants/nav";

describe("permission catalogue", () => {
  it("orders the columns Access, View, Add, Edit, Run", () => {
    const order = ["ACCESS", "VIEW", "ADD", "EDIT", "RUN"].map(actionRank);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(new Set(order).size).toBe(5);
  });

  it("labels CREATE as Add and ADD as Add", () => {
    expect(actionLabel("ADD")).toBe("Add");
    expect(actionLabel("CREATE")).toBe("Add");
  });

  it("title-cases an action it does not know, and ranks it after the known ones", () => {
    expect(actionLabel("MANAGE")).toBe("Manage");
    expect(actionLabel("REVOKE")).toBe("Revoke");
    expect(actionRank("MANAGE")).toBe(PERMISSION_ACTIONS.length);
  });

  it("uses the same module keys and titles as the navigation", () => {
    for (const mod of PERMISSION_MODULES) {
      const nav = modules.find((m) => m.key === mod.key);
      expect(nav, `nav module for ${mod.key}`).toBeTruthy();
      expect(mod.title).toBe(nav.title);
    }
  });

  it("lists Users and Roles under Settings", () => {
    const settings = PERMISSION_MODULES.find((m) => m.key === "settings");
    expect(settings.menus.map((m) => m.code)).toEqual(expect.arrayContaining(["USER", "ROLE"]));
  });

  it("never maps one menu code to two modules", () => {
    const codes = PERMISSION_MODULES.flatMap((m) => m.menus.map((x) => x.code));
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("has an Other bucket that is not a real module", () => {
    expect(OTHER_MODULE.title).toBe("Other");
    expect(PERMISSION_MODULES.some((m) => m.key === OTHER_MODULE.key)).toBe(false);
  });
});

describe("PERMISSIONS (the one list the seed and the role editor share)", () => {
  const menuCodes = new Set(PERMISSION_MODULES.flatMap((m) => m.menus.map((x) => x.code)));

  it("has unique codes in MENU.ACTION form, upper case, each with a module and a description", () => {
    const codes = PERMISSIONS.map((p) => p.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const p of PERMISSIONS) {
      expect(p.code, p.code).toMatch(/^[A-Z0-9_]+(\.[A-Z0-9_]+)+$/);
      expect(p.module, p.code).toBeTruthy();
      expect(p.description, p.code).toBeTruthy();
    }
  });

  it("every permission belongs to a menu the role editor shows", () => {
    for (const { code } of PERMISSIONS) expect(menuCodes.has(splitPermissionCode(code).menu), code).toBe(true);
  });

  it("the old MANAGE codes for users and roles are gone (split into Add / Edit)", () => {
    const codes = PERMISSIONS.map((p) => p.code);
    expect(codes).not.toContain("USER.MANAGE");
    expect(codes).not.toContain("ROLE.MANAGE");
    expect(codes).toEqual(expect.arrayContaining(["USER.ADD", "USER.EDIT", "ROLE.ADD", "ROLE.EDIT"]));
  });

  it("every menu in the navigation that declares an access right has it in the catalogue", async () => {
    const { modules, HEAD_ACCESS } = await import("@/constants/nav");
    const codes = new Set(PERMISSIONS.map((p) => p.code));
    // An item for heads of department only (Team attendance) has the virtual key HEAD_ACCESS, which is not a catalogue right (no role can be given it).
    const items = modules.flatMap((m) => m.groups.flatMap((g) => g.items)).filter((item) => item.access && item.access !== HEAD_ACCESS);
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      // A "New ..." entry of a transaction desk (purchase order, goods receipt, return, transfer) shows only to those who may add.
      expect(item.access, item.title).toMatch(/\.(ACCESS|ADD)$/);
      expect(codes.has(item.access), item.title).toBe(true);
    }
  });

  it("Users, Roles, BIS data fetch and File storage each have their own Access right", () => {
    const codes = PERMISSIONS.map((p) => p.code);
    for (const menu of ["USER", "ROLE", "BIS.FETCH", "FILE"]) expect(codes).toContain(menuAccessCode(menu));
  });
});

describe("sensitive employee data", () => {
  it("HR.SENSITIVE.VIEW and PAYROLL.VIEW exist in the catalogue and are the listed sensitive rights", () => {
    const codes = PERMISSIONS.map((p) => p.code);
    expect(SENSITIVE_PERMISSIONS).toEqual(["HR.SENSITIVE.VIEW", "PAYROLL.VIEW", "PAYROLL.EDIT"]);
    for (const code of SENSITIVE_PERMISSIONS) expect(codes).toContain(code);
  });

  it("the role editor groups them under HRM as their own menus", () => {
    const hr = PERMISSION_MODULES.find((m) => m.key === "hr");
    expect(hr.menus.map((m) => m.code)).toEqual(expect.arrayContaining(["HR.SENSITIVE", "PAYROLL"]));
  });

  it("only the Super Administrator and Administrator roles may switch the user's access on", () => {
    expect(SENSITIVE_ADMIN_ROLES).toEqual(["SUPER_ADMIN", "ADMIN"]);
  });
});

describe("Active sessions, Audit trail and Access review", () => {
  it("each menu has its Access right, and the readable ones their View right", () => {
    const codes = PERMISSIONS.map((p) => p.code);
    for (const code of ["SESSION.ACCESS", "SESSION.VIEW", "SESSION.REVOKE", "AUDIT.ACCESS", "AUDIT.VIEW", "REVIEW.ACCESS", "REVIEW.VIEW"]) expect(codes).toContain(code);
  });

  it("the role editor groups them under Settings", () => {
    const settings = PERMISSION_MODULES.find((m) => m.key === "settings");
    expect(settings.menus.map((m) => m.code)).toEqual(expect.arrayContaining(["SESSION", "AUDIT", "REVIEW"]));
    expect(settings.menus.find((m) => m.code === "SESSION").label).toBe("Active sessions");
  });

  it("the navigation offers the three screens under Security, each guarded by its Access right", async () => {
    const { modules } = await import("@/constants/nav");
    const items = modules.find((m) => m.key === "settings").groups.find((g) => g.label === "Security").items;
    expect(Object.fromEntries(items.map((i) => [i.url, i.access]))).toMatchObject({
      "/settings/sessions": "SESSION.ACCESS",
      "/settings/audit": "AUDIT.ACCESS",
      "/settings/access-review": "REVIEW.ACCESS",
    });
  });

  it("the Settings module also opens for a role that holds only a review right", async () => {
    const { modules } = await import("@/constants/nav");
    expect(modules.find((m) => m.key === "settings").permissionPrefixes).toContain("REVIEW.");
  });
});

describe("splitPermissionCode / menuAccessCode", () => {
  it("splits at the last dot", () => {
    expect(splitPermissionCode("BIS.FETCH.VIEW")).toEqual({ menu: "BIS.FETCH", action: "VIEW" });
    expect(splitPermissionCode("USER.ADD")).toEqual({ menu: "USER", action: "ADD" });
  });

  it("a code with no dot is the menu's Access", () => {
    expect(splitPermissionCode("DASHBOARD")).toEqual({ menu: "DASHBOARD", action: "ACCESS" });
  });

  it("builds the Access code of a menu", () => {
    expect(menuAccessCode("USER")).toBe("USER.ACCESS");
    expect(menuAccessCode("BIS.FETCH")).toBe("BIS.FETCH.ACCESS");
  });
});

describe("payroll generation rights", () => {
  it("has HR.PAYROLL.ACCESS, PAYROLL.RUN and PAYROLL.FINALISE in the right modules, and the sensitive list is unchanged", () => {
    const byCode = Object.fromEntries(PERMISSIONS.map((p) => [p.code, p]));
    expect(byCode["HR.PAYROLL.ACCESS"].module).toBe("HR");
    expect(byCode["PAYROLL.RUN"].module).toBe("PAYROLL");
    expect(byCode["PAYROLL.FINALISE"].module).toBe("PAYROLL");
    expect(SENSITIVE_PERMISSIONS).toEqual(["HR.SENSITIVE.VIEW", "PAYROLL.VIEW", "PAYROLL.EDIT"]);
  });

  it("the role editor lists Payroll generation under HRM", () => {
    const hr = PERMISSION_MODULES.find((m) => m.key === "hr");
    expect(hr.menus.map((m) => m.code)).toContain("HR.PAYROLL");
  });
});

describe("pay masters and wages rights", () => {
  it("has the Access, View, Add and Edit rights of Earn types and Pay heads, the Wages menu right and PAYROLL.EDIT", () => {
    const codes = PERMISSIONS.map((p) => p.code);
    for (const menu of ["HR.EARNTYPE", "HR.PAYHEAD"]) {
      for (const action of ["ACCESS", "VIEW", "ADD", "EDIT"]) expect(codes).toContain(`${menu}.${action}`);
    }
    expect(codes).toContain("HR.WAGE.ACCESS");
    expect(codes).toContain("PAYROLL.EDIT");
  });

  it("the role editor lists Earn types, Pay heads and Wages under HRM", () => {
    const hr = PERMISSION_MODULES.find((m) => m.key === "hr");
    expect(hr.menus.map((m) => m.code)).toEqual(expect.arrayContaining(["HR.EARNTYPE", "HR.PAYHEAD", "HR.WAGE"]));
  });
});

describe("leave balances rights", () => {
  it("has the Access, View, Process and Adjust rights of Leave balances, each in the HR module", () => {
    for (const action of ["ACCESS", "VIEW", "PROCESS", "ADJUST"]) {
      const right = PERMISSIONS.find((p) => p.code === `HR.LEAVE.${action}`);
      expect(right, action).toBeTruthy();
      expect(right.module).toBe("HR");
    }
  });

  it("the role editor lists Leave balances under HRM, next to Leave types, and shows Process and Adjust as their own columns", () => {
    const hr = PERMISSION_MODULES.find((m) => m.key === "hr");
    expect(hr.menus.find((m) => m.code === "HR.LEAVE").label).toBe("Leave balances");
    expect(hr.menus.map((m) => m.code)).toEqual(expect.arrayContaining(["HR.LEAVE", "HR.LEAVETYPE"]));
    expect(actionLabel("PROCESS")).toBe("Process");
    expect(actionLabel("ADJUST")).toBe("Adjust");
  });
});

describe("duty roster rights", () => {
  it("has the Access, View, Edit and Publish rights of the Duty roster, each in the HR module", () => {
    for (const action of ["ACCESS", "VIEW", "EDIT", "PUBLISH"]) {
      const right = PERMISSIONS.find((p) => p.code === `HR.ROSTER.${action}`);
      expect(right, action).toBeTruthy();
      expect(right.module).toBe("HR");
    }
  });

  it("the role editor lists the Duty roster under HRM and labels Publish", () => {
    const hr = PERMISSION_MODULES.find((m) => m.key === "hr");
    expect(hr.menus.find((m) => m.code === "HR.ROSTER").label).toBe("Duty roster");
    expect(actionLabel("PUBLISH")).toBe("Publish");
  });
});

describe("punch sync rights", () => {
  it("has the Access, View and Edit rights of the Punch sync, each in the HR module", () => {
    for (const action of ["ACCESS", "VIEW", "EDIT"]) {
      const right = PERMISSIONS.find((p) => p.code === `HR.PUNCHSYNC.${action}`);
      expect(right, action).toBeTruthy();
      expect(right.module).toBe("HR");
    }
  });

  it("the role editor lists the Punch sync under HRM", () => {
    const hr = PERMISSION_MODULES.find((m) => m.key === "hr");
    expect(hr.menus.find((m) => m.code === "HR.PUNCHSYNC").label).toBe("Punch sync");
  });

  it("no description contains the word code or name, which would make a role form label ambiguous", () => {
    for (const right of PERMISSIONS.filter((p) => p.code.startsWith("HR.PUNCHSYNC."))) expect(right.description).not.toMatch(/\b(code|name)s?\b/i);
  });
});

describe("attendance rules rights", () => {
  it("has the Access, View, Add and Edit rights of the Attendance rules, each in the HR module", () => {
    for (const action of ["ACCESS", "VIEW", "ADD", "EDIT"]) {
      const right = PERMISSIONS.find((p) => p.code === `HR.ATTENDRULE.${action}`);
      expect(right, action).toBeTruthy();
      expect(right.module).toBe("HR");
    }
  });

  it("the role editor lists the Attendance rules under HRM", () => {
    const hr = PERMISSION_MODULES.find((m) => m.key === "hr");
    expect(hr.menus.find((m) => m.code === "HR.ATTENDRULE").label).toBe("Attendance rules");
  });

  it("no description contains the word code or name, which would make a role form label ambiguous", () => {
    for (const right of PERMISSIONS.filter((p) => p.code.startsWith("HR.ATTENDRULE."))) expect(right.description).not.toMatch(/\b(code|name)s?\b/i);
  });
});

describe("leave request rights", () => {
  it("has the Apply and Cancel rights of Leave and the Access right of My leave, each in the HR module, with a menu label for My leave", () => {
    for (const code of ["HR.LEAVE.APPLY", "HR.LEAVE.CANCEL", "HR.MYLEAVE.ACCESS"]) {
      const right = PERMISSIONS.find((p) => p.code === code);
      expect(right, code).toBeTruthy();
      expect(right.module).toBe("HR");
      expect(right.description, code).not.toMatch(/\b(code|name)s?\b/i);
    }
    const hr = PERMISSION_MODULES.find((m) => m.key === "hr");
    expect(hr.menus.find((m) => m.code === "HR.MYLEAVE").label).toBe("My leave");
    expect(actionLabel("APPLY")).toBe("Apply");
    expect(actionLabel("CANCEL")).toBe("Cancel");
  });
});

describe("my attendance right", () => {
  it("has the Access right of My attendance in the HR module, with a menu label for the role editor", () => {
    const right = PERMISSIONS.find((p) => p.code === "HR.MYATTEND.ACCESS");
    expect(right).toBeTruthy();
    expect(right.module).toBe("HR");
    const hr = PERMISSION_MODULES.find((m) => m.key === "hr");
    expect(hr.menus.find((m) => m.code === "HR.MYATTEND").label).toBe("My attendance");
  });

  it("its description has no word code or name, which would make a role form label ambiguous", () => {
    expect(PERMISSIONS.find((p) => p.code === "HR.MYATTEND.ACCESS").description).not.toMatch(/\b(code|name)s?\b/i);
  });
});

describe("heads of department menu items", () => {
  it("the only item with the virtual head key is Team attendance, and the key is not a catalogue right (no role can be given it)", async () => {
    const { modules, HEAD_ACCESS, headMenuUrls } = await import("@/constants/nav");
    const items = modules.flatMap((m) => m.groups.flatMap((g) => g.items)).filter((item) => item.access === HEAD_ACCESS);
    expect(items.map((item) => [item.title, item.url])).toEqual([["Team attendance", "/hr/team-attendance"]]);
    expect(PERMISSIONS.some((p) => p.code === HEAD_ACCESS)).toBe(false);
    // Heads also see the items that keep a role right and are marked alsoForHeads (the leave follow-up screens).
    expect(headMenuUrls()).toEqual(["/hr/leave/unapplied", "/hr/leave/calendar", "/hr/team-attendance"]);
  });
});

describe("attendance report rights", () => {
  it("has the menu right and the data right in the HR module, with a menu label for the role editor", () => {
    for (const code of ["HR.ATTENDREPORT.ACCESS", "HR.ATTENDREPORT.VIEW"]) {
      const right = PERMISSIONS.find((p) => p.code === code);
      expect(right, code).toBeTruthy();
      expect(right.module).toBe("HR");
    }
    const hr = PERMISSION_MODULES.find((m) => m.key === "hr");
    expect(hr.menus.find((m) => m.code === "HR.ATTENDREPORT").label).toBe("Attendance report");
  });

  it("the descriptions have no word code or name, which would make a role form label ambiguous", () => {
    for (const code of ["HR.ATTENDREPORT.ACCESS", "HR.ATTENDREPORT.VIEW"]) expect(PERMISSIONS.find((p) => p.code === code).description, code).not.toMatch(/\b(code|name)s?\b/i);
  });

  it("the data right is not sensitive: it shows no pay, medical or identity data", () => {
    expect(SENSITIVE_PERMISSIONS).not.toContain("HR.ATTENDREPORT.VIEW");
  });
});

describe("Print and the page-wise clinical rights", () => {
  it("has a Print column between Edit and Run", () => {
    expect(actionLabel("PRINT")).toBe("Print");
    expect(actionRank("EDIT")).toBeLessThan(actionRank("PRINT"));
    expect(actionRank("PRINT")).toBeLessThan(actionRank("RUN"));
  });

  it("has Print rights for every printable document and the section rights of the consultation", () => {
    const codes = PERMISSIONS.map((p) => p.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "VISIT.PRINT", "BILL.PRINT", "PHARM.PRINT", "OPD.PRESCRIPTION.PRINT",
        "OPD.PRESCRIPTION.VIEW", "OPD.PRESCRIPTION.ADD", "OPD.PRESCRIPTION.EDIT",
        "OPD.PROCEDURE.VIEW", "OPD.PROCEDURE.ADD", "OPD.PROCEDURE.EDIT",
        "BILL.PENDING.VIEW", "PHARM.PENDING.VIEW",
      ]),
    );
  });
});

describe("IP module", () => {
  it("is a module with its own gate, menus and rights", () => {
    const mod = modules.find((m) => m.key === "ip");
    expect(mod.permission).toBe("IP.ACCESS");
    expect(mod.permissionPrefixes).toContain("IP.");
    const codes = PERMISSIONS.map((p) => p.code);
    expect(codes).toEqual(expect.arrayContaining(["IP.ACCESS", "IP.REQUEST.VIEW", "IP.REQUEST.EDIT", "IP.ADMISSION.VIEW", "IP.ADMISSION.ADD", "IP.ADMISSION.EDIT", "IP.ADMISSION.PRINT", "IP.ADMISSION.CANCEL.ADD"]));
    for (const item of mod.groups.flatMap((g) => g.items)) expect(codes, item.access).toContain(item.access);
    expect(PERMISSION_MODULES.find((m) => m.key === "ip").title).toBe(mod.title);
  });
});
