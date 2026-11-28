// Turns the rows of one legacy list into the lines of its review CSV. Pure: no I/O.
import { groupDuplicates, proposeName } from "./clean.js";

export const REVIEW_COLUMNS = ["legacy_id", "parent_legacy_id", "original", "proposed", "extra", "issues", "used_by", "action", "note"];

// legacyRows: [{ id, name, parentId?, extra? }]; usageById: Map<string, number> (employees referencing each id).
// action: keep (used, no duplicate) | merge:<legacy id of the survivor> | review (unused or ambiguous) | drop (empty name).
export function buildReviewRows(legacyRows, usageById, { hasUsage }) {
  const used = (id) => usageById.get(String(id)) ?? 0;
  const merged = new Map(); // legacy id -> survivor legacy id
  const survivorUnused = new Set();
  for (const group of groupDuplicates(legacyRows.map((row) => ({ id: row.id, name: row.name, parentId: row.parentId ?? null })))) {
    const ordered = [...group.members].sort((a, b) => used(b.id) - used(a.id) || Number(a.id) - Number(b.id));
    const survivor = ordered[0];
    if (!used(survivor.id)) survivorUnused.add(String(survivor.id));
    for (const member of ordered.slice(1)) merged.set(String(member.id), survivor.id);
  }
  const duplicateOf = new Set([...merged.values()].map(String));

  return legacyRows.map((row) => {
    const original = row.name ?? "";
    const { proposed, issues, fixedBySpelling } = proposeName(original);
    const count = used(row.id);
    const notes = [];
    let action;
    if (!String(original).trim()) {
      action = "drop";
      notes.push("empty name");
    } else if (merged.has(String(row.id))) {
      action = `merge:${merged.get(String(row.id))}`;
      notes.push("duplicate of the same name under the same parent");
    } else if (!hasUsage) {
      action = "review";
      notes.push("no employee reference exists in the old system; keep or drop?");
    } else if (count > 0) {
      action = "keep";
      if (duplicateOf.has(String(row.id))) notes.push("survivor of a duplicate group");
    } else {
      action = "review";
      notes.push("not used by any employee; keep or drop?");
    }
    if (fixedBySpelling) notes.push("spelling corrected: please confirm");
    if (/\(CONFIRM\)/.test(proposed)) notes.push("guessed wording: confirm the official name");
    return {
      legacy_id: row.id,
      parent_legacy_id: row.parentId ?? "",
      original,
      proposed: proposed.replace(/\s*\(CONFIRM\)/, ""),
      extra: row.extra ?? "",
      issues: issues.join(" "),
      used_by: count,
      action,
      note: notes.join("; "),
    };
  });
}

// Per-master line of summary.csv.
export function summarize(key, reviewRows, extra = {}) {
  const count = (predicate) => reviewRows.filter(predicate).length;
  return {
    master: key,
    rows: reviewRows.length,
    used: count((row) => Number(row.used_by) > 0),
    keep: count((row) => row.action === "keep"),
    merge: count((row) => String(row.action).startsWith("merge:")),
    review: count((row) => row.action === "review"),
    drop: count((row) => row.action === "drop"),
    with_issues: count((row) => row.issues !== ""),
    ...extra,
  };
}

// A kept child needs its parent: every parent row that a "keep" child points to becomes "keep" (a merged parent keeps its
// survivor instead). Returns new parent rows; the input is not changed.
export function cascadeParents(parentRows, childRows) {
  const needed = new Set(childRows.filter((row) => row.action === "keep" && row.parent_legacy_id !== "").map((row) => String(row.parent_legacy_id)));
  const byId = new Map(parentRows.map((row) => [String(row.legacy_id), row]));
  const target = (id) => {
    const row = byId.get(String(id));
    return row && String(row.action).startsWith("merge:") ? String(row.action).slice(6) : String(id);
  };
  const wanted = new Set([...needed].map(target));
  return parentRows.map((row) =>
    wanted.has(String(row.legacy_id)) && (row.action === "review" || row.action === "drop")
      ? { ...row, action: "keep", note: [row.note, "parent of a kept row"].filter(Boolean).join("; ") }
      : row,
  );
}
