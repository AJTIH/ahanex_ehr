import { describe, expect, it } from "vitest";
import { buildReviewRows, cascadeParents, summarize } from "@/features/hr-master/import/review";

const usage = (entries) => new Map(Object.entries(entries));

describe("buildReviewRows", () => {
  it("keeps a used row, sends an unused row to review and drops an empty name", () => {
    const rows = buildReviewRows(
      [{ id: 1, name: "HINDU" }, { id: 2, name: "NO RELIGION" }, { id: 3, name: "  " }],
      usage({ 1: 40 }),
      { hasUsage: true },
    );
    expect(rows.map((r) => r.action)).toEqual(["keep", "review", "drop"]);
    expect(rows[0]).toMatchObject({ proposed: "Hindu", used_by: 40 });
  });

  it("merges duplicates under the same parent into the most used row, keeps the same name under another parent", () => {
    const rows = buildReviewRows(
      [
        { id: 1, name: "AGRICULTURE", parentId: 1 },
        { id: 2, name: "AGRICULTURE ", parentId: 1 },
        { id: 3, name: "AGRICULTURE", parentId: 2 },
      ],
      usage({ 2: 9, 3: 1 }),
      { hasUsage: true },
    );
    expect(rows[0].action).toBe("merge:2");
    expect(rows[1].action).toBe("keep");
    expect(rows[2].action).toBe("keep");
  });

  it("sends every row to review when the old system has no employee reference", () => {
    const rows = buildReviewRows([{ id: 1, name: "BCA" }], usage({}), { hasUsage: false });
    expect(rows[0].action).toBe("review");
    expect(rows[0].proposed).toBe("BCA");
  });

  it("flags a corrected spelling for confirmation and keeps the PIN code", () => {
    const rows = buildReviewRows([{ id: 1, name: "CONFORMATION", extra: "682001" }], usage({ 1: 3 }), { hasUsage: true });
    expect(rows[0]).toMatchObject({ proposed: "Confirmation", extra: "682001" });
    expect(rows[0].note).toContain("spelling corrected");
  });
});

describe("summarize", () => {
  it("counts the actions", () => {
    const rows = buildReviewRows([{ id: 1, name: "A" }, { id: 2, name: "A" }, { id: 3, name: "B" }], usage({ 1: 2 }), { hasUsage: true });
    expect(summarize("x", rows)).toMatchObject({ master: "x", rows: 3, keep: 1, merge: 1, review: 1, drop: 0 });
  });
});

describe("cascadeParents", () => {
  const parent = (legacy_id, action, extra = {}) => ({ legacy_id, action, note: "", parent_legacy_id: "", ...extra });
  const child = (legacy_id, parent_legacy_id, action) => ({ legacy_id, parent_legacy_id, action, note: "" });

  it("keeps the parent of a kept child and leaves other parents alone", () => {
    const parents = cascadeParents([parent(1, "review"), parent(2, "review"), parent(3, "keep")], [child(10, 1, "keep"), child(11, 2, "review")]);
    expect(parents.map((p) => p.action)).toEqual(["keep", "review", "keep"]);
    expect(parents[0].note).toContain("parent of a kept row");
  });

  it("keeps the survivor when the child points at a merged parent", () => {
    const parents = cascadeParents([parent(1, "review"), parent(2, "merge:1")], [child(10, 2, "keep")]);
    expect(parents[0].action).toBe("keep");
    expect(parents[1].action).toBe("merge:1");
  });

  it("does not change the input", () => {
    const input = [parent(1, "review")];
    cascadeParents(input, [child(10, 1, "keep")]);
    expect(input[0].action).toBe("review");
  });
});
