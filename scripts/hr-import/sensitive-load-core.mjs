// The testable core of load-sensitive.mjs / verify-sensitive.mjs: legacy plans (IN MEMORY, see sensitive-plan.js) -> CHAMS person_statutory and
// person_bank. No file or argument handling here. `conn` is a mysql2/promise connection to the CHAMS database (UTC session). Design:
// doc/plan/design-hrm-profile-import-sensitive.md (owner decisions of 2026-11-22). Rules:
//  - the app's own crypto (profile-crypto.js: encryptValue, hashValue, last4) and field schemas (via the planner), so formats, HMAC hash, last4
//    and encryption are identical to a value saved in the app;
//  - a section is imported for a person only when the person has NO row in its table (INSERT, never upsert); one transaction per person and
//    section: row + person_profile_sections token + one IMPORT audit row (field NAMES and issue codes only);
//  - a PAN held by several people: none of the group gets it (planner); a PAN already in CHAMS on another person: not written (duplicate_pan_existing);
//  - nothing here returns, logs or stores a value, a hash or a ciphertext: results hold counts, em_ids, person ids, field names and codes.
import { randomInt } from "node:crypto";
import { decryptValue, encryptValue, hashValue, last4 } from "../../src/lib/profile/profile-crypto.js";
import { applyBank, bankFields, buildBankIndex, dropDuplicateHashes, mergeSensitivePlans, sectionOfField, statutoryFields, survivorsOf } from "../../src/features/profile/import/sensitive-plan.js";

export const SECTIONS = ["statutory", "bank"];
const TABLE = { statutory: "person_statutory", bank: "person_bank" };
const TOKEN = { statutory: "STATUTORY", bank: "BANK" };
const PUBLISHED_DEV_KEY = Buffer.alloc(32, 11).toString("base64");

// number key -> stored columns (the same names statutoryService / sensitiveRepository use)
const STAT_NUMBER_COLUMNS = {
  pan: { enc: "pan_enc", last4: "pan_last4", hash: "pan_hash", kind: "pan" },
  passport: { enc: "passport_enc", last4: "passport_last4" },
  pfNo: { enc: "pf_no_enc", last4: "pf_no_last4" },
  uan: { enc: "uan_enc", last4: "uan_last4" },
  esiNo: { enc: "esi_no_enc", last4: "esi_no_last4" },
};
const STATUS_COLUMNS = { pfStatus: "pf_status", esiStatus: "esi_status" };

// Refuses a missing, malformed or published development key. The message never contains the key.
export function assertEncryptionReady(env = process.env) {
  const raw = String(env.PROFILE_ENCRYPTION_KEY ?? "").trim();
  if (!raw) throw new Error("PROFILE_ENCRYPTION_KEY is not set: refusing to run.");
  if (raw === PUBLISHED_DEV_KEY) throw new Error("PROFILE_ENCRYPTION_KEY is the published development key: refusing to run.");
  try {
    hashValue("probe", env);
  } catch {
    throw new Error("PROFILE_ENCRYPTION_KEY is not a valid key: refusing to run.");
  }
}

const chunks = (list, size = 500) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const dayOf = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? ""));

// Counts per field and kind over every planned legacy employee (no values): { field: { valid, empty, bad, "placeholder:x", "length:<6"... } }.
export function summariseStats(entries) {
  const out = {};
  for (const entry of entries) {
    for (const s of entry.stats) {
      const bucket = (out[s.field] ??= {});
      bucket[s.kind] = (bucket[s.kind] ?? 0) + 1;
      if (s.length) bucket[`bad_length:${s.length}`] = (bucket[`bad_length:${s.length}`] ?? 0) + 1;
    }
  }
  return out;
}

