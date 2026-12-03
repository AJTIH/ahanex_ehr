-- IP module, part 6: Medicine usage. The medicines an admitted patient is ordered, issued by the pharmacy and given by the nurses, kept as three separate
-- things (the design says issue and administration must not be treated as the same transaction):
--   ip_medicine_orders    the doctor's medication order: the medicine (item master), dose, route, frequency, times a day (empty = as needed / SOS), units of
--                         the item per dose, days, start and end date, timing (before / after food), instructions. ACTIVE until it runs out or is STOPPED.
--   ip_medicine_doses     the medication chart (MAR): one row per scheduled dose with the time it was due, and what happened: GIVEN, NOT_GIVEN, HELD or
--                         REFUSED (with who, when, the dose and the remarks). Doses of a stopped order that were not given become CANCELLED. An as-needed
--                         dose is added when it is given.
--   ip_medicine_issues    what the pharmacy issued to the patient, batch by batch (stock is taken from the batch and a ledger row written, in the same
--                         transaction): the item and batch as they were, quantity, the batch MRP as the rate, the amount, how much was returned. An issue is
--                         for an order, or EMERGENCY (no order) with a reason. The patient's medicine charge is (issued - returned) x rate.
--   ip_medicine_returns   unused medicine sent back to the pharmacy (put back into the same batch). Append-only.
--   stock_ledger          two new movements, IP_ISSUE and IP_RETURN, and a new source, IP_MEDICINE
-- Rights (module IP): IP.MEDICINE.ACCESS / VIEW (open the medicine pages), IP.MEDORDER.ADD (order and stop), IP.MAR.ADD (record the doses given),
-- IP.MEDISSUE.ADD (issue and take back). Super admin and Admin get all of them; the Doctor role gets IP.MEDICINE.ACCESS / VIEW and IP.MEDORDER.ADD.
-- Tables: ip_medicine_orders, ip_medicine_doses, ip_medicine_issues, ip_medicine_returns (create); stock_ledger (alter); permissions, role_permissions (insert rows)

ALTER TABLE stock_ledger
  MODIFY movement_type ENUM('RECEIPT','ISSUE','ADJUST_IN','ADJUST_OUT','SALE','SALE_RETURN','IP_ISSUE','IP_RETURN') NOT NULL,
  MODIFY source_type   ENUM('PURCHASE_RECEIPT','ADJUSTMENT','PHARMACY_SALE','IP_MEDICINE') NOT NULL;

