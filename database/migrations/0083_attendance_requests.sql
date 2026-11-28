-- 0083_attendance_requests.sql
-- Missed-punch regularisation and one-hour permission requests, release AR1 (plan: doc/plan/plan-hrm-attendance-requests-ar1.md; design: doc/plan/design-hrm-attendance-requests.md).
-- What/why: HR Policy - TMC Draft 2 gives a missed punch a formal route (a request within two days, approved by a chain that grows with the number of requests a year)
--           and lets an employee ask to leave one hour early (6 a year, 1 a month). Each request is a record that starts an approval request in the same transaction; an
--           approved one changes how the attendance sheets READ the day (code MPP / OHP). Nothing is stored about the day itself.
--             attendance_regularizations  one row per missed-punch request: the shift date, what was missed (IN / OUT / BOTH), the time the employee came / left, the reason,
--                                         the approval kind chosen (the chain), and which request of the employee year / of the month it was when sent.
--             one_hour_permissions        one row per one-hour request: the date, the shift end and the permitted hour (the last 60 minutes of the shift), the reason.
--                                         The per-year and per-month limits are settings, so the service checks them (under the employment lock), not a key.
--             app_settings                hr.regularize_month_max: how many regularisations a month need no extra (management) approval (1 = a second one in a month does).
--           A request is "live" while PENDING or APPROVED; the database refuses two live requests for one employment and day (a rejected / returned / withdrawn / cancelled
--           one frees the day). Request numbers come from document_sequences (types REGULARIZATION and ONE_HOUR, restart each year): MP-<year>-<6 digits> and OH-<year>-<6 digits>.
--           No new right and no new role: employees use the My attendance menu right; approvers need no right.
--             approval_stage_approvers    a new approver source, DEPT_INCHARGE_OR_HEAD ("the incharge of the employee's department, or the HoD when there is none"), for the
--                                         one-hour permission (owner: "incharge, if not HOD"). The source column and its check constraint gain the value; nothing else changes.
-- Tables: attendance_regularizations, one_hour_permissions (create); app_settings (insert one row); approval_stage_approvers (alter: one more source)
-- Not applied until the owner has seen it (npm run db:migrate).