// entries (planSensitive output) -> persons (merged, bank resolved, duplicate PANs dropped) + the entries whose Emp ID has no person.
export async function preparePeople(conn, entries, { campusId, legacyBanks = [] }) {
  const meta = new Map();
  for (const part of chunks([...new Set(entries.map((e) => Number(e.emId)))])) {
    const [rows] = await conn.query("SELECT emp_id, person_id, started_on FROM employments WHERE campus_id = ? AND emp_id IN (?)", [campusId, part]);
    for (const r of rows) meta.set(Number(r.emp_id), { personId: Number(r.person_id), startedOn: dayOf(r.started_on) });
  }
  const byPerson = new Map();
  const noPerson = [];
  for (const entry of entries) {
    const m = meta.get(Number(entry.emId));
    if (!m) {
      noPerson.push(entry);
      continue;
    }
    (byPerson.get(m.personId) ?? byPerson.set(m.personId, []).get(m.personId)).push({ entry, startedOn: m.startedOn });
  }
  const [banks] = await conn.query("SELECT id, name, legacy_id FROM banks WHERE campus_id = ?", [campusId]);
  const index = buildBankIndex(banks, legacyBanks);
  const people = [];
  for (const [personId, list] of [...byPerson].sort((a, b) => a[0] - b[0])) {
    // latest employment first: later start date, then the higher Emp ID
    list.sort((a, b) => (a.startedOn === b.startedOn ? b.entry.emId - a.entry.emId : a.startedOn < b.startedOn ? 1 : -1));
    const person = mergeSensitivePlans(list.map((l) => l.entry));
    person.personId = personId;
    applyBank(person, index);
    people.push(person);
  }
  const conflicts = dropDuplicateHashes(people);
  return { people, noPerson, conflicts };
}

function statutoryColumns(person, { skipPan = false } = {}) {
  const s = person.statutory;
  const columns = {};
  for (const [key, c] of Object.entries(STAT_NUMBER_COLUMNS)) {
    if (!s[key] || (key === "pan" && skipPan)) continue;
    columns[c.enc] = encryptValue(s[key]);
    columns[c.last4] = last4(s[key]);
    if (c.hash) columns[c.hash] = hashValue(s[key], undefined, c.kind);
  }
  for (const [key, column] of Object.entries(STATUS_COLUMNS)) columns[column] = s[key] === 1 ? 1 : 0;
  return columns;
}

function bankColumns(person) {
  const b = person.bank;
  const columns = {};
  if (b.bankId) columns.bank_id = b.bankId;
  if (b.accountNo) {
    columns.account_no_enc = encryptValue(b.accountNo);
    columns.account_no_last4 = last4(b.accountNo);
  }
  if (b.ifsc) columns.ifsc = b.ifsc;
  return columns;
}

