-- IP module, part 3: IP clinical management, the inpatient nursing and doctor workspace of an admission (the "clinical chart"). One table per kind of
-- entry, all hanging on ip_admissions. Entries are append-only: a wrong entry is corrected with a new one (and a note), never edited or deleted.
--   ip_vitals         observations: temperature, pulse, respiratory rate, BP, SpO2, random blood sugar, pain score, Glasgow Coma Scale
--   ip_intake_output  fluid balance: what went in (oral, IV, tube feed, blood) and what came out (urine, drain, vomit, stool) in millilitres
--   ip_doctor_rounds  the daily progress notes of the doctor (findings and plan); doctor_id is the doctor the logged-in user is linked to
--   ip_nursing_notes  nursing observations by shift
--   ip_diet_orders    diet orders; ended (closed_at) when the diet changes or stops
--   ip_care_plan      nursing care plan: problem, goal, intervention; resolved (closed_at) when done
--   ip_wound_care     dressing and wound observations
--   ip_handovers      nurse-to-nurse shift handover
--   ip_fall_risk      fall-risk re-assessments (four ticks, risk level calculated like the OP assessment: none Low, 1-2 Moderate, 3-4 High)
-- Rights (module IP): IP.CHART.ACCESS, IP.CHART.VIEW (open and read the chart; every read is audited), IP.NURSING.ADD (vitals, intake and output, nursing
-- notes, care plan, wound care, handover, fall risk), IP.ROUND.ADD (doctor rounds), IP.DIET.ADD (diet orders). Super admin and Admin get all of them; the
-- Doctor role gets what a ward round needs (IP.ACCESS, the admissions pages, the chart, rounds and diet orders).
-- Tables: the nine above (create); permissions, role_permissions (insert rows)

