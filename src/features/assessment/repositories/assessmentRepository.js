import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. The complaint lines of an assessment are replaced as a whole on each save. Lists are bounded (rule 16).
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const num = (v) => (v == null ? null : Number(v));
const bool = (v) => Boolean(Number(v));

// [property, column, read]: the editable fields of the assessment, in one place so the SELECT, the UPDATE and the "changed fields" list agree.
const FIELDS = [
  ["temperatureC", "temperature_c", num],
  ["pulse", "pulse", num],
  ["respRate", "resp_rate", num],
  ["bpSystolic", "bp_systolic", num],
  ["bpDiastolic", "bp_diastolic", num],
  ["spo2", "spo2", num],
  ["heightCm", "height_cm", num],
  ["weightKg", "weight_kg", num],
  ["rbsMgDl", "rbs_mg_dl", num],
  ["painScore", "pain_score", num],
  ["hxDiabetes", "hx_diabetes", bool],
  ["hxHypertension", "hx_hypertension", bool],
  ["hxCardiac", "hx_cardiac", bool],
  ["hxAsthma", "hx_asthma", bool],
  ["hxThyroid", "hx_thyroid", bool],
  ["hxOtherConditions", "hx_other_conditions"],
  ["hxSurgeries", "hx_surgeries"],
  ["hxMedications", "hx_medications"],
  ["hxFamily", "hx_family"],
  ["hxHospitalization", "hx_hospitalization"],
  ["allergyDrug", "allergy_drug"],
  ["allergyFood", "allergy_food"],
  ["allergyOther", "allergy_other"],
  ["allergyDrugDetails", "allergy_drug_details"],
  ["allergyFoodDetails", "allergy_food_details"],
  ["allergyOtherDetails", "allergy_other_details"],
  ["allergyReaction", "allergy_reaction"],
  ["allergySeverity", "allergy_severity"],
  ["gcAppearance", "gc_appearance"],
  ["gcConsciousness", "gc_consciousness"],
  ["gcOrientation", "gc_orientation"],
  ["gcMobility", "gc_mobility"],
  ["gcNutrition", "gc_nutrition"],
  ["gcPallor", "gc_pallor", bool],
  ["gcEdema", "gc_edema", bool],
  ["gcCyanosis", "gc_cyanosis", bool],
  ["gcJaundice", "gc_jaundice", bool],
  ["gcDehydration", "gc_dehydration", bool],
  ["gcRespDistress", "gc_resp_distress", bool],
  ["painPresent", "pain_present"],
  ["painLocation", "pain_location"],
  ["painDuration", "pain_duration"],
  ["painType", "pain_type"],
  ["painCharacter", "pain_character"],
  ["fallHistory", "fall_history", bool],
  ["fallWalkingDifficulty", "fall_walking_difficulty", bool],
  ["fallDizziness", "fall_dizziness", bool],
  ["fallNeedsAssistance", "fall_needs_assistance", bool],
  ["fallRisk", "fall_risk"],
  ["fallPrecautions", "fall_precautions"],
  ["nursingObservations", "nursing_observations"],
  ["nursingInstructions", "nursing_instructions"],
  ["patientCondition", "patient_condition"],
  ["pregApplicable", "preg_applicable"],
  ["pregStatus", "preg_status"],
  ["pregLmp", "preg_lmp", isoDate],
  ["pregEdd", "preg_edd", isoDate],
  ["pregGravida", "preg_gravida", num],
  ["pregPara", "preg_para", num],
  ["pregLivingChildren", "preg_living_children", num],
  ["pregAbortions", "preg_abortions", num],
  ["pregComplications", "preg_complications"],
  ["pregComplicationsDetails", "preg_complications_details"],
  ["pregHighRisk", "preg_high_risk"],
  ["pregTest", "preg_test"],
  ["pregTestDate", "preg_test_date", isoDate],
  ["pregRemarks", "preg_remarks"],
  ["needsAttention", "needs_attention", bool],
  ["escalationRemarks", "escalation_remarks"],
];
export const FIELD_NAMES = FIELDS.map(([name]) => name);

