import { describe, expect, it } from "vitest";
import { getModule, headMenuUrls } from "../nav";
import { PERMISSIONS } from "../permission-catalogue";

// The HRM "Leave" menu group in src/constants/nav.js.
const hr = getModule("hr");
const leave = hr.groups.find((group) => group.label === "Leave");

describe("HRM Leave menu", () => {
  it("has a Leave group with Process credits, gated by the Leave menu's Access right", () => {
    expect(leave).toBeTruthy();
    const item = leave.items.find((entry) => entry.url === "/hr/leave/process");
    expect(item.title).toBe("Process credits");
    expect(item.access).toBe("HR.LEAVE.ACCESS");
    expect(item.icon).toBeTruthy();
    expect(PERMISSIONS.some((p) => p.code === item.access)).toBe(true);
  });

  it("lists My leave first (its own menu right), then Balances, Applications, Not applied, Leave calendar, Process credits, Awaiting HR and Opening balances (the Leave menu's Access right)", () => {
    expect(leave.items.map((entry) => [entry.title, entry.url, entry.access])).toEqual([
      ["My leave", "/hr/leave/my", "HR.MYLEAVE.ACCESS"],
      ["Balances", "/hr/leave/balances", "HR.LEAVE.ACCESS"],
      ["Applications", "/hr/leave/applications", "HR.LEAVE.ACCESS"],
      ["Not applied", "/hr/leave/unapplied", "HR.LEAVE.ACCESS"],
      ["Leave calendar", "/hr/leave/calendar", "HR.LEAVE.ACCESS"],
      ["Process credits", "/hr/leave/process", "HR.LEAVE.ACCESS"],
      ["Awaiting HR", "/hr/leave/awaiting", "HR.LEAVE.ACCESS"],
      ["Opening balances", "/hr/leave/opening", "HR.LEAVE.ACCESS"],
    ]);
    for (const item of leave.items) expect(item.icon, item.title).toBeTruthy();
  });

  it("every Leave menu belongs to the HRM URL prefix and an HR. permission prefix", () => {
    for (const item of leave.items) {
      expect(hr.prefixes.some((prefix) => item.url === prefix || item.url.startsWith(`${prefix}/`)), item.url).toBe(true);
      expect(hr.permissionPrefixes.some((prefix) => item.access.startsWith(prefix)), item.access).toBe(true);
    }
  });

  it("keeps Attendance & Leave as a coming-soon placeholder (attendance is not built)", () => {
    expect(hr.soon.map((entry) => entry.title)).toContain("Attendance & Leave");
  });

  it("no HRM menu URL is listed twice", () => {
    const urls = hr.groups.flatMap((group) => group.items.map((item) => item.url));
    expect(new Set(urls).size).toBe(urls.length);
  });
});

describe("HRM Leave menu: the follow-up screens heads of department also see", () => {
  it("Not applied and Leave calendar keep the Leave menu's right and are marked for heads of department too; nothing else in the group is", () => {
    const marked = leave.items.filter((entry) => entry.alsoForHeads);
    expect(marked.map((entry) => entry.title)).toEqual(["Not applied", "Leave calendar"]);
    for (const entry of marked) expect(entry.access).toBe("HR.LEAVE.ACCESS");
  });

  it("headMenuUrls lists them, so a head of department with no Leave right still sees them", () => {
    expect(headMenuUrls()).toEqual(expect.arrayContaining(["/hr/leave/unapplied", "/hr/leave/calendar"]));
    expect(headMenuUrls()).not.toContain("/hr/leave/applications"); // the Applications list stays HR's
  });
});
