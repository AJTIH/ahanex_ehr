-- 0075_create_attendance_punches.sql
-- HRM attendance, slice 1: punches copied from the ZK software's database (design: doc/plan/design-hrm-attendance-punches.md, approved 2026-11-25;
-- plan: doc/plan/plan-hrm-attendance-punches-s1.md). All tables are new and have no relation to the legacy schema.
-- What/why: the worker (npm run punch:worker) reads zketco_tmck.iclock_transaction READ ONLY by id watermark and writes the new punches here, matched to an
--           employment by Emp No; the Settings -> HRM -> Punch sync page shows the sync, its devices and its runs.
--             attendance_punches     one row per ZK punch, never updated except that an UNMATCHED punch becomes MATCHED when its Emp No appears in MediNex.
--                                    source_id is the ZK row id (UNIQUE per campus = a punch is never copied twice). punched_at is UTC (the ZK time is
--                                    India local time). punch_state is kept as information only: on these devices it is not a reliable in / out.
--                                    BAD_TIME = a device clock gone wrong (before 2020 or more than a day ahead): kept, never used.
--             attendance_terminals   the devices seen, filled by the worker; counts_for_attendance lets HR switch a lift or door controller off.
--             attendance_sync_state  one row per campus: the watermark (last_source_id), the first day to import (start_date), the on / off switch, the interval,
--                                    a manual "run now" request and the worker's heartbeat.
--             attendance_sync_runs   one row per poll: counts and a short generic error (never a host, user or password).
--             rights                 HR.PUNCHSYNC.ACCESS / VIEW / EDIT, given to SUPER_ADMIN and ADMIN (EDIT) and HR_MANAGER (ACCESS, VIEW).
-- Tables: attendance_punches, attendance_terminals, attendance_sync_state, attendance_sync_runs (create); permissions, role_permissions (insert rows)

CREATE TABLE attendance_punches (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  source_id      BIGINT UNSIGNED NOT NULL,                                -- the id of the row in the ZK database
  source_code    VARCHAR(20) NOT NULL,                                    -- the ZK emp_code as received (an Emp No when it matches)
  employment_id  BIGINT UNSIGNED NULL,
  punched_at     DATETIME(3) NOT NULL,                                    -- UTC
  punch_state    VARCHAR(5) NULL,
  verify_type    SMALLINT NULL,
  terminal_sn    VARCHAR(50) NULL,
  match_status   ENUM('MATCHED','UNMATCHED','BAD_TIME') NOT NULL,
  received_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_attendance_punches_source UNIQUE (campus_id, source_id),
  CONSTRAINT fk_attendance_punches_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_attendance_punches_employments FOREIGN KEY (employment_id) REFERENCES employments (id),
  INDEX idx_attendance_punches_employment (employment_id, punched_at),
  INDEX idx_attendance_punches_match (match_status, source_code),
  INDEX idx_attendance_punches_time (punched_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE attendance_terminals (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id             BIGINT UNSIGNED NOT NULL,
  terminal_sn           VARCHAR(50) NOT NULL,
  alias                 VARCHAR(50) NULL,
  area                  VARCHAR(120) NULL,
  counts_for_attendance TINYINT(1) NOT NULL DEFAULT 1,
  first_seen_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_punch_at         DATETIME(3) NULL,
  punch_count           INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by            BIGINT UNSIGNED NULL,
  CONSTRAINT uk_attendance_terminals_sn UNIQUE (campus_id, terminal_sn),
  CONSTRAINT fk_attendance_terminals_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_attendance_terminals_updated_by FOREIGN KEY (updated_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE attendance_sync_state (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id         BIGINT UNSIGNED NOT NULL,
  source_name       VARCHAR(20) NOT NULL DEFAULT 'ZK',
  last_source_id    BIGINT UNSIGNED NULL,                                 -- the watermark; NULL = nothing imported yet
  start_date        DATE NOT NULL,                                        -- the first punch day to import (fixed after the first import)
  enabled           TINYINT(1) NOT NULL DEFAULT 0,
  interval_minutes  SMALLINT UNSIGNED NOT NULL DEFAULT 2,
  run_requested_at  DATETIME(3) NULL,                                     -- "Run now" from the page
  heartbeat_at      DATETIME(3) NULL,                                     -- written by the worker every few seconds
  last_punch_at     DATETIME(3) NULL,                                     -- UTC time of the newest punch copied
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by        BIGINT UNSIGNED NULL,
  CONSTRAINT uk_attendance_sync_state_campus UNIQUE (campus_id),
  CONSTRAINT fk_attendance_sync_state_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_attendance_sync_state_updated_by FOREIGN KEY (updated_by) REFERENCES users (id),
  CONSTRAINT chk_attendance_sync_state_interval CHECK (interval_minutes BETWEEN 1 AND 60)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE attendance_sync_runs (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  started_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  finished_at    DATETIME(3) NULL,
  status         ENUM('RUNNING','OK','FAILED') NOT NULL DEFAULT 'RUNNING',
  run_trigger    ENUM('SCHEDULE','MANUAL') NOT NULL DEFAULT 'SCHEDULE',
  from_source_id BIGINT UNSIGNED NULL,
  to_source_id   BIGINT UNSIGNED NULL,
  rows_read      INT UNSIGNED NOT NULL DEFAULT 0,
  rows_inserted  INT UNSIGNED NOT NULL DEFAULT 0,
  rows_matched   INT UNSIGNED NOT NULL DEFAULT 0,
  rows_unmatched INT UNSIGNED NOT NULL DEFAULT 0,
  rows_bad_time  INT UNSIGNED NOT NULL DEFAULT 0,
  error_message  VARCHAR(300) NULL,
  CONSTRAINT fk_attendance_sync_runs_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  INDEX idx_attendance_sync_runs_started (campus_id, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One state row per campus. Off until HR switches it on (Settings -> HRM -> Punch sync); the first import starts on 1 October 2026.
INSERT IGNORE INTO attendance_sync_state (campus_id, start_date) SELECT id, '2026-10-01' FROM campuses;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.PUNCHSYNC.ACCESS', 'HR', 'Open the Punch sync menu'),
  ('HR.PUNCHSYNC.VIEW',   'HR', 'See the punch sync status, devices and runs'),
  ('HR.PUNCHSYNC.EDIT',   'HR', 'Change the punch sync settings and which devices count for attendance');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r
JOIN permissions p ON p.code IN ('HR.PUNCHSYNC.ACCESS', 'HR.PUNCHSYNC.VIEW', 'HR.PUNCHSYNC.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r
JOIN permissions p ON p.code IN ('HR.PUNCHSYNC.ACCESS', 'HR.PUNCHSYNC.VIEW')
WHERE r.code = 'HR_MANAGER';