// Returns { counts: { [section]: { total, loaded, skipped, rejected } }, report, exceptions, conflicts, stats, unmappedBanks, people }.
// `entries` = every planned legacy employee (duplicate detection must see all of them); emId / limit narrow only what is WRITTEN.
export async function loadSensitive(conn, entries, { apply = false, campusId, limit = Infinity, sections = SECTIONS, emId = null, legacyBanks = [] } = {}) {
  assertEncryptionReady();
  const counts = Object.fromEntries(sections.map((s) => [s, { total: 0, loaded: 0, skipped: 0, rejected: 0 }]));
  const report = [];
  const { people, noPerson, conflicts } = await preparePeople(conn, entries, { campusId, legacyBanks });

  for (const entry of noPerson) {
    if (emId && String(entry.emId) !== String(emId)) continue;
    for (const section of sections) {
      if (!entry.touched[section]) continue;
      counts[section].total += 1;
      counts[section].skipped += 1;
      report.push({ em_ids: entry.emId, person_id: "", section, result: "skipped", reason: "no_person", fields: "", flagged: "" });
    }
  }

  let scope = people.filter((p) => sections.some((s) => p.touched[s]));
  if (emId) scope = scope.filter((p) => p.emIds.some((e) => String(e) === String(emId)));
  scope = scope.slice(0, limit);

  const exceptions = [];
  const unmappedBanks = {};
  const loadedBySection = Object.fromEntries(sections.map((s) => [s, 0]));
  for (const person of scope) {
    const emList = person.emIds.join(" ");
    if (person.bank.unmappedSlno) unmappedBanks[person.bank.unmappedSlno] = (unmappedBanks[person.bank.unmappedSlno] ?? 0) + 1;

    for (const section of sections) {
      if (!person.touched[section]) continue;
      counts[section].total += 1;
      const survivors = survivorsOf(person, section);
      const flaggedOf = () => [...new Set(person.issues.filter((i) => sectionOfField(i.field) === section).map((i) => i.code))].join(" ");
      const done = (result, reason, fields = []) => {
        counts[section][result === "loaded" || result === "would load" ? "loaded" : result] += 1;
        report.push({ em_ids: emList, person_id: person.personId, section, result, reason, fields: fields.join(" "), flagged: flaggedOf() });
      };
      if (!survivors.length) {
        done("skipped", "all_dropped");
        continue;
      }
      if (apply) await conn.beginTransaction();
      try {
        const [found] = await conn.query(`SELECT COUNT(*) AS n FROM ${TABLE[section]} WHERE person_id = ?`, [person.personId]);
        if (Number(found[0].n) > 0) {
          if (apply) await conn.rollback();
          done("skipped", "has_rows");
          continue;
        }
        let columns;
        let fields = survivors;
        if (section === "statutory") {
          let skipPan = false;
          if (person.statutory.pan) {
            const hash = hashValue(person.statutory.pan, undefined, "pan");
            const [owner] = await conn.query("SELECT person_id FROM person_statutory WHERE pan_hash = ? AND person_id <> ? LIMIT 1", [hash, person.personId]);
            if (owner.length) {
              skipPan = true;
              person.issues.push({ emId: person.emIds[0], code: "duplicate_pan_existing", field: "pan" });
              fields = fields.filter((f) => f !== "pan");
            }
          }
          if (!fields.length) {
            if (apply) await conn.rollback();
            done("skipped", "all_dropped");
            continue;
          }
          columns = statutoryColumns(person, { skipPan });
        } else {
          columns = bankColumns(person);
        }
        if (apply) {
          const names = Object.keys(columns);
          await conn.execute(`INSERT INTO ${TABLE[section]} (person_id, ${names.join(", ")}, created_by, updated_by) VALUES (?, ${names.map(() => "?").join(", ")}, NULL, NULL)`, [person.personId, ...names.map((n) => columns[n])]);
          await conn.execute(
            `INSERT INTO person_profile_sections (person_id, section, updated_at, updated_by) VALUES (?, ?, NOW(3), NULL)
             ON DUPLICATE KEY UPDATE updated_at = GREATEST(NOW(3), updated_at + INTERVAL 1000 MICROSECOND), updated_by = NULL`,
            [person.personId, TOKEN[section]],
          );
          await conn.execute("INSERT INTO audit_events (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, new_values) VALUES (NULL, ?, 'IMPORT', ?, ?, ?, ?)", [
            campusId,
            TABLE[section],
            person.personId,
            `Profile import: ${section} details`,
            JSON.stringify({ source: "medi_hrm", fields, flagged: flaggedOf().split(" ").filter(Boolean) }), // names and codes only
          ]);
          await conn.commit();
        }
        loadedBySection[section] += 1;
        done(apply ? "loaded" : "would load", "", fields);
      } catch (error) {
        if (apply) await conn.rollback();
        done("rejected", error?.code ?? "error"); // never the message: it can quote a value
      }
    }
    for (const issue of person.issues) exceptions.push({ em_id: issue.emId, code: issue.code, field: issue.field });
  }

  if (apply) {
    for (const section of sections) {
      if (!loadedBySection[section]) continue;
      await conn.execute("INSERT INTO audit_events (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, new_values) VALUES (NULL, ?, 'IMPORT', ?, NULL, ?, ?)", [
        campusId,
        TABLE[section],
        `Profile ${section} details imported from the legacy system (${loadedBySection[section]} people)`,
        JSON.stringify(counts[section]),
      ]);
    }
  }
  return { counts, report, exceptions, conflicts, stats: summariseStats(entries), unmappedBanks, peopleInScope: scope.length };
}

export const balanced = (counts) => Object.values(counts).every((c) => c.total === c.loaded + c.skipped + c.rejected);

