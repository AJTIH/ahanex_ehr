-- IP module, part 7: Investigation. Laboratory, radiology and other diagnostic tests ordered for an admitted patient, followed from the order to the sample or
-- the scan, the result, the approval of the report and the doctor's review. The tests are the Procedure master's items in the groups ticked "Investigation group"
-- (so there is one list of tests and one rate for the OP desk and the IP stay).
--   ip_investigation_orders   one row per test ordered. status ORDERED -> COLLECTED (sample taken / patient done: this is when the test is charged, at the
--                             master's rate of that day) -> RESULTED (result and flag entered; may be re-entered until approved) -> APPROVED (report approved);
--                             CANCELLED (with a reason) only before the result. The doctor's review is stamped on an approved report. Nothing is deleted.
--                             IP billing reads the charged rows (COLLECTED, RESULTED, APPROVED) under the test's group name (Laboratory, Radiology ...).
-- Rights (module IP): IP.INVEST.ACCESS / VIEW / ORDER.ADD (doctor orders) / COLLECT.ADD (sample collected, test done: charges) / RESULT.ADD (enter the result) /
-- APPROVE.ADD (approve the report) / REVIEW.ADD (doctor reviews the report) / CANCEL.ADD. Super admin and Admin get all of them; the Doctor role gets
-- ACCESS, VIEW, ORDER.ADD and REVIEW.ADD.
-- Tables: ip_investigation_orders (create); permissions, role_permissions (insert rows)

CREATE TABLE ip_investigation_orders (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  admission_id    BIGINT UNSIGNED NOT NULL,
  procedure_id    BIGINT UNSIGNED NOT NULL,
  procedure_code  VARCHAR(10)  NOT NULL,
  procedure_name  VARCHAR(150) NOT NULL,
  group_name      VARCHAR(150) NOT NULL,                  -- Laboratory, Radiology ... as named that day
  priority        VARCHAR(8)   NOT NULL DEFAULT 'ROUTINE', -- ROUTINE, URGENT, STAT
  clinical_notes  VARCHAR(250) NULL,
  doctor_id       BIGINT UNSIGNED NULL,
  status          VARCHAR(10)  NOT NULL DEFAULT 'ORDERED', -- ORDERED, COLLECTED, RESULTED, APPROVED, CANCELLED
  ordered_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ordered_by      BIGINT UNSIGNED NOT NULL,
  collected_at    DATETIME(3)  NULL,
  collected_by    BIGINT UNSIGNED NULL,
  sample_note     VARCHAR(150) NULL,                      -- the sample (blood, urine ...) or the remark of the person who did the test
  rate            DECIMAL(10,2) NULL,                     -- the charge, fixed when collected
  result_text     TEXT         NULL,
  result_flag     VARCHAR(8)   NULL,                      -- NORMAL, ABNORMAL, CRITICAL
  resulted_at     DATETIME(3)  NULL,
  resulted_by     BIGINT UNSIGNED NULL,
  approved_at     DATETIME(3)  NULL,
  approved_by     BIGINT UNSIGNED NULL,
  reviewed_at     DATETIME(3)  NULL,
  reviewed_by     BIGINT UNSIGNED NULL,
  review_note     VARCHAR(250) NULL,
  cancelled_at    DATETIME(3)  NULL,
  cancelled_by    BIGINT UNSIGNED NULL,
  cancel_reason   VARCHAR(250) NULL,
  CONSTRAINT fk_ip_invest_orders_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_invest_orders_procedures FOREIGN KEY (procedure_id) REFERENCES procedures (id),
  CONSTRAINT fk_ip_invest_orders_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_ip_invest_orders_users FOREIGN KEY (ordered_by) REFERENCES users (id),
  CONSTRAINT chk_ip_invest_orders_rate CHECK (rate IS NULL OR rate >= 0),
  INDEX idx_ip_invest_orders_admission (admission_id, status),
  INDEX idx_ip_invest_orders_status (campus_id, status, ordered_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.INVEST.ACCESS',      'IP', 'Open the Investigation pages'),
  ('IP.INVEST.VIEW',        'IP', 'See the investigation orders and results of admitted patients'),
  ('IP.INVEST.ORDER.ADD',   'IP', 'Order an investigation (laboratory, radiology ...) for an admitted patient'),
  ('IP.INVEST.COLLECT.ADD', 'IP', 'Record that the sample was collected or the test done (this is when it is charged)'),
  ('IP.INVEST.RESULT.ADD',  'IP', 'Enter the result of an investigation'),
  ('IP.INVEST.APPROVE.ADD', 'IP', 'Approve the report of an investigation'),
  ('IP.INVEST.REVIEW.ADD',  'IP', 'Mark an approved report as reviewed by the doctor'),
  ('IP.INVEST.CANCEL.ADD',  'IP', 'Cancel an investigation order before its result (with a reason)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.INVEST.ACCESS', 'IP.INVEST.VIEW', 'IP.INVEST.ORDER.ADD', 'IP.INVEST.COLLECT.ADD', 'IP.INVEST.RESULT.ADD', 'IP.INVEST.APPROVE.ADD', 'IP.INVEST.REVIEW.ADD', 'IP.INVEST.CANCEL.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.INVEST.ACCESS', 'IP.INVEST.VIEW', 'IP.INVEST.ORDER.ADD', 'IP.INVEST.REVIEW.ADD')
WHERE r.code = 'DOCTOR';
