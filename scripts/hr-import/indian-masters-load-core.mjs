// The testable core of load-indian-masters.mjs: the reviewed rows of indian-masters.review.csv -> the HR master tables. `conn` is a mysql2/promise
// connection to the CHAMS database. Insert-only: a name that already exists (compared with dedupeKey: case, spacing and punctuation ignored) is never
// added or changed, rows get no legacy id, one transaction and one audit event per master (counts only).
import { dedupeKey } from "../../src/features/hr-master/import/clean.js";

const TABLE = { specialization: "specializations", university: "universities", board: "boards", "registration council": "registration_councils", course: "courses" };
const TITLE = { specialization: "Specializations", university: "Universities", board: "Boards", "registration council": "Registration councils", course: "Courses" };

// rows: { kind, parent, name, action }[]. Returns { counts: { kind: { inserted, exists, skipped, rejected } }, report: [...] }.
export async function loadIndianMasters(conn, rows, { apply = false, campusId }) {
  const counts = {};
  const report = [];
  const bump = (kind, key) => {
    counts[kind] ??= { inserted: 0, exists: 0, skipped: 0, rejected: 0 };
    counts[kind][key] += 1;
  };
  const note = (row, result, reason = "") => report.push({ kind: row.kind, parent: row.parent ?? "", name: row.name, result, reason });

  const [levels] = await conn.query("SELECT id, name FROM education_levels WHERE campus_id = ?", [campusId]);
  const levelByKey = new Map(levels.map((l) => [dedupeKey(l.name), Number(l.id)]));

  for (const kind of Object.keys(TABLE)) {
    const mine = rows.filter((r) => r.kind === kind);
    if (!mine.length) continue;
    const table = TABLE[kind];
    // The names already held, per parent for courses (a course is unique inside its education level).
    const held = new Map();
    const heldFor = async (levelId) => {
      const scope = kind === "course" ? levelId : 0;
      if (!held.has(scope)) {
        const [existing] = kind === "course"
          ? await conn.query("SELECT name FROM courses WHERE education_level_id = ?", [levelId])
          : await conn.query(`SELECT name FROM ${table} WHERE campus_id = ?`, [campusId]);
        held.set(scope, new Set(existing.map((e) => dedupeKey(e.name))));
      }
      return held.get(scope);
    };

    if (apply) await conn.beginTransaction();
    try {
      let added = 0;
      for (const row of mine) {
        const name = String(row.name ?? "").replace(/\s+/g, " ").trim();
        if (String(row.action ?? "").trim().toLowerCase() !== "keep") {
          bump(kind, "skipped");
          note(row, "skipped", "action_not_keep");
          continue;
        }
        if (!name || name.length > 150) {
          bump(kind, "rejected");
          note(row, "rejected", "bad_name");
          continue;
        }
        let levelId = null;
        if (kind === "course") {
          levelId = levelByKey.get(dedupeKey(row.parent)) ?? null;
          if (!levelId) {
            bump(kind, "rejected");
            note(row, "rejected", "no_parent");
            continue;
          }
        }
        const names = await heldFor(levelId);
        const key = dedupeKey(name);
        if (names.has(key)) {
          bump(kind, "exists");
          note(row, "exists");
          continue;
        }
        if (apply) {
          if (kind === "course") await conn.execute("INSERT INTO courses (campus_id, education_level_id, name) VALUES (?, ?, ?)", [campusId, levelId, name]);
          else await conn.execute(`INSERT INTO ${table} (campus_id, name) VALUES (?, ?)`, [campusId, name]);
        }
        names.add(key);
        added += 1;
        bump(kind, "inserted");
        note(row, apply ? "inserted" : "would insert");
      }
      if (apply && added > 0) {
        await conn.execute("INSERT INTO audit_events (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, new_values) VALUES (NULL, ?, 'IMPORT', ?, NULL, ?, ?)", [
          campusId,
          table,
          `${TITLE[kind]}: reference data added (${added} added)`,
          JSON.stringify(counts[kind]),
        ]);
      }
      if (apply) await conn.commit();
    } catch (error) {
      if (apply) await conn.rollback();
      // The whole master rolls back: what it had inserted is reported rejected (code only, never the message) and its counts are recomputed.
      for (const r of report.filter((x) => x.kind === kind && (x.result === "inserted" || x.result === "would insert"))) {
        r.result = "rejected";
        r.reason = error?.code ?? "error";
      }
      const key = { inserted: "inserted", exists: "exists", skipped: "skipped", rejected: "rejected" };
      counts[kind] = { inserted: 0, exists: 0, skipped: 0, rejected: 0 };
      for (const r of report.filter((x) => x.kind === kind)) counts[kind][key[r.result] ?? "inserted"] += 1;
    }
  }
  return { counts, report };
}
