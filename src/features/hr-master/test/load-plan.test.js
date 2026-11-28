import { describe, expect, it } from "vitest";
import { buildIdMap, buildLoadPlan, reconcile } from "@/features/hr-master/import/load-plan";

const line = (legacy_id, proposed, action, extra = {}) => ({ legacy_id: String(legacy_id), parent_legacy_id: "", proposed, extra: "", action, ...extra });
const PIN = /^[1-9][0-9]{5}$/;

describe("buildLoadPlan — a flat list", () => {
  it("inserts kept rows and skips drop, review and merge rows", () => {
    const rows = [line(1, "Hindu", "keep"), line(2, "No Religion", "review"), line(3, "Old", "drop"), line(4, "Hindu", "merge:1")];
    const plan = buildLoadPlan(rows, [], new Map());
    expect(plan.inserts).toEqual([{ legacyId: "1", name: "Hindu", parentId: null, extra: null }]);
    expect(plan.skips.map((s) => s.legacyId)).toEqual(["2", "3", "4"]);
    expect(plan.rejects).toEqual([]);
    expect(plan.mergedInto.get("4")).toBe("1");
    expect(reconcile(rows, plan)).toEqual({ in: 4, inserted: 1, updated: 0, skipped: 3, rejected: 0, balanced: true });
  });

  it("rejects an empty or over-long proposed name", () => {
    const plan = buildLoadPlan([line(1, "   ", "keep"), line(2, "x".repeat(151), "keep")], [], new Map());
    expect(plan.rejects.map((r) => r.reason)).toEqual(["empty_name", "name_too_long"]);
    expect(plan.inserts).toEqual([]);
  });

  it("rejects a merge whose survivor was not kept", () => {
    const plan = buildLoadPlan([line(1, "A", "review"), line(2, "A", "merge:1"), line(3, "B", "merge:99")], [], new Map());
    expect(plan.rejects.map((r) => r.reason)).toEqual(["merge_survivor_not_kept", "merge_survivor_not_kept"]);
  });

  it("rejects a second kept row whose cleaned name is the same, and sends its children to the first", () => {
    const rows = [line(1, "Edanad", "keep"), line(2, "EDANAD", "keep")];
    const plan = buildLoadPlan(rows, [], new Map());
    expect(plan.inserts).toHaveLength(1);
    expect(plan.rejects).toEqual([expect.objectContaining({ legacyId: "2", reason: "duplicate_after_clean" })]);
    expect(plan.mergedInto.get("2")).toBe("1");
  });

  it("is repeatable: a row already loaded (same legacy id) is unchanged, a changed name is an update", () => {
    const rows = [line(1, "Hindu", "keep"), line(2, "Christian", "keep")];
    const existing = [{ id: 11, legacyId: 1, name: "Hindu", parentId: null, extra: null }, { id: 12, legacyId: 2, name: "Christian old", parentId: null, extra: null }];
    const plan = buildLoadPlan(rows, existing, new Map());
    expect(plan.inserts).toEqual([]);
    expect(plan.skips).toEqual([{ legacyId: "1", reason: "unchanged" }]);
    expect(plan.updates).toEqual([{ id: 12, legacyId: "2", name: "Christian", parentId: null, extra: null }]);
  });

  it("rejects a name that a row added in the app (no legacy id) already has", () => {
    const plan = buildLoadPlan([line(1, "hindu", "keep")], [{ id: 5, legacyId: null, name: "Hindu", parentId: null, extra: null }], new Map());
    expect(plan.rejects).toEqual([expect.objectContaining({ reason: "name_exists_in_chams" })]);
  });
});

