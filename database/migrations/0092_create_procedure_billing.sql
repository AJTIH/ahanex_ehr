-- 0092_create_procedure_billing.sql
-- Clinic, procedure billing (approved 2026-11-29: groups, categories, procedures with min / max rate, and a saved bill).
-- What/why: the procedure master the billing desk picks from, and the bill that records what was charged.
--             procedure_groups      the top grouping (Procedures, Laboratory, ...); same shape as the other clinic lookup lists
--             procedure_categories  a category inside one group (Nursing, Cardiology, ...)
--             procedures            one billable service: group + category, the standard rate (editable), and the lowest and highest
--                                   rate a bill line may carry (min_amount <= rate <= max_amount)
--             bills                 one bill: for a registered patient (patient_id) or a walk-in with no UHID (walk_in_name / mobile).
--                                   Bill number from the INVOICE numbering series. The total is stored as billed.
--             bill_lines            what was billed: the procedure as it was named and priced that day (snapshots), quantity, rate, amount
--           A bill and its lines are never edited or deleted here; cancellation, credit notes, discounts, GST and payments are a later plan.
--           Money is DECIMAL(10,2). Masters are deactivated, never deleted.
--           Rights: CLINIC.PROCGROUP.* / CLINIC.PROCCAT.* / CLINIC.PROCEDURE.* (Access / View / Add / Edit), BILL.* (Access / View / Add).
-- Tables: procedure_groups, procedure_categories, procedures, bills, bill_lines (create); permissions, role_permissions (insert rows)

CREATE TABLE procedure_groups (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_procedure_groups_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_procedure_groups_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_procedure_groups_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE procedure_categories (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  group_id    BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_procedure_categories_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_procedure_categories_group_name UNIQUE (group_id, name),
  CONSTRAINT fk_procedure_categories_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_procedure_categories_groups FOREIGN KEY (group_id) REFERENCES procedure_groups (id),
  INDEX idx_procedure_categories_group (group_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE procedures (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id    BIGINT UNSIGNED NOT NULL,
  code         VARCHAR(10)  NOT NULL,
  name         VARCHAR(150) NOT NULL,
  group_id     BIGINT UNSIGNED NOT NULL,
  category_id  BIGINT UNSIGNED NOT NULL,
  rate         DECIMAL(10,2) NOT NULL,               -- the standard rate; a bill line starts at this
  min_amount   DECIMAL(10,2) NOT NULL,               -- the lowest rate a bill line may carry
  max_amount   DECIMAL(10,2) NOT NULL,               -- the highest rate a bill line may carry
  is_active    TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by   BIGINT UNSIGNED NULL,
  updated_by   BIGINT UNSIGNED NULL,
  CONSTRAINT uk_procedures_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_procedures_category_name UNIQUE (category_id, name),
  CONSTRAINT fk_procedures_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_procedures_groups FOREIGN KEY (group_id) REFERENCES procedure_groups (id),
  CONSTRAINT fk_procedures_categories FOREIGN KEY (category_id) REFERENCES procedure_categories (id),
  CONSTRAINT chk_procedures_range CHECK (min_amount >= 0 AND min_amount <= rate AND rate <= max_amount),
  INDEX idx_procedures_campus_active (campus_id, is_active, name),
  INDEX idx_procedures_group (group_id),
  INDEX idx_procedures_category (category_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE bills (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  bill_no          VARCHAR(20)  NOT NULL,
  patient_id       BIGINT UNSIGNED NULL,              -- NULL = direct (walk-in) bill with no UHID
  walk_in_name     VARCHAR(120) NULL,
  walk_in_mobile   VARCHAR(15)  NULL,
  bill_date        DATE         NOT NULL,
  total_amount     DECIMAL(10,2) NOT NULL,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_bills_campus_no UNIQUE (campus_id, bill_no),
  CONSTRAINT fk_bills_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_bills_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_bills_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_bills_party CHECK (patient_id IS NOT NULL OR walk_in_name IS NOT NULL),
  CONSTRAINT chk_bills_total CHECK (total_amount >= 0),
  INDEX idx_bills_campus_date (campus_id, bill_date),
  INDEX idx_bills_patient (patient_id, bill_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE bill_lines (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bill_id         BIGINT UNSIGNED NOT NULL,
  line_no         SMALLINT UNSIGNED NOT NULL,
  procedure_id    BIGINT UNSIGNED NOT NULL,
  procedure_code  VARCHAR(10)  NOT NULL,              -- as named that day, so a later rename does not change an old bill
  procedure_name  VARCHAR(150) NOT NULL,
  group_name      VARCHAR(150) NOT NULL,
  category_name   VARCHAR(150) NOT NULL,
  quantity        SMALLINT UNSIGNED NOT NULL,
  rate            DECIMAL(10,2) NOT NULL,
  amount          DECIMAL(10,2) NOT NULL,             -- quantity x rate, worked out on the server
  CONSTRAINT uk_bill_lines_no UNIQUE (bill_id, line_no),
  CONSTRAINT fk_bill_lines_bills FOREIGN KEY (bill_id) REFERENCES bills (id),
  CONSTRAINT fk_bill_lines_procedures FOREIGN KEY (procedure_id) REFERENCES procedures (id),
  CONSTRAINT chk_bill_lines_quantity CHECK (quantity > 0),
  INDEX idx_bill_lines_procedure (procedure_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('CLINIC.PROCGROUP.ACCESS', 'CLINIC', 'Open the Procedure groups menu'),
  ('CLINIC.PROCGROUP.VIEW',   'CLINIC', 'View procedure groups'),
  ('CLINIC.PROCGROUP.ADD',    'CLINIC', 'Create procedure groups'),
  ('CLINIC.PROCGROUP.EDIT',   'CLINIC', 'Edit and deactivate procedure groups'),
  ('CLINIC.PROCCAT.ACCESS',   'CLINIC', 'Open the Procedure categories menu'),
  ('CLINIC.PROCCAT.VIEW',     'CLINIC', 'View procedure categories'),
  ('CLINIC.PROCCAT.ADD',      'CLINIC', 'Create procedure categories'),
  ('CLINIC.PROCCAT.EDIT',     'CLINIC', 'Edit and deactivate procedure categories'),
  ('CLINIC.PROCEDURE.ACCESS', 'CLINIC', 'Open the Procedures menu'),
  ('CLINIC.PROCEDURE.VIEW',   'CLINIC', 'View procedures and their rates'),
  ('CLINIC.PROCEDURE.ADD',    'CLINIC', 'Create procedures'),
  ('CLINIC.PROCEDURE.EDIT',   'CLINIC', 'Edit procedures, change rates, deactivate procedures'),
  ('BILL.ACCESS',             'BILL',   'Open procedure billing'),
  ('BILL.VIEW',               'BILL',   'View saved bills'),
  ('BILL.ADD',                'BILL',   'Create a procedure bill');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'CLINIC.PROCGROUP.ACCESS', 'CLINIC.PROCGROUP.VIEW', 'CLINIC.PROCGROUP.ADD', 'CLINIC.PROCGROUP.EDIT',
  'CLINIC.PROCCAT.ACCESS', 'CLINIC.PROCCAT.VIEW', 'CLINIC.PROCCAT.ADD', 'CLINIC.PROCCAT.EDIT',
  'CLINIC.PROCEDURE.ACCESS', 'CLINIC.PROCEDURE.VIEW', 'CLINIC.PROCEDURE.ADD', 'CLINIC.PROCEDURE.EDIT',
  'BILL.ACCESS', 'BILL.VIEW', 'BILL.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