CREATE TABLE ip_vitals (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  admission_id    BIGINT UNSIGNED NOT NULL,
  recorded_at     DATETIME(3)  NOT NULL,
  temperature_c   DECIMAL(4,1) NULL,
  pulse           SMALLINT UNSIGNED NULL,
  resp_rate       SMALLINT UNSIGNED NULL,
  bp_systolic     SMALLINT UNSIGNED NULL,
  bp_diastolic    SMALLINT UNSIGNED NULL,
  spo2            SMALLINT UNSIGNED NULL,
  rbs_mg_dl       SMALLINT UNSIGNED NULL,
  pain_score      TINYINT UNSIGNED NULL,
  gcs             TINYINT UNSIGNED NULL,
  remarks         VARCHAR(250) NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_vitals_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_vitals_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_vitals_admission (admission_id, recorded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_intake_output (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  admission_id    BIGINT UNSIGNED NOT NULL,
  recorded_at     DATETIME(3)  NOT NULL,
  direction       VARCHAR(3)   NOT NULL,                  -- IN or OUT
  kind            VARCHAR(12)  NOT NULL,                  -- ORAL, IV, TUBE_FEED, BLOOD, URINE, DRAIN, VOMIT, STOOL, OTHER
  amount_ml       SMALLINT UNSIGNED NOT NULL,
  remarks         VARCHAR(250) NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_intake_output_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_intake_output_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_ip_intake_output_amount CHECK (amount_ml > 0),
  INDEX idx_ip_intake_output_admission (admission_id, recorded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_doctor_rounds (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  admission_id    BIGINT UNSIGNED NOT NULL,
  recorded_at     DATETIME(3)  NOT NULL,
  doctor_id       BIGINT UNSIGNED NOT NULL,
  findings        VARCHAR(2000) NOT NULL,
  plan            VARCHAR(2000) NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_doctor_rounds_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_doctor_rounds_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_ip_doctor_rounds_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_doctor_rounds_admission (admission_id, recorded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_nursing_notes (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  admission_id    BIGINT UNSIGNED NOT NULL,
  recorded_at     DATETIME(3)  NOT NULL,
  shift           VARCHAR(8)   NOT NULL,                  -- MORNING, EVENING, NIGHT
  note            VARCHAR(2000) NOT NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_nursing_notes_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_nursing_notes_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_nursing_notes_admission (admission_id, recorded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_diet_orders (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  admission_id    BIGINT UNSIGNED NOT NULL,
  recorded_at     DATETIME(3)  NOT NULL,
  diet_type       VARCHAR(16)  NOT NULL,                  -- NORMAL, SOFT, LIQUID, DIABETIC, LOW_SALT, LOW_FAT, RENAL, HIGH_PROTEIN, NIL_BY_MOUTH, TUBE_FEED, OTHER
  instructions    VARCHAR(500) NULL,
  start_date      DATE         NOT NULL,
  closed_at       DATETIME(3)  NULL,                      -- NULL = the order stands
  closed_by       BIGINT UNSIGNED NULL,
  close_note      VARCHAR(250) NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_diet_orders_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_diet_orders_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_diet_orders_admission (admission_id, recorded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_care_plan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  admission_id    BIGINT UNSIGNED NOT NULL,
  recorded_at     DATETIME(3)  NOT NULL,
  problem         VARCHAR(250) NOT NULL,
  goal            VARCHAR(250) NULL,
  intervention    VARCHAR(500) NOT NULL,
  closed_at       DATETIME(3)  NULL,                      -- NULL = still active
  closed_by       BIGINT UNSIGNED NULL,
  close_note      VARCHAR(250) NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_care_plan_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_care_plan_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_care_plan_admission (admission_id, recorded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_wound_care (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  admission_id    BIGINT UNSIGNED NOT NULL,
  recorded_at     DATETIME(3)  NOT NULL,
  site            VARCHAR(120) NOT NULL,
  wound_type      VARCHAR(10)  NOT NULL,                  -- SURGICAL, PRESSURE, TRAUMATIC, DIABETIC, BURN, OTHER
  dressing        VARCHAR(250) NULL,
  observation     VARCHAR(1000) NOT NULL,
  next_due_date   DATE         NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_wound_care_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_wound_care_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_wound_care_admission (admission_id, recorded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_handovers (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  admission_id    BIGINT UNSIGNED NOT NULL,
  recorded_at     DATETIME(3)  NOT NULL,
  shift           VARCHAR(8)   NOT NULL,                  -- the shift that is handing over
  summary         VARCHAR(1000) NOT NULL,
  pending_items   VARCHAR(500) NULL,
  handed_to       VARCHAR(120) NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_handovers_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_handovers_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_handovers_admission (admission_id, recorded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_fall_risk (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  admission_id    BIGINT UNSIGNED NOT NULL,
  recorded_at     DATETIME(3)  NOT NULL,
  fall_history    TINYINT(1)   NOT NULL DEFAULT 0,
  walking_difficulty TINYINT(1) NOT NULL DEFAULT 0,
  dizziness       TINYINT(1)   NOT NULL DEFAULT 0,
  needs_assistance TINYINT(1)  NOT NULL DEFAULT 0,
  risk_level      VARCHAR(8)   NOT NULL,                  -- LOW, MODERATE, HIGH (calculated on the server)
  precautions     VARCHAR(500) NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_fall_risk_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_fall_risk_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_fall_risk_admission (admission_id, recorded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.CHART.ACCESS',  'IP', 'Open the clinical chart of an admission'),
  ('IP.CHART.VIEW',    'IP', 'Read the clinical chart: vitals, intake and output, rounds, nursing notes, care plan, wounds, diet, handovers (every read is audited)'),
  ('IP.NURSING.ADD',   'IP', 'Record vitals, intake and output, nursing notes, care plan, wound care, handover and fall-risk assessments (nursing)'),
  ('IP.ROUND.ADD',     'IP', 'Write a doctor round (progress note) for an admitted patient (a doctor)'),
  ('IP.DIET.ADD',      'IP', 'Order or end a diet for an admitted patient');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.CHART.ACCESS', 'IP.CHART.VIEW', 'IP.NURSING.ADD', 'IP.ROUND.ADD', 'IP.DIET.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.ACCESS', 'IP.ADMISSION.ACCESS', 'IP.ADMISSION.VIEW', 'IP.CHART.ACCESS', 'IP.CHART.VIEW', 'IP.ROUND.ADD', 'IP.DIET.ADD')
WHERE r.code = 'DOCTOR';
