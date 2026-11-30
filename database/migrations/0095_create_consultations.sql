-- 0095_create_consultations.sql
-- Clinic, the doctor's consultation (decided 2026-11-29: complaint, vitals, diagnosis, notes, prescription and follow-up; item-master pick
-- with free text allowed; Complete locks the record and later notes are addenda; a doctor works on own visits only).
-- What/why: consultations              one per OP visit: the clinical record, in progress until the doctor completes it
--           consultation_diagnoses     the diagnoses (free text), replaced while the consultation is in progress, locked on completion
--           consultation_prescriptions the prescription lines: a medicine from the item master (item_id) or typed (item_id NULL),
--                                      with dose, frequency, duration, quantity and instructions; same lifecycle as the diagnoses
--           consultation_addenda       dated notes added after completion. Append-only: a correction is a new addendum, never an edit.
--           Completing sets op_visits.status to COMPLETED in the same transaction, so a completed visit can no longer be cancelled.
--           This is sensitive medical data: its own rights, and every read is audited. Audit rows name the consultation and the fields
--           changed, never the clinical text.
--           Rights (module OPD): OPD.QUEUE.ACCESS (the Consultations page), OPD.CONSULT.VIEW (read), OPD.CONSULT.ADD (a doctor works on
--           own visits), OPD.ADDENDUM.ADD. Administrators get all; the Doctor role gets all four.
-- Tables: consultations, consultation_diagnoses, consultation_prescriptions, consultation_addenda (create);
--         permissions, role_permissions (insert rows)

CREATE TABLE consultations (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id         BIGINT UNSIGNED NOT NULL,
  visit_id          BIGINT UNSIGNED NOT NULL,
  patient_id        BIGINT UNSIGNED NOT NULL,
  doctor_id         BIGINT UNSIGNED NOT NULL,
  status            ENUM('IN_PROGRESS','COMPLETED') NOT NULL DEFAULT 'IN_PROGRESS',
  chief_complaint   VARCHAR(1000) NULL,
  clinical_notes    TEXT         NULL,
  advice            VARCHAR(1000) NULL,
  follow_up_date    DATE         NULL,
  bp_systolic       SMALLINT UNSIGNED NULL,
  bp_diastolic      SMALLINT UNSIGNED NULL,
  pulse             SMALLINT UNSIGNED NULL,
  temperature_c     DECIMAL(4,1) NULL,
  spo2              TINYINT UNSIGNED NULL,
  weight_kg         DECIMAL(5,1) NULL,
  height_cm         DECIMAL(5,1) NULL,
  started_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  completed_at      DATETIME(3)  NULL,
  completed_by      BIGINT UNSIGNED NULL,
  created_by        BIGINT UNSIGNED NOT NULL,
  updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by        BIGINT UNSIGNED NULL,
  CONSTRAINT uk_consultations_visit UNIQUE (visit_id),
  CONSTRAINT fk_consultations_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_consultations_visits FOREIGN KEY (visit_id) REFERENCES op_visits (id),
  CONSTRAINT fk_consultations_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_consultations_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_consultations_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_consultations_completed_by FOREIGN KEY (completed_by) REFERENCES users (id),
  CONSTRAINT chk_consultations_completed CHECK (
    (status = 'IN_PROGRESS' AND completed_at IS NULL AND completed_by IS NULL)
    OR (status = 'COMPLETED' AND completed_at IS NOT NULL AND completed_by IS NOT NULL)),
  CONSTRAINT chk_consultations_bp CHECK (bp_diastolic IS NULL OR bp_systolic IS NULL OR bp_diastolic < bp_systolic),
  INDEX idx_consultations_patient (patient_id, started_at),
  INDEX idx_consultations_doctor_day (doctor_id, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE consultation_diagnoses (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  consultation_id  BIGINT UNSIGNED NOT NULL,
  line_no          SMALLINT UNSIGNED NOT NULL,
  diagnosis        VARCHAR(250) NOT NULL,
  CONSTRAINT uk_consultation_diagnoses_line UNIQUE (consultation_id, line_no),
  CONSTRAINT fk_consultation_diagnoses_consultations FOREIGN KEY (consultation_id) REFERENCES consultations (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE consultation_prescriptions (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  consultation_id  BIGINT UNSIGNED NOT NULL,
  line_no          SMALLINT UNSIGNED NOT NULL,
  item_id          BIGINT UNSIGNED NULL,               -- NULL = a medicine typed by the doctor (not in the item master)
  medicine_name    VARCHAR(150) NOT NULL,              -- the item's name when it was prescribed, or the typed name
  dose             VARCHAR(50)  NULL,
  frequency        VARCHAR(50)  NULL,
  duration         VARCHAR(50)  NULL,
  quantity         INT UNSIGNED NULL,
  instructions     VARCHAR(250) NULL,
  CONSTRAINT uk_consultation_prescriptions_line UNIQUE (consultation_id, line_no),
  CONSTRAINT fk_consultation_prescriptions_consultations FOREIGN KEY (consultation_id) REFERENCES consultations (id),
  CONSTRAINT fk_consultation_prescriptions_items FOREIGN KEY (item_id) REFERENCES items (id),
  INDEX idx_consultation_prescriptions_item (item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE consultation_addenda (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  consultation_id  BIGINT UNSIGNED NOT NULL,
  note             VARCHAR(2000) NOT NULL,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_consultation_addenda_consultations FOREIGN KEY (consultation_id) REFERENCES consultations (id),
  CONSTRAINT fk_consultation_addenda_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_consultation_addenda_consultation (consultation_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('OPD.QUEUE.ACCESS', 'OPD', 'Open the Consultations page (the doctor''s queue of the day)'),
  ('OPD.CONSULT.VIEW', 'OPD', 'Read consultations: complaint, vitals, diagnosis, prescription (every read is audited)'),
  ('OPD.CONSULT.ADD',  'OPD', 'Start, save and complete the consultations of one''s own visits (a doctor)'),
  ('OPD.ADDENDUM.ADD', 'OPD', 'Add a dated addendum to a completed consultation');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.module = 'OPD'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'DOCTOR');
