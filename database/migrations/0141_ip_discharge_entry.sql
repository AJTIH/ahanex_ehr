-- IP discharge entry, discharge summary and the pending steps (doc/plan/design-ip-discharge-entry.md).
-- The discharge is entered first: the reason, the date and time. Saving marks the admission DISCHARGED and releases the bed at once. What is still to do after
-- that are steps of their own: the discharge summary (written any time, approved only after the entry), discharge billing, then the receipt. A patient whose
-- stay is on credit (insurance / corporate) needs no receipt: the unpaid amount waits on the Pending credit collection screen.
--   ip_discharge_entries    one live entry per admission (live_key unique): reason, date/time, and the status of each pending step. A mistaken entry is
--                           REVERSED with a reason (only while no discharge bill is made); the row stays.
--   ip_discharge_summaries  one per admission, a DRAFT that can be written before the discharge; APPROVED after the entry. The sections are those of the
--                           old ip_discharges row (which stays for history).
-- Rights (module IP): IP.DISCHARGESUM.ACCESS / VIEW (the Discharge summary menu), IP.CREDITCOLL.ACCESS / VIEW / ADD (the Pending credit collection menu).
-- Writing a summary and the entry use the existing IP.DISCHARGE.ADD / COMPLETE.ADD; approving uses IP.DISCHARGE.APPROVE.ADD.
-- Tables: ip_discharge_entries, ip_discharge_summaries (create); permissions, role_permissions (insert rows)

CREATE TABLE ip_discharge_entries (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  admission_id     BIGINT UNSIGNED NOT NULL,
  discharge_type   VARCHAR(12)  NOT NULL,                      -- NORMAL, DOR, LAMA, DOMA, TRANSFER, DEATH, ABSCONDED, DAYCARE
  type_note        VARCHAR(250) NULL,
  discharged_at    DATETIME(3)  NOT NULL,                      -- the date and time typed at the entry (UTC)
  status           VARCHAR(10)  NOT NULL DEFAULT 'ACTIVE',     -- ACTIVE, REVERSED
  live_key         BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'REVERSED', NULL, admission_id)) STORED,
  summary_status   VARCHAR(8)   NOT NULL DEFAULT 'PENDING',    -- PENDING, APPROVED
  billing_status   VARCHAR(8)   NOT NULL DEFAULT 'PENDING',    -- PENDING, DONE
  receipt_status   VARCHAR(12)  NOT NULL DEFAULT 'PENDING',    -- PENDING, DONE, NOT_REQUIRED (credit patient)
  credit_status    VARCHAR(10)  NOT NULL DEFAULT 'NONE',       -- NONE, PENDING, COLLECTED
  credit_amount    DECIMAL(12,2) NOT NULL DEFAULT 0,           -- the amount left on credit when the discharge bill was made
  entered_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  entered_by       BIGINT UNSIGNED NOT NULL,
  billed_at        DATETIME(3)  NULL,
  billed_by        BIGINT UNSIGNED NULL,
  receipt_at       DATETIME(3)  NULL,
  credit_cleared_at DATETIME(3) NULL,
  reversed_at      DATETIME(3)  NULL,
  reversed_by      BIGINT UNSIGNED NULL,
  reverse_reason   VARCHAR(250) NULL,
  CONSTRAINT uk_ip_discharge_entries_live UNIQUE (live_key),
  CONSTRAINT fk_ip_discharge_entries_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_discharge_entries_entered FOREIGN KEY (entered_by) REFERENCES users (id),
  CONSTRAINT fk_ip_discharge_entries_billed FOREIGN KEY (billed_by) REFERENCES users (id),
  CONSTRAINT fk_ip_discharge_entries_reversed FOREIGN KEY (reversed_by) REFERENCES users (id),
  INDEX idx_ip_discharge_entries_admission (admission_id),
  INDEX idx_ip_discharge_entries_steps (campus_id, status, billing_status, receipt_status),
  INDEX idx_ip_discharge_entries_credit (campus_id, credit_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_discharge_summaries (
  id                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id                BIGINT UNSIGNED NOT NULL,
  admission_id             BIGINT UNSIGNED NOT NULL,
  status                   VARCHAR(8)   NOT NULL DEFAULT 'DRAFT',   -- DRAFT, APPROVED
  doctor_id                BIGINT UNSIGNED NULL,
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
  created_at               DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by               BIGINT UNSIGNED NOT NULL,
  updated_at               DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by               BIGINT UNSIGNED NULL,
  approved_at              DATETIME(3)  NULL,
  approved_by              BIGINT UNSIGNED NULL,
  CONSTRAINT uk_ip_discharge_summaries_admission UNIQUE (admission_id),
  CONSTRAINT fk_ip_discharge_summaries_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_discharge_summaries_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_ip_discharge_summaries_created FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_ip_discharge_summaries_approved FOREIGN KEY (approved_by) REFERENCES users (id),
  INDEX idx_ip_discharge_summaries_status (campus_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.DISCHARGESUM.ACCESS', 'IP', 'Open the Discharge summary page'),
  ('IP.DISCHARGESUM.VIEW',   'IP', 'See the discharge summaries (every read is audited)'),
  ('IP.CREDITCOLL.ACCESS',   'IP', 'Open the Pending credit collection page'),
  ('IP.CREDITCOLL.VIEW',     'IP', 'See the discharge bills of credit patients that are still unpaid'),
  ('IP.CREDITCOLL.ADD',      'IP', 'Collect a payment against a credit discharge bill');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.DISCHARGESUM.ACCESS', 'IP.DISCHARGESUM.VIEW', 'IP.CREDITCOLL.ACCESS', 'IP.CREDITCOLL.VIEW', 'IP.CREDITCOLL.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.DISCHARGESUM.ACCESS', 'IP.DISCHARGESUM.VIEW')
WHERE r.code = 'DOCTOR';
