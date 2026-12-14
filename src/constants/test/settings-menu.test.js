import { describe, expect, it } from "vitest";
import { getModule, modules } from "../nav";
import { PERMISSIONS } from "../permission-catalogue";

// Integrity of the Settings menu in src/constants/nav.js (what the Settings pages, the sidebar and the menu search are built from).
const settings = getModule("settings");
const items = settings.groups.flatMap((group) => group.items.map((item) => ({ ...item, section: group.section })));
const codes = new Set(PERMISSIONS.map((p) => p.code));

describe("Settings menu", () => {
  it("every menu item is gated by an Access permission that exists in the catalogue", () => {
    for (const item of items) {
      expect(item.access, item.title).toMatch(/\.ACCESS$/);
      expect(codes.has(item.access), `${item.title}: ${item.access}`).toBe(true);
    }
  });

  it("no two menus share a URL, and an Access permission is shared only where it is deliberate", () => {
    const urls = items.map((i) => i.url);
    expect(new Set(urls).size).toBe(urls.length);
    // Two pages are a second screen of an existing settings area and use its rights: the leave credit policy (HR.POLICY) and Leave by category (HR.LEAVETYPE).
    // Billing policy is a second screen of the room tariff area and uses its right (IP.RENTTARIFF).
    // Any other shared Access permission fails, and each shared right is held by exactly its two URLs.
    const allowedShared = {
      "HR.POLICY.ACCESS": ["/settings/hrm/leave-policy", "/settings/hrm/policy"],
      "IP.RENTTARIFF.ACCESS": ["/settings/ip/billing-policy", "/settings/ip/room-tariff"],
      "HR.LEAVETYPE.ACCESS": ["/settings/hrm/leave-by-category", "/settings/hrm/leave-types"],
    };
    const sharedUrlsByAccess = {};
    for (const item of items) {
      if (items.some((other) => other !== item && other.access === item.access)) (sharedUrlsByAccess[item.access] ??= []).push(item.url);
    }
    for (const urlList of Object.values(sharedUrlsByAccess)) urlList.sort();
    expect(sharedUrlsByAccess).toEqual(allowedShared);
  });

  it("every menu has a title and an icon", () => {
    for (const item of items) {
      expect(item.title, item.url).toBeTruthy();
      expect(item.icon, item.title).toBeTruthy();
    }
  });

  it("a role holding one menu's Access right can open the Settings module (it is covered by a module prefix)", () => {
    for (const item of items) {
      // BIS data fetch is opened by the BIS module's "BIS." prefix; every other menu by the Settings module's own prefixes.
      const covered = modules.some((module) => module.permissionPrefixes?.some((prefix) => item.access.startsWith(prefix)));
      expect(covered, `${item.title} (${item.access}) is not under any module prefix`).toBe(true);
    }
  });

  it("every Settings menu URL belongs to the Settings module's URL prefixes", () => {
    for (const item of items) {
      expect(settings.prefixes.some((p) => item.url === p || item.url.startsWith(`${p}/`)), item.url).toBe(true);
    }
  });

  it("the settings pages this suite covers are all reachable from the menu", () => {
    const urls = items.map((i) => i.url);
    for (const url of [
      "/settings/sessions",
      "/settings/audit",
      "/settings/access-review",
      "/settings/file-storage",
      "/settings/security",
      "/settings/bis-fetch",
      "/settings/hrm/policy",
      "/settings/hrm/leave-policy",
      "/settings/hrm/leave-by-category",
      "/settings/hrm/completion",
      "/settings/hrm/seniority",
      "/settings/hrm/categories",
    ]) {
      expect(urls, url).toContain(url);
    }
  });

  it("the section landing pages (HRM settings, BIS settings) are not menu items", () => {
    const urls = items.map((i) => i.url);
    expect(urls).not.toContain("/settings/hrm");
    expect(urls).not.toContain("/settings/bis");
  });
});
