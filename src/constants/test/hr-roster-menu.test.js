import { describe, expect, it } from "vitest";
import { HEAD_ACCESS, getModule } from "../nav";
import { PERMISSIONS } from "../permission-catalogue";

// The HRM "Attendance" menu group in src/constants/nav.js.
const hr = getModule("hr");
const attendance = hr.groups.find((group) => group.label === "Attendance");

describe("HRM Attendance menu", () => {
  it("has an Attendance group: My attendance, My requests, the Duty roster, Team attendance (heads of department only) and the Attendance report (HR)", () => {
    expect(attendance).toBeTruthy();
    expect(attendance.items.map((entry) => [entry.title, entry.url, entry.access])).toEqual([
      ["My attendance", "/hr/attendance", "HR.MYATTEND.ACCESS"],
      ["My requests", "/hr/attendance/requests", "HR.MYATTEND.ACCESS"],
      ["Duty roster", "/hr/roster", "HR.ROSTER.ACCESS"],
      ["Team attendance", "/hr/team-attendance", HEAD_ACCESS],
      ["Attendance report", "/hr/attendance-report", "HR.ATTENDREPORT.ACCESS"],
    ]);
    for (const item of attendance.items) expect(item.icon, item.title).toBeTruthy();
  });

  it("every Attendance item belongs to the HRM URL prefix and its right is in the catalogue", () => {
    for (const item of attendance.items) {
      expect(hr.prefixes.some((prefix) => item.url === prefix || item.url.startsWith(`${prefix}/`)), item.url).toBe(true);
      if (item.access === HEAD_ACCESS) continue; // shown to heads of department, not by a role right
      expect(PERMISSIONS.some((p) => p.code === item.access), item.access).toBe(true);
      expect(item.access.startsWith("HR.")).toBe(true);
    }
  });
});
