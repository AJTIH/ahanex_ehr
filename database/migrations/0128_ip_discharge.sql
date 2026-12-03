-- IP module, part 9: Discharge. The doctor starts the discharge, writes the discharge summary and approves it clinically; the clearances (nursing, pharmacy,
-- billing, insurance where it applies, belongings) are separate statuses of their own, so a billing delay never changes the clinical decision. The final bill is
-- made from the finished account; completing the discharge releases the bed and sets the admission to DISCHARGED.
--   ip_discharges            one live discharge per admission (INITIATED -> APPROVED -> COMPLETED, or CANCELLED when the patient stays; a cancelled one lets a new
--                            one be started). The type (normal, DOR, LAMA, medical advice, transfer, death, absconded, day care), the summary sections the doctor
--                            writes, the clinical approval, the completion and, when the non-clinical clearances were skipped for a patient who left (death, LAMA,
--                            absconded ...), the override reason.
--   ip_discharge_clearances  one row per clearance given (NURSING, PHARMACY, BILLING, INSURANCE, BELONGINGS) with who, when and a note; a billing clearance
--                            given with money still open carries the reason. Never edited or deleted (a cancelled discharge voids them with it).
--   ip_admissions            + discharged_at, discharged_by, discharge_type; status DISCHARGED is added.
--   ip_interim_bills         + bill_type INTERIM / FINAL (the final bill is a numbered statement of the closed account, series IP_FINAL_BILL).
-- Rights (module IP): IP.DISCHARGE.ACCESS / VIEW / ADD (start, write the summary, cancel the discharge) / APPROVE.ADD (the doctor's clinical approval) /
-- NURSING.ADD (nursing and belongings clearance) / PHARMACY.ADD / BILLING.ADD (billing and insurance clearance, the final bill) / COMPLETE.ADD (complete the
-- discharge) / OVERRIDE.ADD (complete without the other clearances, with a reason) / PRINT. Super admin and Admin get all; the Doctor role gets ACCESS, VIEW, ADD,
-- APPROVE.ADD and PRINT.
-- Tables: ip_discharges, ip_discharge_clearances (create); ip_admissions, ip_interim_bills (alter); permissions, role_permissions (insert rows)

ALTER TABLE ip_admissions
  ADD COLUMN discharged_at   DATETIME(3) NULL AFTER cancel_reason,
  ADD COLUMN discharged_by   BIGINT UNSIGNED NULL AFTER discharged_at,
  ADD COLUMN discharge_type  VARCHAR(12) NULL AFTER discharged_by,
  ADD CONSTRAINT fk_ip_admissions_discharged_by FOREIGN KEY (discharged_by) REFERENCES users (id);

ALTER TABLE ip_interim_bills
  ADD COLUMN bill_type VARCHAR(8) NOT NULL DEFAULT 'INTERIM' AFTER bill_no;

CREATE TABLE ip_discharges (
  id                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id                BIGINT UNSIGNED NOT NULL,
  admission_id             BIGINT UNSIGNED NOT NULL,
  discharge_type           VARCHAR(12)  NOT NULL,                 -- NORMAL, DOR, LAMA, DOMA, TRANSFER, DEATH, ABSCONDED, DAYCARE
  type_note                VARCHAR(250) NULL,                     -- where transferred to, the cause of death ... as the doctor words it
  status                   VARCHAR(10)  NOT NULL DEFAULT 'INITIATED',   -- INITIATED, APPROVED, COMPLETED, CANCELLED
  live_key                 BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'CANCELLED', NULL, admission_id)) STORED,
  doctor_id                BIGINT UNSIGNED NULL,                  -- the treating doctor who started it (the doctor the login is linked to, when there is one)
  final_diagnosis          VARCHAR(500) NULL,
  presenting_complaints    TEXT NULL,
  medical_history          TEXT NULL,
  clinical_findings        TEXT NULL,
  treatment_provided       TEXT NULL,
  procedures_performed     TEXT NULL,
  hospital_course          TEXT NULL,
  condition_at_discharge   VARCHAR(250) NULL,
  discharge_medications    TEXT NULL,
  follow_up                TEXT NULL,
  dietary_advice           TEXT NULL,
  warning_signs            TEXT NULL,
  initiated_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  initiated_by             BIGINT UNSIGNED NOT NULL,
  approved_at              DATETIME(3)  NULL,
  approved_by              BIGINT UNSIGNED NULL,
  completed_at             DATETIME(3)  NULL,
  completed_by             BIGINT UNSIGNED NULL,
  override_reason          VARCHAR(250) NULL,
  cancelled_at             DATETIME(3)  NULL,
  cancelled_by             BIGINT UNSIGNED NULL,
  cancel_reason            VARCHAR(250) NULL,
  updated_at               DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by               BIGINT UNSIGNED NULL,
  CONSTRAINT uk_ip_discharges_live UNIQUE (live_key),
  CONSTRAINT fk_ip_discharges_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_discharges_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_ip_discharges_initiated FOREIGN KEY (initiated_by) REFERENCES users (id),
  INDEX idx_ip_discharges_admission (admission_id),
  INDEX idx_ip_discharges_status (campus_id, status, initiated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_discharge_clearances (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  discharge_id     BIGINT UNSIGNED NOT NULL,
  kind             VARCHAR(10)  NOT NULL,                         -- NURSING, PHARMACY, BILLING, INSURANCE, BELONGINGS
  note             VARCHAR(250) NULL,
  override_reason  VARCHAR(250) NULL,                             -- a billing clearance given while money was still open: why
  cleared_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  cleared_by       BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_ip_discharge_clearances UNIQUE (discharge_id, kind),
  CONSTRAINT fk_ip_discharge_clearances_discharges FOREIGN KEY (discharge_id) REFERENCES ip_discharges (id),
  CONSTRAINT fk_ip_discharge_clearances_users FOREIGN KEY (cleared_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.DISCHARGE.ACCESS',      'IP', 'Open the Discharge pages'),
  ('IP.DISCHARGE.VIEW',        'IP', 'See the discharges, the discharge summaries and the clearances (every read of a summary is audited)'),
  ('IP.DISCHARGE.ADD',         'IP', 'Start a discharge, write the discharge summary and cancel a discharge that has not been completed'),
  ('IP.DISCHARGE.APPROVE.ADD', 'IP', 'Give the doctor''s clinical approval of the discharge'),
  ('IP.DISCHARGE.NURSING.ADD', 'IP', 'Give the nursing clearance and the patient belongings clearance'),
  ('IP.DISCHARGE.PHARMACY.ADD','IP', 'Give the pharmacy (medicine return) clearance'),
  ('IP.DISCHARGE.BILLING.ADD', 'IP', 'Make the final bill and give the billing and insurance clearances'),
  ('IP.DISCHARGE.COMPLETE.ADD','IP', 'Complete the discharge: the patient leaves and the bed is released'),
  ('IP.DISCHARGE.OVERRIDE.ADD','IP', 'Complete a discharge, or clear billing, while clearances or money are still open (with a reason)'),
  ('IP.DISCHARGE.PRINT',       'IP', 'Print the discharge summary');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.DISCHARGE.ACCESS', 'IP.DISCHARGE.VIEW', 'IP.DISCHARGE.ADD', 'IP.DISCHARGE.APPROVE.ADD', 'IP.DISCHARGE.NURSING.ADD', 'IP.DISCHARGE.PHARMACY.ADD', 'IP.DISCHARGE.BILLING.ADD', 'IP.DISCHARGE.COMPLETE.ADD', 'IP.DISCHARGE.OVERRIDE.ADD', 'IP.DISCHARGE.PRINT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.DISCHARGE.ACCESS', 'IP.DISCHARGE.VIEW', 'IP.DISCHARGE.ADD', 'IP.DISCHARGE.APPROVE.ADD', 'IP.DISCHARGE.PRINT')
WHERE r.code = 'DOCTOR';