CREATE TABLE ip_medicine_orders (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  admission_id    BIGINT UNSIGNED NOT NULL,
  item_id         BIGINT UNSIGNED NOT NULL,
  dose            VARCHAR(50)  NOT NULL,                 -- "500 mg", as the doctor writes it
  route           VARCHAR(10)  NOT NULL,                 -- ORAL, IV, IM, SC, TOPICAL, INHALATION, OTHER
  frequency       VARCHAR(150) NOT NULL,                 -- the name from the Frequencies master, or typed
  times_per_day   TINYINT UNSIGNED NULL,                 -- NULL = as needed (SOS)
  units_per_dose  DECIMAL(6,2) NOT NULL DEFAULT 1,       -- units of the item (tablets, ml ...) one dose takes: the pharmacy's quantity
  duration_days   SMALLINT UNSIGNED NOT NULL,
  start_date      DATE         NOT NULL,
  end_date        DATE         NOT NULL,
  timing          VARCHAR(6)   NOT NULL DEFAULT 'ANY',   -- ANY, BEFORE, AFTER (food)
  instructions    VARCHAR(250) NULL,
  estimated_qty   INT UNSIGNED NULL,                     -- units for the whole course (times a day x days x units per dose); NULL for as needed
  doctor_id       BIGINT UNSIGNED NULL,
  status          VARCHAR(8)   NOT NULL DEFAULT 'ACTIVE', -- ACTIVE, STOPPED
  stopped_at      DATETIME(3)  NULL,
  stopped_by      BIGINT UNSIGNED NULL,
  stop_reason     VARCHAR(250) NULL,
  ordered_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ordered_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_medicine_orders_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_medicine_orders_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT fk_ip_medicine_orders_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_ip_medicine_orders_users FOREIGN KEY (ordered_by) REFERENCES users (id),
  CONSTRAINT chk_ip_medicine_orders_units CHECK (units_per_dose > 0),
  INDEX idx_ip_medicine_orders_admission (admission_id, status),
  INDEX idx_ip_medicine_orders_status (campus_id, status, end_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_medicine_doses (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  admission_id   BIGINT UNSIGNED NOT NULL,
  order_id       BIGINT UNSIGNED NOT NULL,
  scheduled_at   DATETIME(3)  NOT NULL,
  status         VARCHAR(10)  NOT NULL DEFAULT 'PENDING', -- PENDING, GIVEN, NOT_GIVEN, HELD, REFUSED, CANCELLED
  actual_at      DATETIME(3)  NULL,
  given_dose     VARCHAR(50)  NULL,
  route          VARCHAR(10)  NULL,
  administered_by BIGINT UNSIGNED NULL,
  remarks        VARCHAR(250) NULL,
  as_needed      TINYINT(1)   NOT NULL DEFAULT 0,        -- 1 = a dose of an as-needed order, added when it was given
  CONSTRAINT uk_ip_medicine_doses UNIQUE (order_id, scheduled_at),
  CONSTRAINT fk_ip_medicine_doses_orders FOREIGN KEY (order_id) REFERENCES ip_medicine_orders (id),
  CONSTRAINT fk_ip_medicine_doses_users FOREIGN KEY (administered_by) REFERENCES users (id),
  INDEX idx_ip_medicine_doses_due (campus_id, status, scheduled_at),
  INDEX idx_ip_medicine_doses_admission (admission_id, scheduled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_medicine_issues (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  admission_id   BIGINT UNSIGNED NOT NULL,
  order_id       BIGINT UNSIGNED NULL,                    -- NULL = an emergency issue without an order
  kind           VARCHAR(9)   NOT NULL,                   -- ORDER or EMERGENCY
  item_id        BIGINT UNSIGNED NOT NULL,
  batch_id       BIGINT UNSIGNED NOT NULL,
  item_code      VARCHAR(15)  NOT NULL,
  item_name      VARCHAR(150) NOT NULL,
  batch_no       VARCHAR(40)  NOT NULL,
  expiry_date    DATE         NULL,
  quantity       INT UNSIGNED NOT NULL,
  returned_qty   INT UNSIGNED NOT NULL DEFAULT 0,
  rate           DECIMAL(10,2) NOT NULL,                  -- the batch's MRP per unit
  remarks        VARCHAR(250) NULL,
  issued_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  issued_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_medicine_issues_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_medicine_issues_orders FOREIGN KEY (order_id) REFERENCES ip_medicine_orders (id),
  CONSTRAINT fk_ip_medicine_issues_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT fk_ip_medicine_issues_batches FOREIGN KEY (batch_id) REFERENCES stock_batches (id),
  CONSTRAINT fk_ip_medicine_issues_users FOREIGN KEY (issued_by) REFERENCES users (id),
  CONSTRAINT chk_ip_medicine_issues_qty CHECK (quantity > 0 AND returned_qty <= quantity),
  INDEX idx_ip_medicine_issues_admission (admission_id, issued_at),
  INDEX idx_ip_medicine_issues_order (order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_medicine_returns (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id    BIGINT UNSIGNED NOT NULL,
  issue_id     BIGINT UNSIGNED NOT NULL,
  quantity     INT UNSIGNED NOT NULL,
  reason       VARCHAR(250) NOT NULL,
  returned_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  returned_by  BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_medicine_returns_issues FOREIGN KEY (issue_id) REFERENCES ip_medicine_issues (id),
  CONSTRAINT fk_ip_medicine_returns_users FOREIGN KEY (returned_by) REFERENCES users (id),
  CONSTRAINT chk_ip_medicine_returns_qty CHECK (quantity > 0),
  INDEX idx_ip_medicine_returns_issue (issue_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.MEDICINE.ACCESS',  'IP', 'Open the Medicine pages'),
  ('IP.MEDICINE.VIEW',    'IP', 'See the medicine orders, the medication chart and the medicines issued to admitted patients'),
  ('IP.MEDORDER.ADD',     'IP', 'Order a medicine for an admitted patient and stop an order (a doctor)'),
  ('IP.MAR.ADD',          'IP', 'Record whether a scheduled dose was given, not given, held or refused (nursing)'),
  ('IP.MEDISSUE.ADD',     'IP', 'Issue medicine to an admitted patient from the pharmacy stock and take unused medicine back');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.MEDICINE.ACCESS', 'IP.MEDICINE.VIEW', 'IP.MEDORDER.ADD', 'IP.MAR.ADD', 'IP.MEDISSUE.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.MEDICINE.ACCESS', 'IP.MEDICINE.VIEW', 'IP.MEDORDER.ADD')
WHERE r.code = 'DOCTOR';
