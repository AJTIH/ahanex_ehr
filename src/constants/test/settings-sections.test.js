import { describe, expect, it } from "vitest";
import { getModule, settingsSectionForPath } from "../nav";

describe("Settings sections", () => {
  const settings = getModule("settings");

  it("has the seven sidebar buttons", () => {
    expect(settings.sections.map((s) => s.key)).toEqual(["common", "hrm", "clinic", "inventory", "doc", "ip", "bis"]);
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
    expect(settingsSectionForPath("/settings/ip")).toBe("ip");
    expect(settingsSectionForPath("/settings/ip/room-tariff")).toBe("ip");
    expect(settingsSectionForPath("/settings/clinic")).toBe("clinic");
    expect(settingsSectionForPath("/settings/clinic/doctors/new")).toBe("clinic");
    expect(settingsSectionForPath("/settings/inventory")).toBe("inventory");
    expect(settingsSectionForPath("/settings/inventory/store-map/PHARMACY/edit")).toBe("inventory");
    expect(settingsSectionForPath("/settings/bis")).toBe("bis");
    expect(settingsSectionForPath("/settings/bis-fetch")).toBe("bis");
  });
});
