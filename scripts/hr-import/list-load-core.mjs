// The testable core of load-lists.mjs: plans (extract-lists.mjs) -> CHAMS person_qualifications, person_registrations, person_experience,
// person_relatives. No file or argument handling here. `conn` is a mysql2/promise connection to the CHAMS database (UTC session). Design:
// doc/plan/design-hrm-profile-import-lists.md. One transaction PER PERSON AND SECTION. Idempotency rule: a section is imported for a person only when
// the person has NO row in its table (imported or typed in the app); otherwise it is reported `skipped: has_rows`. Output has ids and codes only.
import { dedupeKey } from "../../src/features/hr-master/import/clean.js";
import { buildListWrites, mergeListPlans } from "../../src/features/profile/import/list-plan.js";

export const SECTIONS = ["qualifications", "registrations", "experience", "relatives"];
// Fixed column lists: the only identifiers that ever reach an INSERT.
const TARGET = {
  qualifications: { table: "person_qualifications", columns: ["education_level_id", "course_id", "specialization_id", "board_id", "university_id", "year", "mark_or_grade", "pass_fail"] },
  registrations: { table: "person_registrations", columns: ["registration_council_id", "registration_no", "valid_until", "renewal_challan_no", "renewal_valid_until"] },
  experience: { table: "person_experience", columns: ["institution", "is_own_hospital", "designation", "from_on", "to_on", "total_years"] },
  relatives: { table: "person_relatives", columns: ["relation", "name", "sex", "approx_age", "mobile", "address", "mrd_number"] },
};

const chunks = (list, size = 500) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

// `aliases`: { education_levels | courses | specializations | boards | universities | registration_councils: Map<legacyId, canonicalLegacyId> }.
async function loadMaps(conn, campusId, aliases = {}) {
  const byLegacy = async (table) => new Map((await conn.query(`SELECT id, legacy_id FROM ${table} WHERE campus_id = ? AND legacy_id IS NOT NULL`, [campusId]))[0].map((r) => [Number(r.legacy_id), Number(r.id)]));
  const fold = (map, merged) => {
    for (const [from, to] of merged ?? []) if (!map.has(from) && map.has(to)) map.set(from, map.get(to));
    return map;
  };
  const [levels] = await conn.query("SELECT id, name FROM education_levels WHERE campus_id = ?", [campusId]);
  const levelId = (name) => Number(levels.find((l) => dedupeKey(l.name) === dedupeKey(name))?.id ?? 0) || null;
  const tenth = levelId("10th");
  const nursing = levelId("BSc Nursing");
  const courseId = async (level, name) => {
    if (!level) return null;
    const [rows] = await conn.query("SELECT id, name FROM courses WHERE education_level_id = ?", [level]);
    return Number(rows.find((c) => dedupeKey(c.name) === dedupeKey(name))?.id ?? 0) || null;
  };
  const [councils] = await conn.query("SELECT id, name FROM registration_councils WHERE campus_id = ?", [campusId]);
  return {
    levelByLegacy: fold(await byLegacy("education_levels"), aliases.education_levels),
    courseByLegacy: fold(await byLegacy("courses"), aliases.courses),
    specializationByLegacy: fold(await byLegacy("specializations"), aliases.specializations),
    boardByLegacy: fold(await byLegacy("boards"), aliases.boards),
    universityByLegacy: fold(await byLegacy("universities"), aliases.universities),
    councilByLegacy: fold(await byLegacy("registration_councils"), aliases.registration_councils),
    sslcCourseId: await courseId(tenth, "SSLC (10th Standard)"),
    nursingCourseId: await courseId(nursing, "B.Sc Nursing"),
    levelIds: { tenth, nursing },
    otherCouncilId: Number(councils.find((c) => dedupeKey(c.name) === dedupeKey("Other"))?.id ?? 0) || null,
  };
}

