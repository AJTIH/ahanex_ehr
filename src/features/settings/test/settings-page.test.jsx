// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("next/navigation", () => ({ forbidden: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.1" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { recordSafe: vi.fn() } }));

let current;
vi.mock("@/lib/auth", async () => {
  const real = await import("@/lib/auth/module-access");
  return { requireUser: async () => current, listAccessibleMenuUrls: real.listAccessibleMenuUrls };
});

const { SettingsSectionPage } = await import("@/features/settings/pages/settings-page");

async function show(sectionKey, permissions) {
  current = makeActor({ permissions });
  render(await SettingsSectionPage({ sectionKey }));
}
const linkNames = () => screen.queryAllByRole("link").map((a) => a.textContent.trim());

beforeEach(() => {
  current = undefined;
});

describe("Settings section pages", () => {
  it("Common settings: shows only the menus the user holds the Access right for", async () => {
    await show("common", ["SETTINGS.ACCESS", "USER.ACCESS", "AUDIT.ACCESS"]);
    expect(screen.getByText("Common settings")).toBeTruthy();
    expect(linkNames()).toEqual(["Users", "Audit trail"]);
  });

  it("View without Access shows nothing (the Access right is what opens a menu)", async () => {
    await show("common", ["SETTINGS.ACCESS", "USER.VIEW", "ROLE.VIEW", "AUDIT.VIEW"]);
    expect(linkNames()).toEqual([]);
  });

  it("a group with no menu left is not drawn at all", async () => {
    await show("common", ["USER.ACCESS"]);
    expect(screen.getByText("Security")).toBeTruthy();
    expect(screen.queryByText("Organisation")).toBeNull();
    expect(screen.queryByText("Integrations")).toBeNull();
  });

  it("links each menu to its own page", async () => {
    await show("common", ["SESSION.ACCESS", "REVIEW.ACCESS", "FILE.ACCESS", "SECURITY.ACCESS"]);
    const hrefs = Object.fromEntries(screen.getAllByRole("link").map((a) => [a.textContent.trim(), a.getAttribute("href")]));
    expect(hrefs).toMatchObject({
      "Active sessions": "/settings/sessions",
      "Access review": "/settings/access-review",
      "File storage": "/settings/file-storage",
      Security: "/settings/security",
    });
  });

  it("HRM settings: lists the HRM menus, including Policy settings and Profile completion, and nothing from the other sections", async () => {
    await show("hrm", ["HR.POLICY.ACCESS", "HR.COMPLETION.ACCESS", "HR.SHIFT.ACCESS", "USER.ACCESS", "BIS.FETCH.ACCESS"]);
    expect(screen.getByText("HRM settings", { selector: "div" })).toBeTruthy();
    expect(linkNames()).toEqual(expect.arrayContaining(["Policy settings", "Profile completion", "Shifts"]));
    expect(linkNames()).not.toContain("Users");
    expect(linkNames()).not.toContain("BIS data fetch");
  });

  it("BIS settings: BIS data fetch only with its Access right", async () => {
    await show("bis", ["SETTINGS.ACCESS"]);
    expect(linkNames()).toEqual([]);
  });

  it("BIS settings: shows BIS data fetch for BIS.FETCH.ACCESS", async () => {
    await show("bis", ["BIS.FETCH.ACCESS"]);
    expect(linkNames()).toEqual(["BIS data fetch"]);
  });

  it("an Access right held at another campus opens nothing here", async () => {
    current = makeActor({ permissions: [], elsewhere: ["USER.ACCESS"] });
    render(await SettingsSectionPage({ sectionKey: "common" }));
    expect(linkNames()).toEqual([]);
  });
});
