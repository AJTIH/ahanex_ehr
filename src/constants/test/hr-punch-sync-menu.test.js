import { describe, expect, it } from "vitest";
import { getModule } from "../nav";
import { PERMISSIONS } from "../permission-catalogue";

// The "Punch sync" item of the HRM settings group in src/constants/nav.js.
const settings = getModule("settings");
const item = settings.groups.flatMap((group) => group.items ?? []).find((entry) => entry.url === "/settings/hrm/punch-sync");

describe("Punch sync menu", () => {
  it("is an HRM settings item opened by the Punch sync Access right, with an icon", () => {
    expect(item).toBeTruthy();
    expect(item.title).toBe("Punch sync");
    expect(item.access).toBe("HR.PUNCHSYNC.ACCESS");
    expect(item.icon).toBeTruthy();
    expect(PERMISSIONS.some((p) => p.code === item.access)).toBe(true);
  });

  it("lives under the Settings module, whose rights prefixes open the module for a role that only has a Punch sync right", () => {
    expect(settings.prefixes.some((prefix) => item.url === prefix || item.url.startsWith(`${prefix}/`))).toBe(true);
    expect(settings.permissionPrefixes).toContain("HR.PUNCHSYNC.");
  });
});