// Returns { counts: { [section]: { total, loaded, skipped, rejected, rows } }, report: [...] }.
export async function loadLists(conn, entries, { apply = false, campusId, limit = Infinity, sections = SECTIONS, aliases = {} } = {}) {
  const counts = Object.fromEntries(sections.map((s) => [s, { total: 0, loaded: 0, skipped: 0, rejected: 0, rows: 0 }]));
  const report = [];

  const personByEmId = new Map();
  for (const part of chunks([...new Set(entries.map((e) => Number(e.emId)))])) {
    const [rows] = await conn.query("SELECT emp_id, person_id FROM employments WHERE campus_id = ? AND emp_id IN (?)", [campusId, part]);
    for (const r of rows) personByEmId.set(Number(r.emp_id), Number(r.person_id));
  }
  const byPerson = new Map();
  for (const e of [...entries].sort((a, b) => a.emId - b.emId)) {
    const personId = personByEmId.get(Number(e.emId));
    if (!personId) {
      for (const section of sections) {
        if (!(e[section] ?? []).length) continue;
        counts[section].total += 1;
        counts[section].skipped += 1;
        report.push({ em_ids: e.emId, person_id: "", section, result: "skipped", reason: "no_person", rows: 0 });
      }
      continue;
    }
    (byPerson.get(personId) ?? byPerson.set(personId, []).get(personId)).push(e);
  }

  const maps = await loadMaps(conn, campusId, aliases);
  const loadedBySection = Object.fromEntries(sections.map((s) => [s, 0]));
  let considered = 0;
  for (const [personId, plans] of byPerson) {
    if (considered >= limit) break;
    considered += 1;
    const merged = mergeListPlans(plans);
    const writes = buildListWrites(merged, maps);
    const emList = plans.map((p) => p.emId).join(" ");

    for (const section of sections) {
      if (!merged[section].length) continue; // nothing in the legacy data for this section
      const { table, columns } = TARGET[section];
      const rows = writes[section];
      counts[section].total += 1;
      const done = (result, reason, n = 0) => {
        counts[section][result === "loaded" || result === "would load" ? "loaded" : result] += 1;
        counts[section].rows += n;
        report.push({ em_ids: emList, person_id: personId, section, result, reason, rows: n, issues: [...new Set(writes.issues.filter((i) => i.field === section).map((i) => i.code))].join(" ") });
      };
      if (!rows.length) {
        done("skipped", "all_dropped");
        continue;
      }
      if (apply) await conn.beginTransaction();
      try {
        const [found] = await conn.query(`SELECT COUNT(*) AS n FROM ${table} WHERE person_id = ?`, [personId]);
        if (Number(found[0].n) > 0) {
          if (apply) await conn.rollback();
          done("skipped", "has_rows");
          continue;
        }
        if (apply) {
          for (const row of rows) {
            await conn.execute(`INSERT INTO ${table} (person_id, ${columns.join(", ")}) VALUES (?, ${columns.map(() => "?").join(", ")})`, [personId, ...columns.map((c) => row[c] ?? null)]);
          }
          await conn.commit();
        }
        loadedBySection[section] += 1;
        done(apply ? "loaded" : "would load", "", rows.length);
      } catch (error) {
        if (apply) await conn.rollback();
        done("rejected", error?.code ?? "error"); // never the message: it can quote a value
      }
    }
  }

  if (apply) {
    for (const section of sections) {
      if (!loadedBySection[section]) continue;
      await conn.execute("INSERT INTO audit_events (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, new_values) VALUES (NULL, ?, 'IMPORT', ?, NULL, ?, ?)", [
        campusId,
        TARGET[section].table,
        `Profile ${section} imported from the legacy system (${loadedBySection[section]} people)`,
        JSON.stringify(counts[section]),
      ]);
    }
  }
  return { counts, report };
}

export const balanced = (counts) => Object.values(counts).every((c) => c.total === c.loaded + c.skipped + c.rejected);