// ---- verification (read-only on CHAMS) ----
// Re-derives the expected values IN MEMORY, counts expected vs present per section and, for a random sample of imported rows, decrypts and
// compares each stored value (and the PAN hash, last4) with the plan. Returns counts only.
export async function verifySensitive(conn, entries, { campusId, legacyBanks = [], sections = SECTIONS, sample = 20 } = {}) {
  assertEncryptionReady();
  const { people } = await preparePeople(conn, entries, { campusId, legacyBanks });
  const summary = {};
  let unexplained = 0;
  let mismatches = 0;

  for (const section of sections) {
    const expected = people.filter((p) => survivorsOf(p, section).length);
    const rows = new Map();
    for (const part of chunks(expected.map((p) => p.personId))) {
      const [found] = await conn.query(`SELECT * FROM ${TABLE[section]} WHERE person_id IN (?)`, [part]);
      for (const r of found) rows.set(Number(r.person_id), r);
    }
    const line = { "people expected": expected.length, "people with a row": 0, "no row, explained": 0, "no row, unexplained": 0, "typed in the app (not compared)": 0, "sampled": 0, "sample matches": 0, "sample mismatches": 0 };
    const imported = [];
    for (const person of expected) {
      const row = rows.get(person.personId);
      if (!row) {
        let explained = false;
        if (section === "statutory" && statutoryFields(person).join() === "pan") {
          const [owner] = await conn.query("SELECT person_id FROM person_statutory WHERE pan_hash = ? AND person_id <> ? LIMIT 1", [hashValue(person.statutory.pan, undefined, "pan"), person.personId]);
          explained = owner.length > 0;
        }
        line[explained ? "no row, explained" : "no row, unexplained"] += 1;
        if (!explained) unexplained += 1;
        continue;
      }
      line["people with a row"] += 1;
      if (row.created_by === null && row.updated_by === null) imported.push({ person, row });
      else line["typed in the app (not compared)"] += 1;
    }
    for (let i = imported.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1);
      [imported[i], imported[j]] = [imported[j], imported[i]];
    }
    for (const { person, row } of imported.slice(0, sample)) {
      line.sampled += 1;
      const ok = await sameRow(conn, section, person, row);
      line[ok ? "sample matches" : "sample mismatches"] += 1;
      if (!ok) mismatches += 1;
    }
    summary[section] = line;
  }
  return { summary, unexplained, mismatches };
}

function sameEncrypted(stored, expected) {
  try {
    return decryptValue(stored) === expected;
  } catch {
    return false;
  }
}

async function sameRow(conn, section, person, row) {
  if (section === "bank") {
    const b = person.bank;
    if ((b.bankId ?? null) !== (row.bank_id === null ? null : Number(row.bank_id))) return false;
    if ((b.ifsc ?? null) !== (row.ifsc ?? null)) return false;
    if (b.accountNo) return sameEncrypted(row.account_no_enc, b.accountNo) && (row.account_no_last4 ?? "") === last4(b.accountNo);
    return !row.account_no_enc;
  }
  const s = person.statutory;
  for (const [key, c] of Object.entries(STAT_NUMBER_COLUMNS)) {
    if (!s[key]) {
      if (row[c.enc]) return false;
      continue;
    }
    if (!row[c.enc]) {
      if (key === "pan") {
        // legitimately absent when another person already held it in CHAMS at load time
        const [owner] = await conn.query("SELECT person_id FROM person_statutory WHERE pan_hash = ? AND person_id <> ? LIMIT 1", [hashValue(s.pan, undefined, "pan"), person.personId]);
        if (owner.length) continue;
      }
      return false;
    }
    if (!sameEncrypted(row[c.enc], s[key]) || (row[c.last4] ?? "") !== last4(s[key])) return false;
    if (c.hash && row[c.hash] !== hashValue(s[key], undefined, c.kind)) return false;
  }
  for (const [key, column] of Object.entries(STATUS_COLUMNS)) if (Number(row[column]) !== (s[key] === 1 ? 1 : 0)) return false;
  return true;
}

export { bankFields, statutoryFields };
