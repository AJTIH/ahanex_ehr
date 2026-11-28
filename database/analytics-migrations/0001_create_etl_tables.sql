-- 0001_create_etl_tables.sql  (BIS analytics database)
-- What/why: tracking tables for fetching data from the Oracle EHR into this database (bis-architecture.md §4,
--           "etl_" layer): one row per fetch run, a log line per step, the last successful fetch point per
--           dataset, and the fetch settings. Powers the BIS data-fetch settings page and the worker.
-- Tables: etl_job_runs, etl_run_logs, etl_watermarks, etl_settings
-- Notes:  timestamps are UTC DATETIME(3). window_from / window_to are the SOURCE-side (hospital local,
--         Asia/Kolkata) times that were requested from Oracle, stored as naive DATETIME.
--         requested_by_user_id refers to users.id in the OPERATIONAL database — no FK across databases.

CREATE TABLE etl_job_runs (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  dataset_code         VARCHAR(60) NOT NULL,
  trigger_type         ENUM('MANUAL','SCHEDULED') NOT NULL,
  status               ENUM('QUEUED','RUNNING','SUCCESS','FAILED','CANCELLED') NOT NULL DEFAULT 'QUEUED',
  scheduled_for_date   DATE NULL,                       -- set for SCHEDULED runs: makes the nightly enqueue idempotent
  requested_by_user_id BIGINT UNSIGNED NULL,            -- NULL for scheduled runs
  requested_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  started_at           DATETIME(3) NULL,
  finished_at          DATETIME(3) NULL,
  window_from          DATETIME NULL,                   -- NULL for snapshot datasets
  window_to            DATETIME NULL,
  rows_extracted       INT UNSIGNED NOT NULL DEFAULT 0,
  rows_loaded          INT UNSIGNED NOT NULL DEFAULT 0,
  error_message        VARCHAR(1000) NULL,
  CONSTRAINT uk_etl_job_runs_scheduled UNIQUE (dataset_code, scheduled_for_date),
  INDEX idx_etl_job_runs_status_requested (status, requested_at),
  INDEX idx_etl_job_runs_dataset_requested (dataset_code, requested_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE etl_run_logs (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  run_id     BIGINT UNSIGNED NOT NULL,
  logged_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  level      ENUM('INFO','WARN','ERROR') NOT NULL DEFAULT 'INFO',
  message    VARCHAR(1000) NOT NULL,
  INDEX idx_etl_run_logs_run (run_id, id),
  CONSTRAINT fk_etl_run_logs_runs FOREIGN KEY (run_id) REFERENCES etl_job_runs (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE etl_watermarks (
  dataset_code           VARCHAR(60) NOT NULL PRIMARY KEY,
  last_success_watermark DATETIME NULL,                 -- source-local end (exclusive) of the last successful window
  last_success_at        DATETIME(3) NULL,
  last_run_id            BIGINT UNSIGNED NULL,
  last_rows_loaded       INT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE etl_settings (
  setting_key   VARCHAR(60) NOT NULL PRIMARY KEY,
  setting_value VARCHAR(200) NOT NULL,
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by    BIGINT UNSIGNED NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Defaults (not environment-specific): nightly fetch on, 01:30 IST, previous day + 3-day recheck.
INSERT INTO etl_settings (setting_key, setting_value) VALUES
  ('nightly_enabled', '1'),
  ('nightly_time', '01:30'),
  ('recheck_days', '3');
