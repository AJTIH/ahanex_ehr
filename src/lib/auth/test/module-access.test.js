import { describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("next/navigation", () => ({
  forbidden: vi.fn(() => {
    throw new Error("FORBIDDEN_PAGE");
  }),
  redirect: vi.fn(),
}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.1" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { recordSafe: vi.fn() } }));

const { listAccessibleMenuUrls, listAccessibleModules, requireModuleAccess } = await import("@/lib/auth/module-access");

const keys = (user) => listAccessibleModules(user).map((m) => m.key);

describe("module access", () => {
  it("offers a module for its ACCESS permission", () => {
    expect(keys(makeActor({ permissions: ["CAMPUS.ACCESS"] }))).toEqual(["campus"]);
  });

  it("offers Settings & Master to a role holding any right under its prefixes", () => {
    expect(keys(makeActor({ permissions: ["ROLE.VIEW"] }))).toContain("settings");
  });

  it("offers a user without permissions no module, and a user without a campus none either", async () => {
    expect(keys(makeActor())).toEqual([]);
    const noCampus = { ...makeActor({ permissions: ["CAMPUS.ACCESS"] }), activeCampusId: null };
    expect(keys(noCampus)).toEqual([]);
    await expect(requireModuleAccess(noCampus, "campus")).rejects.toThrow("FORBIDDEN_PAGE");
  });

  it("returns only serialisable fields", () => {
    const [module] = listAccessibleModules(makeActor({ permissions: ["CAMPUS.ACCESS"] }));
    expect(module.key).toBe("campus");
    expect(Object.keys(module).sort()).toEqual(["key", "title", "url"]);
  });

  it("renders 403 for a module the role cannot open", async () => {
    await expect(requireModuleAccess(makeActor({ permissions: ["CAMPUS.ACCESS"] }), "settings")).rejects.toThrow(
      "FORBIDDEN_PAGE",
    );
  });

  it("renders 403 for an unknown module key", async () => {
    await expect(requireModuleAccess(makeActor({ permissions: ["CAMPUS.ACCESS"] }), "nope")).rejects.toThrow(
      "FORBIDDEN_PAGE",
    );
  });

  it("opens a module the role can access", async () => {
    await expect(requireModuleAccess(makeActor({ permissions: ["USER.VIEW"] }), "settings")).resolves.toBeUndefined();
  });
});

describe("module access with scoped rights", () => {
  it("opens a module for a right held only for one organization, but never for a right under another module", () => {
    const actor = makeActor({ scoped: { "CAMPUS.ACCESS": { organizationIds: [2] } } });
    expect(keys(actor)).toEqual(["campus"]);
    expect(keys(makeActor({ scoped: { "ASSET.VIEW": { self: true } } }))).toEqual([]);
  });

  it("opens Settings & Master for a scoped right under its prefixes, yet keeps the menus closed", () => {
    const actor = makeActor({ scoped: { "USER.VIEW": { organizationIds: [1] } } });
    expect(keys(actor)).toContain("settings");
    expect(listAccessibleMenuUrls(actor)).toEqual([]);
  });
});

describe("menu access", () => {
  it("lists only the menus whose ACCESS right the user holds", () => {
    expect(listAccessibleMenuUrls(makeActor({ permissions: ["USER.ACCESS", "ROLE.ACCESS"] }))).toEqual(["/users", "/roles"]);
    expect(listAccessibleMenuUrls(makeActor({ permissions: ["FILE.ACCESS"] }))).toEqual(["/settings/file-storage"]);
    expect(listAccessibleMenuUrls(makeActor({ permissions: ["BIS.FETCH.ACCESS"] }))).toEqual(["/settings/bis-fetch"]);
  });

  it("a View / Add / Edit right alone does not open the menu", () => {
    expect(listAccessibleMenuUrls(makeActor({ permissions: ["USER.VIEW", "USER.ADD", "USER.EDIT", "ROLE.VIEW"] }))).toEqual([]);
  });

  it("lists nothing for a user without permissions and returns plain strings", () => {
    expect(listAccessibleMenuUrls(makeActor())).toEqual([]);
    for (const url of listAccessibleMenuUrls(makeActor({ permissions: ["USER.ACCESS"] }))) expect(typeof url).toBe("string");
  });

  it("a right held only at another campus does not open the menu here", () => {
    expect(listAccessibleMenuUrls(makeActor({ permissions: [], elsewhere: ["USER.ACCESS"] }))).toEqual([]);
  });
});
