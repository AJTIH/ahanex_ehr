// The testable core of load-profiles.mjs: plans (extract-profiles.mjs) -> CHAMS person_profiles, person_addresses, person_languages.
// No file or argument handling here. `conn` is a mysql2/promise connection to the CHAMS database (UTC session). Design:
// doc/plan/design-hrm-profile-import-personal.md. One transaction PER PERSON; only MISSING rows are inserted: a row that exists is never
// changed, and one with updated_by set (edited in the app) is counted as "edited_in_app". Output has ids and codes only, never values.
import { buildProfileWrites, mergePlansForPerson } from "../../src/features/profile/import/profile-plan.js";

const chunks = (list, size = 500) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

// `aliases`: { religions | blood_groups | localities: Map<legacyId, canonicalLegacyId> } from the master import's own load reports ("merged into N"):
// a legacy id the master load folded into another row still means that row.
async function loadMaps(conn, campusId, aliases = {}) {
  const byLegacy = async (table) => new Map((await conn.query(`SELECT id, legacy_id FROM ${table} WHERE campus_id = ? AND legacy_id IS NOT NULL`, [campusId]))[0].map((r) => [Number(r.legacy_id), Number(r.id)]));
  const [localities] = await conn.query(
    `SELECT l.id, l.legacy_id, l.district_id, d.state_id FROM localities l JOIN districts d ON d.id = l.district_id WHERE l.campus_id = ? AND l.legacy_id IS NOT NULL`,
    [campusId],
  );
  const maps = {
    religionIdByLegacy: await byLegacy("religions"),
    bloodIdByLegacy: await byLegacy("blood_groups"),
    localityByLegacy: new Map(localities.map((r) => [Number(r.legacy_id), { id: Number(r.id), districtId: Number(r.district_id), stateId: Number(r.state_id) }])),
  };
  const fold = (map, merged) => {
    for (const [from, to] of merged ?? []) if (!map.has(from) && map.has(to)) map.set(from, map.get(to));
  };
  fold(maps.religionIdByLegacy, aliases.religions);
  fold(maps.bloodIdByLegacy, aliases.blood_groups);
  fold(maps.localityByLegacy, aliases.localities);
  return maps;
}

// What the person already has, so only the missing rows are written.
async function existingRows(conn, personId) {
  const [profiles] = await conn.query("SELECT updated_by FROM person_profiles WHERE person_id = ?", [personId]);
  const [addresses] = await conn.query("SELECT kind, updated_by FROM person_addresses WHERE person_id = ?", [personId]);
  const [languages] = await conn.query("SELECT language_code, updated_by FROM person_languages WHERE person_id = ?", [personId]);
  return { profile: profiles[0] ?? null, addresses, languages };
}

const hasValue = (profile) => Object.values(profile).some((v) => v !== null && v !== undefined);

// Returns { counts: { total, loaded, unchanged, skipped, rejected }, report: [...], conflicts: [...] }.
export async function loadProfiles(conn, entries, { apply = false, campusId, limit = Infinity, aliases = {} }) {
  const counts = { total: 0, loaded: 0, unchanged: 0, skipped: 0, rejected: 0 };
  const report = [];
  const conflicts = [];

  const personByEmId = new Map();
  const emIds = [...new Set(entries.map((e) => Number(e.emId)))];
  for (const part of chunks(emIds)) {
    const [rows] = await conn.query("SELECT emp_id, person_id FROM employments WHERE campus_id = ? AND emp_id IN (?)", [campusId, part]);
    for (const r of rows) personByEmId.set(Number(r.emp_id), Number(r.person_id));
  }

  const byPerson = new Map();
  for (const e of [...entries].sort((a, b) => a.emId - b.emId)) {
    const personId = personByEmId.get(Number(e.emId));
    if (!personId) {
      counts.total += 1;
      counts.skipped += 1;
      report.push({ em_ids: e.emId, person_id: "", result: "skipped", reason: "no_person", issues: "" });
      continue;
    }
    (byPerson.get(personId) ?? byPerson.set(personId, []).get(personId)).push(e);
  }

  const maps = await loadMaps(conn, campusId, aliases);
  let considered = 0;
  for (const [personId, plans] of byPerson) {
    if (considered >= limit) break;
    considered += 1;
    counts.total += 1;
    const emList = plans.map((p) => p.emId).join(" ");
    const merged = mergePlansForPerson(plans);
    for (const c of merged.conflicts) conflicts.push({ person_id: personId, field: c.field, em_ids: c.emIds.join(" ") });
    const writes = buildProfileWrites(merged, maps);
    const issues = [...new Set(writes.issues.map((i) => i.code))].join(" ");

    if (apply) await conn.beginTransaction();
    try {
      const have = await existingRows(conn, personId);
      let inserted = 0;
      let editedInApp = false;

      if (have.profile) editedInApp ||= have.profile.updated_by !== null;
      else if (hasValue(writes.profile)) {
        inserted += 1;
        if (apply) {
          await conn.execute("INSERT INTO person_profiles (person_id, date_of_birth, gender, religion_id, blood_group_id, phone) VALUES (?, ?, ?, ?, ?, ?)", [
            personId, writes.profile.date_of_birth, writes.profile.gender, writes.profile.religion_id, writes.profile.blood_group_id, writes.profile.phone,
          ]);
        }
      }
      for (const a of writes.addresses) {
        const found = have.addresses.find((x) => x.kind === a.kind);
        if (found) {
          editedInApp ||= found.updated_by !== null;
          continue;
        }
        inserted += 1;
        if (apply) {
          await conn.execute("INSERT INTO person_addresses (person_id, kind, line1, line2, pincode, state_id, district_id, locality_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
            personId, a.kind, a.line1, a.line2, a.pincode, a.state_id, a.district_id, a.locality_id,
          ]);
        }
      }
      for (const l of writes.languages) {
        const found = have.languages.find((x) => x.language_code === l.language_code);
        if (found) {
          editedInApp ||= found.updated_by !== null;
          continue;
        }
        inserted += 1;
        if (apply) await conn.execute("INSERT INTO person_languages (person_id, language_code, can_read, can_write, can_speak) VALUES (?, ?, ?, ?, ?)", [personId, l.language_code, l.can_read, l.can_write, l.can_speak]);
      }
      if (apply) await conn.commit();

      if (inserted > 0) {
        counts.loaded += 1;
        report.push({ em_ids: emList, person_id: personId, result: apply ? "loaded" : "would load", reason: "", issues });
      } else if (editedInApp) {
        counts.skipped += 1;
        report.push({ em_ids: emList, person_id: personId, result: "skipped", reason: "edited_in_app", issues });
      } else {
        counts.unchanged += 1;
        report.push({ em_ids: emList, person_id: personId, result: "unchanged", reason: "", issues });
      }
    } catch (error) {
      if (apply) await conn.rollback();
      counts.rejected += 1;
      report.push({ em_ids: emList, person_id: personId, result: "rejected", reason: error?.code ?? "error", issues }); // never the message: it can quote a value
    }
  }

  if (apply && counts.loaded > 0) {
    await conn.execute("INSERT INTO audit_events (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, new_values) VALUES (NULL, ?, 'IMPORT', 'persons', NULL, ?, ?)", [
      campusId,
      `Personal, contact and language data imported from the legacy system (${counts.loaded} people)`,
      JSON.stringify(counts),
    ]);
  }
  return { counts, report, conflicts };
}

export const balanced = (counts) => counts.total === counts.loaded + counts.unchanged + counts.skipped + counts.rejected;