describe("buildLoadPlan — rows changed in the app", () => {
  it("never writes over a row that was edited in the app after the import", () => {
    const rows = [line(1, "Hindu", "keep")];
    const existing = [{ id: 11, legacyId: 1, name: "Hindu faith (renamed by HR)", parentId: null, extra: null, editedInApp: true }];
    const plan = buildLoadPlan(rows, existing, new Map());
    expect(plan.updates).toEqual([]);
    expect(plan.skips).toEqual([{ legacyId: "1", reason: "edited_in_app" }]);
  });

  it("does not blank a PIN code that is already there when the CSV cell is empty", () => {
    const rows = [line(1, "Edanad", "keep", { parent_legacy_id: "5", extra: "" })];
    const existing = [{ id: 11, legacyId: 1, name: "Edanad", parentId: 55, extra: "682001" }];
    const plan = buildLoadPlan(rows, existing, new Map([["5", 55]]), { hasParent: true, extraPattern: PIN });
    expect(plan.updates).toEqual([]);
    expect(plan.skips).toEqual([{ legacyId: "1", reason: "unchanged" }]);
  });
});

describe("buildLoadPlan — a list with a parent and a PIN code", () => {
  const options = { hasParent: true, extraPattern: PIN };
  const parents = new Map([["5", 55], ["6", 66]]);

  it("attaches each row to its parent and keeps the PIN code", () => {
    const plan = buildLoadPlan([line(1, "Edanad", "keep", { parent_legacy_id: "5", extra: "682001" })], [], parents, options);
    expect(plan.inserts).toEqual([{ legacyId: "1", name: "Edanad", parentId: 55, extra: "682001" }]);
  });

  it("rejects a child whose parent was dropped or is unknown, instead of attaching it to the wrong one", () => {
    const rows = [line(1, "A", "keep", { parent_legacy_id: "9" }), line(2, "B", "keep", { parent_legacy_id: "" })];
    const plan = buildLoadPlan(rows, [], parents, options);
    expect(plan.inserts).toEqual([]);
    expect(plan.rejects.map((r) => r.reason)).toEqual(["parent_not_loaded", "parent_not_loaded"]);
  });

  it("allows the same name under two parents but not twice under one", () => {
    const rows = [line(1, "Edanad", "keep", { parent_legacy_id: "5" }), line(2, "Edanad", "keep", { parent_legacy_id: "6" }), line(3, "EDANAD ", "keep", { parent_legacy_id: "5" })];
    const plan = buildLoadPlan(rows, [], parents, options);
    expect(plan.inserts.map((i) => i.legacyId)).toEqual(["1", "2"]);
    expect(plan.rejects.map((r) => r.reason)).toEqual(["duplicate_after_clean"]);
  });

  it("loads a locality with an invalid PIN code without it and warns", () => {
    const plan = buildLoadPlan([line(1, "A", "keep", { parent_legacy_id: "5", extra: "0123" })], [], parents, options);
    expect(plan.inserts[0].extra).toBeNull();
    expect(plan.warnings).toHaveLength(1);
  });

  it("every input row ends up in exactly one bucket", () => {
    const rows = [
      line(1, "A", "keep", { parent_legacy_id: "5" }),
      line(2, "B", "keep", { parent_legacy_id: "99" }),
      line(3, "C", "review", { parent_legacy_id: "5" }),
      line(4, "A", "keep", { parent_legacy_id: "5" }),
      line(5, "", "keep", { parent_legacy_id: "5" }),
    ];
    const plan = buildLoadPlan(rows, [], parents, options);
    const c = reconcile(rows, plan);
    expect(c.balanced).toBe(true);
    expect(c).toMatchObject({ in: 5, inserted: 1, skipped: 1, rejected: 3 });
  });
});

describe("buildIdMap", () => {
  it("maps existing, inserted and merged legacy ids to CHAMS ids, following a chain of merges", () => {
    const plan = { mergedInto: new Map([["4", "1"], ["7", "4"]]) };
    const map = buildIdMap(plan, [{ id: 10, legacyId: 9 }], new Map([["1", 21]]));
    expect(map.get("9")).toBe(10);
    expect(map.get("1")).toBe(21);
    expect(map.get("4")).toBe(21);
    expect(map.get("7")).toBe(21);
  });

  it("leaves a merge out when its survivor was never loaded", () => {
    const map = buildIdMap({ mergedInto: new Map([["4", "1"]]) }, [], new Map());
    expect(map.has("4")).toBe(false);
  });
});
