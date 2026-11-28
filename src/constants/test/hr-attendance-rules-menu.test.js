import { describe, expect, it } from "vitest";
import { getModule } from "../nav";
import { PERMISSIONS } from "../permission-catalogue";

// The "Attendance rules" item of the HRM settings group in src/constants/nav.js.
const settings = getModule("settings");
const item = settings.groups.flatMap((group) => group.items ?? []).find((entry) => entry.url === "/settings/hrm/attendance-rules");

describe("Attendance rules menu", () => {
  it("is an HRM settings item opened by the Attendance rules Access right, with an icon", () => {
    expect(item).toBeTruthy();
    expect(item.title).toBe("Attendance rules");
    expect(item.access).toBe("HR.ATTENDRULE.ACCESS");
    expect(item.icon).toBeTruthy();
    expect(PERMISSIONS.some((p) => p.code === item.access)).toBe(true);
  });

  it("lives under the Settings module and its rights prefix opens the module", () => {
    expect(settings.prefixes.some((prefix) => item.url === prefix || item.url.startsWith(`${prefix}/`))).toBe(true);
    expect(settings.permissionPrefixes).toContain("HR.ATTENDRULE.");
  });
});