CREATE TABLE attendance_regularizations (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id            BIGINT UNSIGNED NOT NULL,
  request_no           BIGINT UNSIGNED NOT NULL,                 -- from document_sequences (type REGULARIZATION, restarts each year); shown MP-<request_year>-<6 digits>
  request_year         SMALLINT UNSIGNED NOT NULL,               -- the campus year the number was issued in (the number alone repeats every year)
  employment_id        BIGINT UNSIGNED NOT NULL,
  employee_id          BIGINT UNSIGNED NOT NULL,                 -- the employee term at submission (the approval engine's subject_employee_id)
  organization_id      BIGINT UNSIGNED NOT NULL,                 -- snapshot on the shift date
  department_id        BIGINT UNSIGNED NULL,                     -- snapshot on the shift date: scope and the head who approves
  shift_date           DATE NOT NULL,                            -- the day to be regularised
  missing              ENUM('IN','OUT','BOTH') NOT NULL,         -- which punch was missed
  claimed_in           TIME NULL,                                -- the time the employee says they came (India time); required when IN or BOTH
  claimed_out          TIME NULL,                                -- the time the employee says they left; required when OUT or BOTH
  reason               VARCHAR(500) NOT NULL,
  status               ENUM('PENDING','APPROVED','REJECTED','RETURNED','WITHDRAWN','CANCELLED') NOT NULL DEFAULT 'PENDING',
  approval_kind        VARCHAR(40) NOT NULL,                     -- MISSED_PUNCH, MISSED_PUNCH_L2, MISSED_PUNCH_L3 or MISSED_PUNCH_MONTH: the chain chosen when it was sent
  nth_in_year          SMALLINT UNSIGNED NOT NULL,               -- 1 for the first request of the employee year, 2 for the second ... (counting live ones, this one included)
  nth_in_month         SMALLINT UNSIGNED NOT NULL,               -- the same inside the calendar month of the shift date
  approval_request_id  BIGINT UNSIGNED NULL,                     -- no FK: set after the request is started in the same transaction
  applied_by           BIGINT UNSIGNED NOT NULL,
  submitted_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  decided_at           DATETIME(3) NULL,
  cancelled_at         DATETIME(3) NULL,
  cancelled_by         BIGINT UNSIGNED NULL,
  cancel_reason        VARCHAR(200) NULL,
  created_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  live_employment_id   BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status IN ('PENDING', 'APPROVED'), employment_id, NULL)) STORED,
  CONSTRAINT uk_attendance_regularizations_number UNIQUE (campus_id, request_year, request_no),
  CONSTRAINT uk_attendance_regularizations_live UNIQUE (live_employment_id, shift_date),
  CONSTRAINT fk_attendance_regularizations_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_attendance_regularizations_employments FOREIGN KEY (employment_id) REFERENCES employments (id),
  CONSTRAINT fk_attendance_regularizations_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT fk_attendance_regularizations_applied_by FOREIGN KEY (applied_by) REFERENCES users (id),
  CONSTRAINT fk_attendance_regularizations_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id),
  CONSTRAINT chk_attendance_regularizations_times CHECK (
    (missing = 'IN' AND claimed_in IS NOT NULL) OR (missing = 'OUT' AND claimed_out IS NOT NULL) OR (missing = 'BOTH' AND claimed_in IS NOT NULL AND claimed_out IS NOT NULL)
  ),
  INDEX idx_attendance_regularizations_employment (employment_id, shift_date),
  INDEX idx_attendance_regularizations_status (campus_id, status, shift_date),
  INDEX idx_attendance_regularizations_scope (campus_id, organization_id, department_id, shift_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE one_hour_permissions (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id            BIGINT UNSIGNED NOT NULL,
  permission_no        BIGINT UNSIGNED NOT NULL,                 -- from document_sequences (type ONE_HOUR, restarts each year); shown OH-<permission_year>-<6 digits>
  permission_year      SMALLINT UNSIGNED NOT NULL,
  employment_id        BIGINT UNSIGNED NOT NULL,
  employee_id          BIGINT UNSIGNED NOT NULL,
  organization_id      BIGINT UNSIGNED NOT NULL,
  department_id        BIGINT UNSIGNED NULL,
  permission_date      DATE NOT NULL,                            -- the working day the employee wants to leave one hour early
  shift_end            TIME NOT NULL,                            -- the planned end of that day's shift when it was asked (India time; after midnight for a night shift)
  permitted_from       TIME NOT NULL,                            -- shift_end minus 60 minutes
  permitted_to         TIME NOT NULL,                            -- = shift_end
  reason               VARCHAR(500) NOT NULL,
  status               ENUM('PENDING','APPROVED','REJECTED','RETURNED','WITHDRAWN','CANCELLED') NOT NULL DEFAULT 'PENDING',
  nth_in_year          SMALLINT UNSIGNED NOT NULL,               -- the order in the employee year (live ones counted, this one included)
  nth_in_month         SMALLINT UNSIGNED NOT NULL,               -- the order in the calendar month of the date
  approval_request_id  BIGINT UNSIGNED NULL,
  applied_by           BIGINT UNSIGNED NOT NULL,
  submitted_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  decided_at           DATETIME(3) NULL,
  cancelled_at         DATETIME(3) NULL,
  cancelled_by         BIGINT UNSIGNED NULL,
  cancel_reason        VARCHAR(200) NULL,
  created_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  live_employment_id   BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status IN ('PENDING', 'APPROVED'), employment_id, NULL)) STORED,
  CONSTRAINT uk_one_hour_permissions_number UNIQUE (campus_id, permission_year, permission_no),
  CONSTRAINT uk_one_hour_permissions_live UNIQUE (live_employment_id, permission_date),
  CONSTRAINT fk_one_hour_permissions_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_one_hour_permissions_employments FOREIGN KEY (employment_id) REFERENCES employments (id),
  CONSTRAINT fk_one_hour_permissions_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT fk_one_hour_permissions_applied_by FOREIGN KEY (applied_by) REFERENCES users (id),
  CONSTRAINT fk_one_hour_permissions_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id),
  INDEX idx_one_hour_permissions_employment (employment_id, permission_date),
  INDEX idx_one_hour_permissions_status (campus_id, status, permission_date),
  INDEX idx_one_hour_permissions_scope (campus_id, organization_id, department_id, permission_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('hr.regularize_month_max', '1');

ALTER TABLE approval_stage_approvers
  MODIFY COLUMN source ENUM('DEPT_HEAD','DEPT_INCHARGE','DEPT_INCHARGE_OR_HEAD','NAMED_DEPT','ROLE','PERSON') NOT NULL,
  DROP CHECK chk_approval_stage_approvers_target,
  ADD CONSTRAINT chk_approval_stage_approvers_target CHECK (
    (source IN ('DEPT_HEAD','DEPT_INCHARGE','DEPT_INCHARGE_OR_HEAD') AND department_id IS NULL AND role_id IS NULL AND user_id IS NULL)
    OR (source = 'NAMED_DEPT' AND department_id IS NOT NULL AND role_id IS NULL AND user_id IS NULL)
    OR (source = 'ROLE' AND role_id IS NOT NULL AND department_id IS NULL AND user_id IS NULL)
    OR (source = 'PERSON' AND user_id IS NOT NULL AND department_id IS NULL AND role_id IS NULL));
