-- 0072_create_earn_types_pay_heads_and_pay_lines.sql
-- HRM pay masters and employee wages (doc/plan/design-hr-pay-heads-and-wages.md, approved 2026-11-24; plan: doc/plan/plan-hr-pay-heads-and-wages.md).
-- What/why: the pay side of an employee record, classified to the Indian labour standard.
--             earn_types          a short master; each earn type is an EARNING or a DEDUCTION (InteliQo hrm_earning_type).
--             pay_heads           the individual earnings and deductions (Basic + DA, HRA, Hostel fee ...), each under one earn type.
--                                 The treatment flags say what the head counts toward: wages under the Code on Wages s.2(y), PF,
--                                 ESI, Profession Tax, LWF, TDS, bonus, gratuity. No rate, ceiling or slab is stored (later payroll slice).
--                                 The flags apply to earning heads only; the service stores 0 for a deduction head.
--             employee_pay_lines  one row per head per period of one TERM (employees.id = one Emp No): a monthly rupee amount from a
--                                 day. Append-only: a change closes the open line the day before and inserts a new one; a mistake is
--                                 voided (voided_at / voided_by, set once), never edited. SENSITIVE data (PAYROLL.* rights + the user's switch).
--           The three InteliQo earn types are inserted for every existing campus; a new database gets them from database/seed.js.
--           Rights: Earn types and Pay heads (Access/View/Add/Edit), HR.WAGE.ACCESS, PAYROLL.EDIT, given to SUPER_ADMIN and ADMIN only.
-- Tables: earn_types, pay_heads, employee_pay_lines (create); permissions, role_permissions (insert rows)

CREATE TABLE earn_types (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  kind        ENUM('EARNING','DEDUCTION') NOT NULL,
  is_active   TINYINT(1) NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_earn_types_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_earn_types_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_earn_types_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE pay_heads (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  earn_type_id     BIGINT UNSIGNED NOT NULL,
  name             VARCHAR(150) NOT NULL,
  nature           ENUM('FIXED','VARIABLE') NOT NULL DEFAULT 'FIXED',    -- a tag for the payroll slice; a variable head may still carry a standing line
  is_code_wage     TINYINT(1) NOT NULL DEFAULT 0,                        -- wages under the Code on Wages s.2(y): basic, DA, retaining allowance
  in_pf_wages      TINYINT(1) NOT NULL DEFAULT 0,
  in_esi_wages     TINYINT(1) NOT NULL DEFAULT 0,
  in_pt_base       TINYINT(1) NOT NULL DEFAULT 0,
  in_lwf_base      TINYINT(1) NOT NULL DEFAULT 0,
  in_tds_taxable   TINYINT(1) NOT NULL DEFAULT 0,
  in_bonus_base    TINYINT(1) NOT NULL DEFAULT 0,
  in_gratuity_base TINYINT(1) NOT NULL DEFAULT 0,
  is_active        TINYINT(1) NOT NULL DEFAULT 1,
  legacy_id        BIGINT UNSIGNED NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NULL,
  updated_by       BIGINT UNSIGNED NULL,
  CONSTRAINT uk_pay_heads_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_pay_heads_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_pay_heads_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_pay_heads_earn_types FOREIGN KEY (earn_type_id) REFERENCES earn_types (id),
  INDEX idx_pay_heads_earn_type (earn_type_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE employee_pay_lines (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  employee_id    BIGINT UNSIGNED NOT NULL,                               -- one term / Emp No (employees.id)
  pay_head_id    BIGINT UNSIGNED NOT NULL,
  amount         DECIMAL(12,2) NOT NULL,                                 -- rupees per month
  effective_from DATE NOT NULL,
  effective_to   DATE NULL,                                              -- NULL = no end yet
  voided_at      DATETIME(3) NULL,                                       -- entered by mistake; set once, never cleared
  voided_by      BIGINT UNSIGNED NULL,
  replaces_line_id BIGINT UNSIGNED NULL,                                 -- set at insert by a CHANGE: the line it closed the day before. A void reopens only that line.
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NULL,
  CONSTRAINT fk_employee_pay_lines_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT fk_employee_pay_lines_pay_heads FOREIGN KEY (pay_head_id) REFERENCES pay_heads (id),
  CONSTRAINT fk_employee_pay_lines_replaces FOREIGN KEY (replaces_line_id) REFERENCES employee_pay_lines (id),
  CONSTRAINT chk_employee_pay_lines_amount CHECK (amount > 0),
  CONSTRAINT chk_employee_pay_lines_dates CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CONSTRAINT chk_employee_pay_lines_void CHECK ((voided_at IS NULL) = (voided_by IS NULL)),
  INDEX idx_employee_pay_lines_employee_head (employee_id, pay_head_id, effective_from),
  INDEX idx_employee_pay_lines_head (pay_head_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO earn_types (campus_id, name, kind)
SELECT c.id, v.name, v.kind
FROM campuses c
JOIN (
  SELECT 'Fixed wages' AS name, 'EARNING' AS kind
  UNION ALL SELECT 'Earnings', 'EARNING'
  UNION ALL SELECT 'Deductions', 'DEDUCTION'
) v;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.EARNTYPE.ACCESS', 'HR', 'Open the Earn types menu'),
  ('HR.EARNTYPE.VIEW',   'HR', 'View earn types'),
  ('HR.EARNTYPE.ADD',    'HR', 'Create earn types'),
  ('HR.EARNTYPE.EDIT',   'HR', 'Edit and deactivate earn types'),
  ('HR.PAYHEAD.ACCESS',  'HR', 'Open the Pay heads menu'),
  ('HR.PAYHEAD.VIEW',    'HR', 'View pay heads and their statutory treatment'),
  ('HR.PAYHEAD.ADD',     'HR', 'Create pay heads'),
  ('HR.PAYHEAD.EDIT',    'HR', 'Edit and deactivate pay heads'),
  ('HR.WAGE.ACCESS',     'HR', 'Open the Wages menu (the list holds no amounts; pay lines need the PAYROLL rights and the sensitive-data switch)'),
  ('PAYROLL.EDIT',       'PAYROLL', 'Add, change, end, void and copy employee pay lines (sensitive: also needs the sensitive-data switch; grant it together with PAYROLL.VIEW)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'HR.EARNTYPE.ACCESS', 'HR.EARNTYPE.VIEW', 'HR.EARNTYPE.ADD', 'HR.EARNTYPE.EDIT',
  'HR.PAYHEAD.ACCESS', 'HR.PAYHEAD.VIEW', 'HR.PAYHEAD.ADD', 'HR.PAYHEAD.EDIT',
  'HR.WAGE.ACCESS', 'PAYROLL.EDIT'
)
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
