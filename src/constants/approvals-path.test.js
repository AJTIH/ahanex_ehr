import { describe, expect, it } from "vitest";
import { approvalsPathFor, modules, moduleForPath } from "@/constants/nav";

describe("approvalsPathFor", () => {
  it("gives every module the approvals centre under its own path", () => {
    expect(approvalsPathFor(modules.find((m) => m.key === "hr"))).toBe("/hr/approvals");
    expect(approvalsPathFor(modules.find((m) => m.key === "doc"))).toBe("/doc/approvals");
    expect(approvalsPathFor(modules.find((m) => m.key === "campus"))).toBe("/campus/approvals");
    expect(approvalsPathFor(modules.find((m) => m.key === "settings"))).toBe("/settings/approvals");
  });

  it("falls back to the hub /approvals outside any module", () => {
    expect(approvalsPathFor(null)).toBe("/approvals");
    expect(approvalsPathFor(moduleForPath("/approvals"))).toBe("/approvals");
  });

  it("every approvals path of a module belongs to that same module (so its sidebar stays)", () => {
    for (const entry of modules) {
      expect(moduleForPath(approvalsPathFor(entry))?.key).toBe(entry.key);
      expect(moduleForPath(`${approvalsPathFor(entry)}/my-requests`)?.key).toBe(entry.key);
    }
  });
});
