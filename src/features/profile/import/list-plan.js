// Pure planning for the list sections (qualifications, registrations, experience, relatives) of the legacy InteliQo import. No I/O: legacy rows in,
// plans out, plus the merge of a rehired person's plans and the mapping to CHAMS ids. Design: doc/plan/design-hrm-profile-import-lists.md.
import { cleanDay } from "../../employee/import/employee-queries.js";
import { totalYears } from "../lib/list-rules.js";

export const MAX_ROWS = 100;
const RELATIONS = new Map([[1, "Spouse"], [2, "Father"], [3, "Mother"], [6, "Sibling"], [7, "Child"]]);

const text = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const legacyId = (value) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);
const empty = (value) => value === null || value === undefined || String(value).trim() === "";
const issue = (code, field) => ({ code, field });

export function planQualifications(rows, thisYear) {
  const qualifications = [];
  const issues = [];
  for (const row of rows) {
    const educationLegacyId = legacyId(row.em_education);
    if (!educationLegacyId) {
      issues.push(issue("no_education", "qualifications"));
      continue;
    }
    let year = null;
    if (!empty(row.em_year)) {
      const value = Number(row.em_year);
      if (Number.isInteger(value) && value >= 1950 && value <= thisYear) year = value;
      else issues.push(issue("bad_year", "qualifications"));
    }
    const passFail = row.pass_fail === null || row.pass_fail === undefined ? null : Number(row.pass_fail) === 0 ? "PASS" : Number(row.pass_fail) === 1 ? "FAIL" : null;
    qualifications.push({
      educationLegacyId,
      courseLegacyId: legacyId(row.em_course),
      specializationLegacyId: legacyId(row.em_specialization),
      boardLegacyId: legacyId(row.em_board),
      universityLegacyId: legacyId(row.em_univ_institute),
      year,
      mark: text(row.em_mark_grade).slice(0, 40) || null,
      passFail,
    });
  }
  return { qualifications, issues };
}

// Rows with the same (council, number) collapse to one: the one with the latest validity wins.
function collapseRegistrations(list, councilOf) {
  const byKey = new Map();
  for (const r of list) {
    const key = `${councilOf(r)}|${r.registrationNo}`;
    const current = byKey.get(key);
    if (!current || String(r.validUntil ?? "") > String(current.validUntil ?? "")) byKey.set(key, r);
  }
  return [...byKey.values()];
}

export function planRegistrations(rows) {
  const issues = [];
  const found = [];
  for (const row of rows) {
    const registrationNo = text(row.em_reg_no).slice(0, 60);
    if (!registrationNo) continue;
    const councilLegacyId = legacyId(row.em_reg_type);
    if (!councilLegacyId) issues.push(issue("no_council", "registrations"));
    found.push({
      councilLegacyId,
      registrationNo,
      validUntil: cleanDay(row.exp_date),
      renewalChallanNo: text(row.em_chellan).slice(0, 60) || null,
      renewalValidUntil: cleanDay(row.chellan_exp_date),
    });
  }
  return { registrations: collapseRegistrations(found, (r) => r.councilLegacyId), issues };
}

export function planExperience(rows) {
  const experience = [];
  const issues = [];
  for (const row of rows) {
    const institution = text(row.em_institution).slice(0, 150);
    if (!institution) {
      issues.push(issue("no_institution", "experience"));
      continue;
    }
    let fromOn = cleanDay(row.from_on);
    let toOn = cleanDay(row.to_on);
    if (fromOn && toOn && fromOn > toOn) {
      fromOn = null;
      toOn = null;
      issues.push(issue("reversed_dates", "experience"));
    }
    experience.push({ institution, isOwnHospital: Number(row.is_tmch) === 1, designation: text(row.em_designation).slice(0, 150) || null, fromOn, toOn });
  }
  return { experience, issues };
}

export function planRelatives(rows) {
  const relatives = [];
  const issues = [];
  const seen = new Set();
  for (const row of rows) {
    const name = text(row.patient_name).slice(0, 150);
    const mrdNumber = text(row.mrd_number).slice(0, 30);
    if (!name) {
      issues.push(issue("no_name", "relatives"));
      continue;
    }
    if (!mrdNumber) {
      issues.push(issue("no_mrd", "relatives"));
      continue;
    }
    if (seen.has(mrdNumber.toLowerCase())) {
      issues.push(issue("duplicate_mrd", "relatives"));
      continue;
    }
    seen.add(mrdNumber.toLowerCase());

    const relation = RELATIONS.get(Number(row.relation_number)) ?? null;
    if (!relation) issues.push(issue("unknown_relation", "relatives"));
    const sex = String(row.patient_sex ?? "").trim().toUpperCase() === "M" ? "MALE" : String(row.patient_sex ?? "").trim().toUpperCase() === "F" ? "FEMALE" : null;
    let approxAge = null;
    if (!empty(row.patient_age)) {
      const age = Number(row.patient_age);
      if (Number.isInteger(age) && age >= 0 && age <= 120) approxAge = age;
      else issues.push(issue("bad_age", "relatives"));
    }
    let mobile = text(row.patient_mob) || null;
    if (mobile && mobile.length > 20) {
      mobile = null;
      issues.push(issue("bad_mobile", "relatives"));
    }
    relatives.push({
      relation: relation ?? "Relative",
      name,
      sex,
      approxAge,
      mobile,
      address: [text(row.patient_address1), text(row.patient_address2)].filter(Boolean).join(", ").slice(0, 300) || null,
      mrdNumber,
    });
  }
  return { relatives, issues };
}

