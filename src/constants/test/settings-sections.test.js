import { describe, expect, it } from "vitest";
import { getModule, settingsSectionForPath } from "../nav";

describe("Settings sections", () => {
  const settings = getModule("settings");

  it("has the three sidebar buttons", () => {
    expect(settings.sections.map((s) => s.key)).toEqual(["common", "hrm", "bis"]);
  });

  it("puts every menu group in exactly one known section", () => {
    const keys = settings.sections.map((s) => s.key);
    for (const group of settings.groups) expect(keys, group.label).toContain(group.section);
  });

  it("maps a URL to its section", () => {
    expect(settingsSectionForPath("/settings")).toBe("common");
    expect(settingsSectionForPath("/users/new")).toBe("common");
    expect(settingsSectionForPath("/settings/hrm")).toBe("hrm");
    expect(settingsSectionForPath("/settings/hrm/masters/religions")).toBe("hrm");
    expect(settingsSectionForPath("/settings/hrm/categories/1/edit")).toBe("hrm");
    expect(settingsSectionForPath("/settings/hrm/leave-policy")).toBe("hrm");
    expect(settingsSectionForPath("/settings/hrm/leave-by-category")).toBe("hrm");
    expect(settingsSectionForPath("/settings/bis")).toBe("bis");
    expect(settingsSectionForPath("/settings/bis-fetch")).toBe("bis");
  });
});
