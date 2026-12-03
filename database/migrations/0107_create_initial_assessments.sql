-- 0107_create_initial_assessments.sql
-- Clinic, Emr: the OP Initial Assessment (nursing / clinical assistant assessment done before the doctor sees the patient).
-- What/why: initial_assessments            one per OP visit: vitals, medical history, allergy status, general clinical, pain, fall risk and
--                                          nursing notes. IN_PROGRESS while being filled; COMPLETED once the nurse completes it. A completed
--                                          assessment can still be corrected while the visit is BOOKED (the doctor has not completed it);
--                                          every save is audited with the names of the fields changed, never the clinical values.
--           initial_assessment_complaints  the chief complaints (complaint, duration, onset, severity, location, associated symptoms,
--                                          previous treatment), replaced as a whole on each save.
--           Allergy: each of drug / food / other is YES, NO or UNKNOWN. UNKNOWN is never read as "no known allergies"; the nurse confirms
--           the answers by verifying them (allergy_verified_by / allergy_verified_at), and an assessment cannot be completed before that.
--           BMI is calculated on screen from height and weight and is not stored.
--           Rights (module OPD): OPD.ASSESS.ACCESS (open the page), OPD.ASSESS.VIEW (read; every read audited), OPD.ASSESS.ADD (fill and
--           complete). Administrators get all three; the Doctor role gets ACCESS and VIEW.
-- Tables: initial_assessments, initial_assessment_complaints (create); permissions, role_permissions (insert rows)

