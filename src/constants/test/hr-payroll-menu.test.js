import { describe, expect, it } from "vitest";
import { getModule } from "../nav";
import { PERMISSIONS } from "../permission-catalogue";

const hr = getModule("hr");

describe("HRM Payroll menu", () => {
  it("has a Payroll group with Payroll generation at /hr/payroll, listed once", () => {
    const group = hr.groups.find((g) => g.label === "Payroll");
    expect(group).toBeTruthy();
    expect(group.items.map((i) => [i.title, i.url, i.access])).toEqual([["Payroll generation", "/hr/payroll", "HR.PAYROLL.ACCESS"]]);
    expect(group.items[0].icon).toBeTruthy();
    expect(PERMISSIONS.some((p) => p.code === "HR.PAYROLL.ACCESS")).toBe(true);
    const urls = hr.groups.flatMap((g) => g.items.map((i) => i.url));
    expect(urls.filter((u) => u === "/hr/payroll")).toHaveLength(1);
  });

  it("Payroll is no longer a 'soon' entry", () => {
    expect(hr.soon.map((s) => s.title)).not.toContain("Payroll");
  });
});