const COLUMNS = `a.id, a.campus_id, a.visit_id, a.patient_id, a.status, a.allergy_verified_by, a.allergy_verified_at, a.started_at, a.completed_at,
       a.created_by, a.updated_at, cu.display_name AS created_by_name, vu.display_name AS allergy_verified_by_name,
       ${FIELDS.map(([, column]) => `a.${column}`).join(", ")}`;
const FROM = "FROM initial_assessments a LEFT JOIN users cu ON cu.id = a.created_by LEFT JOIN users vu ON vu.id = a.allergy_verified_by";

function mapAssessment(r) {
  const out = {
    id: Number(r.id),
    campusId: Number(r.campus_id),
    visitId: Number(r.visit_id),
    patientId: Number(r.patient_id),
    status: r.status,
    allergyVerifiedBy: num(r.allergy_verified_by),
    allergyVerifiedByName: r.allergy_verified_by_name ?? null,
    allergyVerifiedAt: isoTime(r.allergy_verified_at),
    startedAt: isoTime(r.started_at),
    completedAt: isoTime(r.completed_at),
    updatedAt: isoTime(r.updated_at),
    createdBy: Number(r.created_by),
    createdByName: r.created_by_name ?? null,
  };
  for (const [name, column, read] of FIELDS) out[name] = read ? read(r[column]) : (r[column] ?? null);
  return out;
}

export async function getByVisit(visitId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE a.visit_id = ? LIMIT 1`, [visitId]);
  return rows[0] ? mapAssessment(rows[0]) : null;
}

// Locks the assessment for the rest of the transaction (two saves of the same visit queue up here).
export async function getByVisitForUpdate(visitId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE a.visit_id = ? LIMIT 1 FOR UPDATE`, [visitId]);
  return rows[0] ? mapAssessment(rows[0]) : null;
}

export async function insertAssessment(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO initial_assessments (campus_id, visit_id, patient_id, created_by) VALUES (?, ?, ?, ?)", [d.campusId, d.visitId, d.patientId, d.createdBy]);
  return Number(result.insertId);
}

// Writes every editable field. `verifiedBy`: the user who verified the allergy answers now (kept as it was when null and `keepVerified`).
export async function updateFields(id, data, userId, { verifiedBy, clearVerified }, conn = db) {
  const sets = FIELDS.map(([, column]) => `${column} = ?`);
  const values = FIELDS.map(([name]) => (typeof data[name] === "boolean" ? Number(data[name]) : data[name]));
  if (verifiedBy) {
    sets.push("allergy_verified_by = ?", "allergy_verified_at = UTC_TIMESTAMP(3)");
    values.push(verifiedBy);
  } else if (clearVerified) {
    sets.push("allergy_verified_by = NULL", "allergy_verified_at = NULL");
  }
  await conn.execute(`UPDATE initial_assessments SET ${sets.join(", ")}, updated_by = ? WHERE id = ?`, [...values, userId, id]);
}

// Sets COMPLETED only while it is IN_PROGRESS; false = someone completed it first.
export async function markCompleted(id, userId, conn = db) {
  const [result] = await conn.execute(
    "UPDATE initial_assessments SET status = 'COMPLETED', completed_at = UTC_TIMESTAMP(3), completed_by = ?, updated_by = ? WHERE id = ? AND status = 'IN_PROGRESS'",
    [userId, userId, id],
  );
  return result.affectedRows === 1;
}

