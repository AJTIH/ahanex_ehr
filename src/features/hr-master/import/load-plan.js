// Plans the load of ONE master from its approved review CSV into CHAMS. Pure: no I/O, no database.
// The CLI (scripts/hr-import/load.mjs) reads the CSV, asks MySQL what is already there, calls this, then writes the plan.
import { dedupeKey } from "./clean.js";

const MAX_NAME = 150;
const NAME_KEY = (parentId, name) => `${parentId ?? ""}|${dedupeKey(name)}`;

// rows:            parsed review CSV lines of this master (legacy_id, parent_legacy_id, proposed, extra, action, ...)
// existing:        rows already in CHAMS for this campus: [{ id, legacyId|null, name, parentId|null, extra|null, editedInApp? }]
// parentIdByLegacy Map<string legacy parent id, CHAMS parent id | "new:<legacy>"> — a merged parent already maps to its survivor
// options:         { hasParent: boolean, extraPattern: RegExp|null }
// Returns { inserts, updates, skips, rejects, warnings, mergedInto } — every input row ends up in exactly one of
// inserts / updates / skips / rejects, so the counts reconcile (in = inserted + updated + skipped + rejected).
export function buildLoadPlan(rows, existing, parentIdByLegacy, { hasParent = false, extraPattern = null } = {}) {
  const plan = { inserts: [], updates: [], skips: [], rejects: [], warnings: [], mergedInto: new Map() };
  const rowById = new Map(rows.map((row) => [String(row.legacy_id), row]));
  const existingByLegacy = new Map(existing.filter((e) => e.legacyId !== null && e.legacyId !== undefined).map((e) => [String(e.legacyId), e]));
  const existingByName = new Map(existing.map((e) => [NAME_KEY(e.parentId, e.name), e]));
  const claimed = new Map(); // name key -> legacy id of the kept row that took it in this run

  for (const row of rows) {
    const legacyId = String(row.legacy_id);
    const action = String(row.action ?? "").trim();
    const reject = (reason) => plan.rejects.push({ legacyId, reason, row });
    const skip = (reason) => plan.skips.push({ legacyId, reason });

    if (action.startsWith("merge:")) {
      const survivor = rowById.get(action.slice(6));
      if (!survivor || String(survivor.action).trim() !== "keep") reject("merge_survivor_not_kept");
      else {
        plan.mergedInto.set(legacyId, action.slice(6));
        skip(`merged into ${action.slice(6)}`);
      }
      continue;
    }
    if (action !== "keep") {
      skip(action === "" ? "no action" : action); // drop, review, anything else the owner left
      continue;
    }

    const name = String(row.proposed ?? "").trim().replace(/\s+/g, " ");
    if (!name) { reject("empty_name"); continue; }
    if (name.length > MAX_NAME) { reject("name_too_long"); continue; }

    let parentId = null;
    if (hasParent) {
      const key = String(row.parent_legacy_id ?? "").trim();
      parentId = key === "" ? undefined : parentIdByLegacy.get(key);
      if (parentId === undefined) { reject("parent_not_loaded"); continue; }
    }

    let extra = null;
    const rawExtra = String(row.extra ?? "").trim();
    if (extraPattern && rawExtra) {
      if (extraPattern.test(rawExtra)) extra = rawExtra;
      else plan.warnings.push({ legacyId, reason: `invalid extra value "${rawExtra}" left empty` });
    }

    const key = NAME_KEY(parentId, name);
    const taken = claimed.get(key);
    if (taken !== undefined) {
      reject("duplicate_after_clean");
      plan.mergedInto.set(legacyId, taken); // its children resolve to the row that kept the name
      continue;
    }
    const sameName = existingByName.get(key);
    const mine = existingByLegacy.get(legacyId);
    if (sameName && (!mine || sameName.id !== mine.id)) { reject("name_exists_in_chams"); continue; }
    claimed.set(key, legacyId);

    if (mine && mine.editedInApp) {
      skip("edited_in_app"); // someone changed it in the app since the import: the CSV must not write over it
      continue;
    }
    if (mine) {
      if (extra === null && mine.extra) extra = mine.extra; // an empty CSV cell never blanks a value that is already there
      const same = mine.name === name && String(mine.parentId ?? "") === String(parentId ?? "") && (mine.extra ?? null) === extra;
      if (same) skip("unchanged");
      else plan.updates.push({ id: mine.id, legacyId, name, parentId, extra });
    } else {
      plan.inserts.push({ legacyId, name, parentId, extra });
    }
  }
  return plan;
}

// legacy id -> CHAMS id for the children of this master: own rows (existing or just inserted) plus the rows merged into them.
export function buildIdMap(plan, existing, insertedIdByLegacy) {
  const idByLegacy = new Map();
  for (const e of existing) if (e.legacyId !== null && e.legacyId !== undefined) idByLegacy.set(String(e.legacyId), e.id);
  for (const [legacyId, id] of insertedIdByLegacy) idByLegacy.set(String(legacyId), id);
  // A merged row follows its survivor; a survivor can itself have been merged (rejected as a duplicate), so follow the chain.
  for (const merged of plan.mergedInto.keys()) {
    let target = String(plan.mergedInto.get(merged));
    for (let depth = 0; depth < 5 && !idByLegacy.has(target) && plan.mergedInto.has(target); depth += 1) target = String(plan.mergedInto.get(target));
    if (idByLegacy.has(target)) idByLegacy.set(String(merged), idByLegacy.get(target));
  }
  return idByLegacy;
}

export function reconcile(rows, plan) {
  const inserted = plan.inserts.length;
  const updated = plan.updates.length;
  const skipped = plan.skips.length;
  const rejected = plan.rejects.length;
  return { in: rows.length, inserted, updated, skipped, rejected, balanced: rows.length === inserted + updated + skipped + rejected };
}