// Several legacy employees of one person: their rows are combined and the same duplicate rules apply across them (oldest em_id first).
export function mergeListPlans(plans) {
  const sorted = [...plans].sort((a, b) => a.emId - b.emId);
  const unique = (rows) => [...new Map(rows.map((r) => [JSON.stringify(r), r])).values()];
  const relatives = [];
  const mrds = new Set();
  for (const r of sorted.flatMap((p) => p.relatives ?? [])) {
    if (mrds.has(r.mrdNumber.toLowerCase())) continue;
    mrds.add(r.mrdNumber.toLowerCase());
    relatives.push(r);
  }
  const seen = new Set();
  const issues = [];
  for (const i of sorted.flatMap((p) => p.issues ?? [])) {
    const key = `${i.code}|${i.field}`;
    if (!seen.has(key)) {
      seen.add(key);
      issues.push(i);
    }
  }
  return {
    qualifications: unique(sorted.flatMap((p) => p.qualifications ?? [])),
    registrations: collapseRegistrations(sorted.flatMap((p) => p.registrations ?? []), (r) => r.councilLegacyId),
    experience: unique(sorted.flatMap((p) => p.experience ?? [])),
    relatives,
    issues,
  };
}

// Legacy ids -> CHAMS ids; see the plan (Task 1) for the exact rules.
export function buildListWrites(merged, maps) {
  const issues = [...merged.issues];
  const cap = (rows, section) => {
    if (rows.length <= MAX_ROWS) return rows;
    issues.push(issue(`over_limit_${section}`, section));
    return rows.slice(0, MAX_ROWS);
  };
  const optional = (map, legacy, name) => {
    if (legacy === null) return null;
    const id = map.get(legacy) ?? null;
    if (id === null) issues.push(issue(`unmapped_${name}`, "qualifications"));
    return id;
  };

  const qualifications = [];
  for (const q of merged.qualifications) {
    const levelId = maps.levelByLegacy.get(q.educationLegacyId) ?? null;
    if (!levelId) {
      issues.push(issue("unmapped_level", "qualifications"));
      continue;
    }
    let courseId = q.courseLegacyId === null ? null : (maps.courseByLegacy.get(q.courseLegacyId) ?? null);
    if (courseId === null && q.courseLegacyId === null) {
      if (levelId === maps.levelIds.tenth) courseId = maps.sslcCourseId;
      else if (levelId === maps.levelIds.nursing) courseId = maps.nursingCourseId;
    }
    if (courseId === null) {
      issues.push(issue("no_course", "qualifications"));
      continue;
    }
    qualifications.push({
      education_level_id: levelId,
      course_id: courseId,
      specialization_id: optional(maps.specializationByLegacy, q.specializationLegacyId, "specialization"),
      board_id: optional(maps.boardByLegacy, q.boardLegacyId, "board"),
      university_id: optional(maps.universityByLegacy, q.universityLegacyId, "university"),
      year: q.year,
      mark_or_grade: q.mark,
      pass_fail: q.passFail,
    });
  }

  const withCouncil = [];
  for (const r of merged.registrations) {
    let councilId = r.councilLegacyId === null ? null : (maps.councilByLegacy.get(r.councilLegacyId) ?? null);
    if (councilId === null) {
      if (maps.otherCouncilId === null) {
        issues.push(issue("no_council", "registrations"));
        continue;
      }
      councilId = maps.otherCouncilId;
      issues.push(issue("council_assumed_other", "registrations"));
    }
    withCouncil.push({ councilId, registrationNo: r.registrationNo, validUntil: r.validUntil, renewalChallanNo: r.renewalChallanNo, renewalValidUntil: r.renewalValidUntil });
  }
  // "Other" can make two rows of one person collide on (council, number): collapse again, the UNIQUE key would fail the whole person.
  const registrations = collapseRegistrations(withCouncil, (r) => r.councilId).map((r) => ({
    registration_council_id: r.councilId, registration_no: r.registrationNo, valid_until: r.validUntil, renewal_challan_no: r.renewalChallanNo, renewal_valid_until: r.renewalValidUntil,
  }));

  return {
    qualifications: cap(qualifications, "qualifications"),
    registrations: cap(registrations, "registrations"),
    experience: cap(merged.experience.map((e) => ({ institution: e.institution, is_own_hospital: e.isOwnHospital ? 1 : 0, designation: e.designation, from_on: e.fromOn, to_on: e.toOn, total_years: totalYears(e.fromOn, e.toOn) })), "experience"),
    relatives: cap(merged.relatives.map((r) => ({ relation: r.relation, name: r.name, sex: r.sex, approx_age: r.approxAge, mobile: r.mobile, address: r.address, mrd_number: r.mrdNumber })), "relatives"),
    issues,
  };
}
