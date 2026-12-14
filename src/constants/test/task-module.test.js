import { describe, expect, it } from "vitest";
import { PERMISSIONS, PERMISSION_MODULES } from "../permission-catalogue";
import { getModule, moduleForPath, modules } from "../nav";

describe("Task module registration", () => {
  it("has its own module-access permission, shown in the role editor", () => {
    expect(PERMISSIONS.map((p) => p.code)).toContain("TASK.ACCESS");
    expect(PERMISSION_MODULES.find((m) => m.key === "task")?.menus.map((m) => m.code)).toContain("TASK");
  });

  it("appears in the module picker, gated by TASK.ACCESS", () => {
    const task = getModule("task");
    expect(task.title).toBe("Task");
    expect(task.permission).toBe("TASK.ACCESS");
    expect(modules.map((m) => m.key)).toContain("task");
  });

  it("maps /task URLs to the Task module and nothing else", () => {
    expect(moduleForPath("/task")?.key).toBe("task");
    expect(moduleForPath("/task/projects/nabh-2027")?.key).toBe("task");
    expect(moduleForPath("/tasks")).toBeNull();
  });

  it("only links screens that exist under /task", () => {
    const urls = getModule("task").groups.flatMap((g) => g.items.map((i) => i.url));
    expect(urls.every((url) => url.startsWith("/task/"))).toBe(true);
    expect(urls).toEqual(expect.arrayContaining(["/task/my-tasks", "/task/projects", "/task/portfolios", "/task/timesheets", "/task/schedules", "/task/meetings"]));
  });
});

describe("Module registry — titles and icons", () => {
  it("lists the modules in picker order with their titles", () => {
    expect(modules.map((m) => [m.key, m.title])).toEqual([
      ["campus", "CRM"],
      ["hr", "HRM"],
      ["bis", "BIS"],
      ["task", "Task"],
      ["doc", "Doc"],
      ["clinic", "Clinic"],
      ["nursing", "Nursing Station"],
      ["ip", "IP"],
      ["purchase", "Purchase"],
      ["pharmacy", "Pharmacy"],
      ["settings", "Settings"],
    ]);
  });

  it("every module has an icon component and a landing icon", () => {
    for (const m of modules) {
      expect(m.icon, m.key).toBeTruthy();
      expect(m.landing.icon, m.key).toBeTruthy();
    }
  });

  it("only the Task module overrides the picker / header icon size", () => {
    const sized = modules.filter((m) => m.pickerIconClass || m.headerIconClass).map((m) => m.key);
    expect(sized).toEqual(["task"]);
  });

  it("every module owns a distinct URL prefix", () => {
    const prefixes = modules.flatMap((m) => m.prefixes);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });
});
