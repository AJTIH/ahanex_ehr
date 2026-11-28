-- 0084_create_payroll_periods.sql
-- Payroll generation, slice 1 (plan: doc/plan/plan-hr-payroll-generation-slice1.md; design: doc/plan/design-hr-payroll-generation.md sections 4.6 and 4.7).
-- What/why: HR picks an organization and a month, passes a pre-check and starts a run. Starting freezes the month: a row in payroll_periods exists ONLY while the month
--           is Locked or Finalised (no row = Open), so one row per organization and month is the whole lock (the UNIQUE key also stops a second start). The run is a
--           background job that stores, per employee, a snapshot of the days and amounts so the review screen shows exactly what was calculated. No statutory amount here.
--             payroll_periods            the lock and the job state: status LOCKED / FINALISED, who started and when, the job (QUEUED / RUNNING / DONE / FAILED), progress,
--                                        a plain job error (no secrets), and a cancel request the job honours at its next chunk.
--             payroll_period_events      append-only history: started, cancelled, finalised, an employee excluded / included, with who, when and a reason (no amounts).
--                                        period_id has no FK on purpose: a cancelled period's row is deleted, its history stays.
--             payroll_run_lines          one row per employee per period: day result and gross / deductions / net as DECIMAL(12,2), status OK / EXCEPTION / EXCLUDED.
--             payroll_run_line_items     one row per earning / deduction so each number can be explained.
--           Rights (no table): HR.PAYROLL.ACCESS, PAYROLL.RUN, PAYROLL.FINALISE are added below and given to SUPER_ADMIN and ADMIN only; amounts reuse PAYROLL.VIEW.
-- Tables: payroll_periods, payroll_period_events, payroll_run_lines, payroll_run_line_items (create); permissions, role_permissions (insert)
-- Not applied until the owner has seen it (npm run db:migrate).

CREATE TABLE payroll_periods (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id         BIGINT UNSIGNED NOT NULL,
  organization_id   BIGINT UNSIGNED NOT NULL,
  period_month      CHAR(7) NOT NULL,                              -- 'YYYY-MM'
  status            ENUM('LOCKED','FINALISED') NOT NULL DEFAULT 'LOCKED',
  started_by        BIGINT UNSIGNED NOT NULL,
  started_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  finalised_by      BIGINT UNSIGNED NULL,
  finalised_at      DATETIME(3) NULL,
  job_state         ENUM('QUEUED','RUNNING','DONE','FAILED') NOT NULL DEFAULT 'QUEUED',
  employees_total   INT UNSIGNED NOT NULL DEFAULT 0,
  employees_done    INT UNSIGNED NOT NULL DEFAULT 0,
  job_error         VARCHAR(500) NULL,
  cancel_requested  TINYINT(1) NOT NULL DEFAULT 0,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_payroll_periods_org_month UNIQUE (organization_id, period_month),
  CONSTRAINT fk_payroll_periods_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_payroll_periods_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id),
  CONSTRAINT fk_payroll_periods_started_by FOREIGN KEY (started_by) REFERENCES users (id),
  CONSTRAINT fk_payroll_periods_finalised_by FOREIGN KEY (finalised_by) REFERENCES users (id),
  INDEX idx_payroll_periods_job (job_state, id),
  INDEX idx_payroll_periods_campus (campus_id, period_month)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE payroll_period_events (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  period_id        BIGINT UNSIGNED NULL,                           -- no FK: a cancelled period's row is deleted and this history stays
  campus_id        BIGINT UNSIGNED NOT NULL,
  organization_id  BIGINT UNSIGNED NOT NULL,
  period_month     CHAR(7) NOT NULL,
  event            ENUM('STARTED','CANCELLED','FINALISED','EXCLUDED','INCLUDED') NOT NULL,
  actor_id         BIGINT UNSIGNED NOT NULL,
  reason           VARCHAR(200) NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_payroll_period_events_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_payroll_period_events_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id),
  CONSTRAINT fk_payroll_period_events_actor FOREIGN KEY (actor_id) REFERENCES users (id),
  INDEX idx_payroll_period_events_month (organization_id, period_month, id),
  INDEX idx_payroll_period_events_period (period_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE payroll_run_lines (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  period_id         BIGINT UNSIGNED NOT NULL,
  employee_id       BIGINT UNSIGNED NOT NULL,
  employment_id     BIGINT UNSIGNED NOT NULL,
  assignment_id     BIGINT UNSIGNED NULL,                          -- the employment_assignments row (organization) the days were counted against
  days_in_period    SMALLINT UNSIGNED NOT NULL,
  paid_days         DECIMAL(5,1) NOT NULL DEFAULT 0,
  lop_days          DECIMAL(5,1) NOT NULL DEFAULT 0,
  gross             DECIMAL(12,2) NOT NULL DEFAULT 0,
  deductions        DECIMAL(12,2) NOT NULL DEFAULT 0,
  net               DECIMAL(12,2) NOT NULL DEFAULT 0,              -- may be negative: such a line is an EXCEPTION
  status            ENUM('OK','EXCEPTION','EXCLUDED') NOT NULL DEFAULT 'OK',
  note              VARCHAR(300) NULL,
  exclude_reason    VARCHAR(200) NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_payroll_run_lines_period_employee UNIQUE (period_id, employee_id),
  CONSTRAINT fk_payroll_run_lines_periods FOREIGN KEY (period_id) REFERENCES payroll_periods (id),
  CONSTRAINT fk_payroll_run_lines_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT fk_payroll_run_lines_employments FOREIGN KEY (employment_id) REFERENCES employments (id),
  CONSTRAINT fk_payroll_run_lines_assignments FOREIGN KEY (assignment_id) REFERENCES employment_assignments (id),
  INDEX idx_payroll_run_lines_status (period_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE payroll_run_line_items (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  run_line_id   BIGINT UNSIGNED NOT NULL,
  pay_head_id   BIGINT UNSIGNED NOT NULL,
  head_name     VARCHAR(120) NOT NULL,                             -- the pay head's name when calculated (a snapshot)
  kind          ENUM('EARNING','DEDUCTION') NOT NULL,
  amount        DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_payroll_run_line_items_lines FOREIGN KEY (run_line_id) REFERENCES payroll_run_lines (id),
  CONSTRAINT fk_payroll_run_line_items_pay_heads FOREIGN KEY (pay_head_id) REFERENCES pay_heads (id),
  INDEX idx_payroll_run_line_items_line (run_line_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.PAYROLL.ACCESS', 'HR', 'Open the Payroll menu (Payroll generation); amounts need PAYROLL.VIEW and the sensitive-data switch'),
  ('PAYROLL.RUN',       'PAYROLL', 'Start and cancel a payroll run for an organization and month, and exclude or include an employee in it'),
  ('PAYROLL.FINALISE',  'PAYROLL', 'Finalise a payroll run (kept separate from PAYROLL.RUN so the person who starts need not be the one who closes)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('HR.PAYROLL.ACCESS', 'PAYROLL.RUN', 'PAYROLL.FINALISE')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
