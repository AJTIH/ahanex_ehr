-- 0047_create_hr_automation.sql
-- HR automation worker, step 1 (doc/plan/design-hr-automation.md, section "Data"). Needs 0044 (employees terms, employee_probations) applied first.
-- What/why: a daily HR worker (a) carries out renewals a person approved ahead of time, (b) auto-confirms unattended probation and
--           (c) auto-closes Trainee / NATS terms. This migration only adds the storage and the switches; nothing existing is rewritten.
--             employee_scheduled_terms  a renewal / conversion approved ahead of time for ONE term. The worker runs it on term_start and
--                                       records the outcome (DONE with the new term, FAILED or CANCELLED with a system reason).
--                                       A generated column + unique key allows at most ONE PENDING row per term, so a race or a
--                                       double click cannot schedule it twice; DONE / FAILED / CANCELLED rows stay as history.
--             employee_probations       auto_confirmed = 1 when the worker (not a person) confirmed the probation.
--             job_runs                  generic: one row per job per day (unique), so a restart or a double tick does nothing and
--                                       HR can see what the last run did. Reused by later scheduled jobs.
--             app_settings              the switches, all OFF by default (the worker does nothing until HR turns a feature on).
-- Tables: employee_scheduled_terms, job_runs (create); employee_probations (alter); app_settings (insert rows)

CREATE TABLE employee_scheduled_terms (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id           BIGINT UNSIGNED NOT NULL,
  employee_id         BIGINT UNSIGNED NOT NULL,                          -- the term to close
  action              ENUM('RENEW','CONVERT') NOT NULL,
  category_id         BIGINT UNSIGNED NOT NULL,                          -- the category of the next term
  term_start          DATE NOT NULL,                                     -- when the next term starts = when the worker runs it
  status              ENUM('PENDING','DONE','CANCELLED','FAILED') NOT NULL DEFAULT 'PENDING',
  approved_by         BIGINT UNSIGNED NOT NULL,
  approved_at         DATETIME(3) NOT NULL,
  executed_at         DATETIME(3) NULL,
  result_employee_id  BIGINT UNSIGNED NULL,                              -- the new term, when DONE
  reason              VARCHAR(200) NULL,                                 -- system text only: why it failed or was cancelled
  cancelled_by        BIGINT UNSIGNED NULL,
  cancelled_at        DATETIME(3) NULL,
  created_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by          BIGINT UNSIGNED NULL,
  updated_by          BIGINT UNSIGNED NULL,
  pending_employee_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'PENDING', employee_id, NULL)) VIRTUAL,
  CONSTRAINT uk_scheduled_terms_one_pending UNIQUE (pending_employee_id),
  CONSTRAINT fk_scheduled_terms_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_scheduled_terms_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT fk_scheduled_terms_categories FOREIGN KEY (category_id) REFERENCES employment_categories (id),
  CONSTRAINT fk_scheduled_terms_result_employees FOREIGN KEY (result_employee_id) REFERENCES employees (id),
  CONSTRAINT fk_scheduled_terms_approved_by FOREIGN KEY (approved_by) REFERENCES users (id),
  CONSTRAINT fk_scheduled_terms_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id),
  CONSTRAINT chk_scheduled_terms_done CHECK (status <> 'DONE' OR result_employee_id IS NOT NULL),
  CONSTRAINT chk_scheduled_terms_reason CHECK (status NOT IN ('FAILED','CANCELLED') OR reason IS NOT NULL),
  INDEX idx_scheduled_terms_status_start (status, term_start),
  INDEX idx_scheduled_terms_employee (employee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE employee_probations
  ADD COLUMN auto_confirmed TINYINT(1) NOT NULL DEFAULT 0 AFTER confirmed_on;

CREATE TABLE job_runs (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  job_name       VARCHAR(60) NOT NULL,
  run_date       DATE NOT NULL,                                          -- the hospital day the run is for
  started_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  finished_at    DATETIME(3) NULL,
  status         ENUM('RUNNING','OK','PARTIAL','FAILED') NOT NULL DEFAULT 'RUNNING',
  summary        JSON NULL,                                              -- counts per action; never personal data
  error_message  VARCHAR(500) NULL,
  CONSTRAINT uk_job_runs_job_date UNIQUE (job_name, run_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- All features OFF until HR switches them on (Settings). INSERT IGNORE keeps any value already set.
INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('hr.auto_renew_enabled', '0'),
  ('hr.probation_auto_confirm_enabled', '0'),
  ('hr.probation_auto_confirm_days', '7'),
  ('hr.auto_close_trainee_enabled', '0'),
  ('hr.worker_time', '00:30');