export async function replaceComplaints(assessmentId, complaints, conn = db) {
  await conn.execute("DELETE FROM initial_assessment_complaints WHERE assessment_id = ?", [assessmentId]);
  for (const [index, c] of complaints.entries()) {
    await conn.execute(
      `INSERT INTO initial_assessment_complaints (assessment_id, line_no, complaint, duration, onset, severity, location, associated_symptoms, previous_treatment)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [assessmentId, index + 1, c.complaint, c.duration, c.onset, c.severity, c.location, c.associatedSymptoms, c.previousTreatment],
    );
  }
}

export async function listComplaints(assessmentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT complaint, duration, onset, severity, location, associated_symptoms, previous_treatment
       FROM initial_assessment_complaints WHERE assessment_id = ? ORDER BY line_no LIMIT 20`,
    [assessmentId],
  );
  return rows.map((r) => ({
    complaint: r.complaint,
    duration: r.duration ?? null,
    onset: r.onset ?? null,
    severity: r.severity ?? null,
    location: r.location ?? null,
    associatedSymptoms: r.associated_symptoms ?? null,
    previousTreatment: r.previous_treatment ?? null,
  }));
}

// The visits of one day with where the assessment stands (no assessment yet = NOT_STARTED), in the order of the day. Cancelled visits are left
// out. Bounded.
export async function listQueue(campusId, visitDate, { limit = 25, offset = 0 } = {}, conn = db) {
  const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const [rows] = await conn.execute(
    `SELECT v.id AS visit_id, v.visit_no, v.visit_type, v.token_no, v.slot_start, v.status AS visit_status, v.visit_date, v.created_at AS visit_created_at, s.name AS session_name,
            p.id AS patient_id, p.uhid, p.photo_file_name, p.full_name, p.gender, p.date_of_birth, d.full_name AS doctor_name,
            a.id AS assessment_id, a.status AS assessment_status, a.fall_risk, a.needs_attention
       FROM op_visits v
       JOIN patients p ON p.id = v.patient_id
       JOIN doctors d ON d.id = v.doctor_id
       JOIN consultation_sessions s ON s.id = v.session_id
       LEFT JOIN initial_assessments a ON a.visit_id = v.id
      WHERE v.campus_id = ? AND v.visit_date = ? AND v.status <> 'CANCELLED'
      ORDER BY s.start_time, COALESCE(v.token_no, 0), v.slot_start, v.id LIMIT ${safeLimit} OFFSET ${safeOffset}`,
    [campusId, visitDate],
  );
  return rows.map(mapQueueRow);
}

// How many of the day's visits are in each assessment state (the whole day, not one page).
export async function countQueueByStatus(campusId, visitDate, conn = db) {
  const [rows] = await conn.execute(
    `SELECT COALESCE(a.status, 'NOT_STARTED') AS status, COUNT(*) AS n
       FROM op_visits v LEFT JOIN initial_assessments a ON a.visit_id = v.id
      WHERE v.campus_id = ? AND v.visit_date = ? AND v.status <> 'CANCELLED' GROUP BY COALESCE(a.status, 'NOT_STARTED')`,
    [campusId, visitDate],
  );
  const counts = { NOT_STARTED: 0, IN_PROGRESS: 0, COMPLETED: 0 };
  for (const r of rows) counts[r.status] = Number(r.n);
  return counts;
}

function mapQueueRow(r) {
  return {
    visitId: Number(r.visit_id),
    visitNo: r.visit_no,
    visitType: r.visit_type,
    visitStatus: r.visit_status,
    visitDate: isoDate(r.visit_date),
    visitAt: isoTime(r.visit_created_at),
    photoFileName: r.photo_file_name ?? null,
    tokenNo: r.token_no == null ? null : Number(r.token_no),
    slotStart: r.slot_start == null ? null : String(r.slot_start).slice(0, 5),
    sessionName: r.session_name,
    patientId: Number(r.patient_id),
    uhid: r.uhid,
    patientName: r.full_name,
    gender: r.gender,
    dateOfBirth: isoDate(r.date_of_birth),
    doctorName: r.doctor_name,
    assessmentId: r.assessment_id == null ? null : Number(r.assessment_id),
    status: r.assessment_status ?? "NOT_STARTED",
    fallRisk: r.fall_risk ?? null,
    needsAttention: r.needs_attention == null ? false : bool(r.needs_attention),
  };
}

// The vital signs of a patient's earlier assessments, oldest first, for the trend charts. Bounded.
export async function listVitalHistory(patientId, { excludeVisitId = 0, limit = 12 } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT v.visit_date, v.visit_no, a.temperature_c, a.pulse, a.resp_rate, a.bp_systolic, a.bp_diastolic, a.spo2, a.height_cm, a.weight_kg, a.rbs_mg_dl
       FROM initial_assessments a JOIN op_visits v ON v.id = a.visit_id
      WHERE a.patient_id = ? AND a.visit_id <> ? ORDER BY v.visit_date DESC, a.id DESC LIMIT ${Math.min(Math.max(Number(limit) || 12, 1), 30)}`,
    [patientId, excludeVisitId],
  );
  return rows
    .map((r) => ({
      date: isoDate(r.visit_date),
      visitNo: r.visit_no,
      temperatureC: num(r.temperature_c),
      pulse: num(r.pulse),
      respRate: num(r.resp_rate),
      bpSystolic: num(r.bp_systolic),
      bpDiastolic: num(r.bp_diastolic),
      spo2: num(r.spo2),
      heightCm: num(r.height_cm),
      weightKg: num(r.weight_kg),
      rbsMgDl: num(r.rbs_mg_dl),
    }))
    .reverse();
}

// The allergies last recorded for a patient: the newest assessment (any visit) whose allergy answers were verified and name at least one
// allergy. null when the patient has none on record. Only the allergy answers are read.
export async function latestRecordedAllergies(patientId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.allergy_drug, a.allergy_food, a.allergy_other, a.allergy_drug_details, a.allergy_food_details, a.allergy_other_details,
            a.allergy_reaction, a.allergy_severity, a.allergy_verified_at
       FROM initial_assessments a
      WHERE a.patient_id = ? AND a.allergy_verified_by IS NOT NULL
        AND (a.allergy_drug = 'YES' OR a.allergy_food = 'YES' OR a.allergy_other = 'YES')
      ORDER BY a.allergy_verified_at DESC, a.id DESC LIMIT 1`,
    [patientId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    allergyDrug: r.allergy_drug, allergyFood: r.allergy_food, allergyOther: r.allergy_other,
    allergyDrugDetails: r.allergy_drug_details, allergyFoodDetails: r.allergy_food_details, allergyOtherDetails: r.allergy_other_details,
    allergyReaction: r.allergy_reaction, allergySeverity: r.allergy_severity,
    recordedAt: isoTime(r.allergy_verified_at),
  };
}

// The medical history last entered for a patient at an earlier visit: the newest assessment of another visit that has at least one
// condition ticked or one history text. null when there is none. Only the history fields are read.
export async function latestMedicalHistory(patientId, { excludeVisitId = 0 } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.hx_diabetes, a.hx_hypertension, a.hx_cardiac, a.hx_asthma, a.hx_thyroid, a.hx_other_conditions, a.hx_surgeries,
            a.hx_medications, a.hx_family, a.hx_hospitalization, a.updated_at
       FROM initial_assessments a
      WHERE a.patient_id = ? AND a.visit_id <> ?
        AND (a.hx_diabetes = 1 OR a.hx_hypertension = 1 OR a.hx_cardiac = 1 OR a.hx_asthma = 1 OR a.hx_thyroid = 1
             OR COALESCE(a.hx_other_conditions, '') <> '' OR COALESCE(a.hx_surgeries, '') <> '' OR COALESCE(a.hx_medications, '') <> ''
             OR COALESCE(a.hx_family, '') <> '' OR COALESCE(a.hx_hospitalization, '') <> '')
      ORDER BY a.updated_at DESC, a.id DESC LIMIT 1`,
    [patientId, excludeVisitId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    hxDiabetes: bool(r.hx_diabetes), hxHypertension: bool(r.hx_hypertension), hxCardiac: bool(r.hx_cardiac), hxAsthma: bool(r.hx_asthma), hxThyroid: bool(r.hx_thyroid),
    hxOtherConditions: r.hx_other_conditions ?? "", hxSurgeries: r.hx_surgeries ?? "", hxMedications: r.hx_medications ?? "", hxFamily: r.hx_family ?? "", hxHospitalization: r.hx_hospitalization ?? "",
    recordedAt: isoTime(r.updated_at),
  };
}

export const HISTORY_FIELDS = ["hxDiabetes", "hxHypertension", "hxCardiac", "hxAsthma", "hxThyroid", "hxOtherConditions", "hxSurgeries", "hxMedications", "hxFamily", "hxHospitalization"];