CREATE TABLE initial_assessments (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id               BIGINT UNSIGNED NOT NULL,
  visit_id                BIGINT UNSIGNED NOT NULL,
  patient_id              BIGINT UNSIGNED NOT NULL,
  status                  ENUM('IN_PROGRESS','COMPLETED') NOT NULL DEFAULT 'IN_PROGRESS',

  -- Vital signs (blank = not measured)
  temperature_c           DECIMAL(4,1) NULL,
  pulse                   SMALLINT UNSIGNED NULL,
  resp_rate               SMALLINT UNSIGNED NULL,
  bp_systolic             SMALLINT UNSIGNED NULL,
  bp_diastolic            SMALLINT UNSIGNED NULL,
  spo2                    TINYINT UNSIGNED NULL,
  height_cm               DECIMAL(5,1) NULL,
  weight_kg               DECIMAL(5,1) NULL,
  rbs_mg_dl               SMALLINT UNSIGNED NULL,
  pain_score              TINYINT UNSIGNED NULL,

  -- Medical history
  hx_diabetes             TINYINT(1) NOT NULL DEFAULT 0,
  hx_hypertension         TINYINT(1) NOT NULL DEFAULT 0,
  hx_cardiac              TINYINT(1) NOT NULL DEFAULT 0,
  hx_asthma               TINYINT(1) NOT NULL DEFAULT 0,
  hx_thyroid              TINYINT(1) NOT NULL DEFAULT 0,
  hx_other_conditions     VARCHAR(500) NULL,
  hx_surgeries            VARCHAR(500) NULL,
  hx_medications          VARCHAR(1000) NULL,
  hx_family               VARCHAR(500) NULL,
  hx_hospitalization      VARCHAR(500) NULL,

  -- Allergy assessment (UNKNOWN is not NO)
  allergy_drug            ENUM('YES','NO','UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
  allergy_food            ENUM('YES','NO','UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
  allergy_other           ENUM('YES','NO','UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
  allergy_details         VARCHAR(500) NULL,
  allergy_reaction        VARCHAR(250) NULL,
  allergy_severity        ENUM('MILD','MODERATE','SEVERE') NULL,
  allergy_verified_by     BIGINT UNSIGNED NULL,
  allergy_verified_at     DATETIME(3) NULL,

  -- General clinical assessment
  gc_appearance           VARCHAR(250) NULL,
  gc_consciousness        ENUM('ALERT','RESPONDS_TO_VOICE','RESPONDS_TO_PAIN','UNRESPONSIVE') NULL,
  gc_orientation          ENUM('ORIENTED','PARTIALLY_ORIENTED','DISORIENTED') NULL,
  gc_mobility             ENUM('INDEPENDENT','WITH_AID','WHEELCHAIR','BEDRIDDEN') NULL,
  gc_nutrition            ENUM('NORMAL','UNDERWEIGHT','OVERWEIGHT','MALNOURISHED') NULL,
  gc_pallor               TINYINT(1) NOT NULL DEFAULT 0,
  gc_edema                TINYINT(1) NOT NULL DEFAULT 0,
  gc_cyanosis             TINYINT(1) NOT NULL DEFAULT 0,
  gc_jaundice             TINYINT(1) NOT NULL DEFAULT 0,
  gc_dehydration          TINYINT(1) NOT NULL DEFAULT 0,
  gc_resp_distress        TINYINT(1) NOT NULL DEFAULT 0,

  -- Pain assessment (the 0-10 score is pain_score above)
  pain_present            ENUM('YES','NO') NULL,
  pain_location           VARCHAR(150) NULL,
  pain_duration           VARCHAR(100) NULL,
  pain_type               ENUM('ACUTE','CHRONIC') NULL,
  pain_character          ENUM('SHARP','DULL','BURNING','THROBBING') NULL,

  -- Fall risk assessment
  fall_history            TINYINT(1) NOT NULL DEFAULT 0,
  fall_walking_difficulty TINYINT(1) NOT NULL DEFAULT 0,
  fall_dizziness          TINYINT(1) NOT NULL DEFAULT 0,
  fall_needs_assistance   TINYINT(1) NOT NULL DEFAULT 0,
  fall_risk               ENUM('LOW','MODERATE','HIGH') NULL,
  fall_precautions        VARCHAR(500) NULL,

  -- Nursing notes
  nursing_observations    VARCHAR(2000) NULL,
  nursing_instructions    VARCHAR(1000) NULL,
  patient_condition       ENUM('STABLE','FAIR','SERIOUS','CRITICAL') NULL,
  needs_attention         TINYINT(1) NOT NULL DEFAULT 0,
  escalation_remarks      VARCHAR(1000) NULL,

  started_at              DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  completed_at            DATETIME(3) NULL,
  completed_by            BIGINT UNSIGNED NULL,
  created_by              BIGINT UNSIGNED NOT NULL,
  updated_at              DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by              BIGINT UNSIGNED NULL,

  CONSTRAINT uk_initial_assessments_visit UNIQUE (visit_id),
  CONSTRAINT fk_initial_assessments_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_initial_assessments_visits FOREIGN KEY (visit_id) REFERENCES op_visits (id),
  CONSTRAINT fk_initial_assessments_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_initial_assessments_verified_by FOREIGN KEY (allergy_verified_by) REFERENCES users (id),
  CONSTRAINT fk_initial_assessments_completed_by FOREIGN KEY (completed_by) REFERENCES users (id),
  CONSTRAINT fk_initial_assessments_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_initial_assessments_completed CHECK (
    (status = 'IN_PROGRESS' AND completed_at IS NULL AND completed_by IS NULL)
    OR (status = 'COMPLETED' AND completed_at IS NOT NULL AND completed_by IS NOT NULL)),
  CONSTRAINT chk_initial_assessments_bp CHECK (bp_diastolic IS NULL OR bp_systolic IS NULL OR bp_diastolic < bp_systolic),
  CONSTRAINT chk_initial_assessments_pain CHECK (pain_score IS NULL OR pain_score <= 10),
  INDEX idx_initial_assessments_patient (patient_id, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE initial_assessment_complaints (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  assessment_id        BIGINT UNSIGNED NOT NULL,
  line_no              SMALLINT UNSIGNED NOT NULL,
  complaint            VARCHAR(200) NOT NULL,
  duration             VARCHAR(50)  NULL,
  onset                VARCHAR(100) NULL,
  severity             ENUM('MILD','MODERATE','SEVERE') NULL,
  location             VARCHAR(150) NULL,
  associated_symptoms  VARCHAR(250) NULL,
  previous_treatment   VARCHAR(250) NULL,
  CONSTRAINT uk_initial_assessment_complaints_line UNIQUE (assessment_id, line_no),
  CONSTRAINT fk_initial_assessment_complaints_assessments FOREIGN KEY (assessment_id) REFERENCES initial_assessments (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('OPD.ASSESS.ACCESS', 'OPD', 'Open the Initial Assessment page (today''s OP visits and their nursing assessment)'),
  ('OPD.ASSESS.VIEW',   'OPD', 'Read initial assessments: vitals, history, allergies, pain, fall risk, nursing notes (every read is audited)'),
  ('OPD.ASSESS.ADD',    'OPD', 'Fill, save and complete the initial assessment of an OP visit (nurse / clinical assistant)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('OPD.ASSESS.ACCESS', 'OPD.ASSESS.VIEW', 'OPD.ASSESS.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('OPD.ASSESS.ACCESS', 'OPD.ASSESS.VIEW')
WHERE r.code = 'DOCTOR';
