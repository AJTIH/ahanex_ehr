-- 0052_create_leave_attendance_masters.sql
-- HRM leave and attendance masters (doc/plan/design-hrm-leave-attendance-masters.md, approved by the owner 2026-11-22; plan: doc/plan/plan-hrm-leave-attendance-masters.md).
-- What/why: the reference data that leave balances, shift rosters, attendance and payroll will be built on. Source: HR Policy - TMC Draft 2
--           pp. 30-39 (a DRAFT: every seeded value is an editable default, not a hard-coded rule) plus the owner's answers for maternity and conference leave.
--             leave_types          one row per kind of leave. is_paid / half_day_allowed / counts_for_weekly_off say how it is treated;
--                                  gender_restriction and doctors_only are stored now and enforced later, when leave applications exist.
--             leave_entitlements   the quota rule per leave type AND employment category (by id, never by name): days, how they are credited,
--                                  service needed, cap, lapse at year end, ESI exclusion. Edited in place, so a policy change is an edit, not a release.
--                                  PER_OCCASION: days_per_year is the maximum for one occasion (maternity), with no yearly accrual.
--             shifts               work / weekly-off / other-off shifts with times, break, punch windows. A WORK shift needs start and end time.
--             department_shifts    the approved shift matrix (department x shift): HODs may map only approved shifts.
--             holidays             the yearly holiday calendar per campus.
--             app_settings         the 14 attendance and leave rule values of the policy, with Draft 2 defaults (INSERT IGNORE: an edited value survives).
--             rights               HR.LEAVETYPE.*, HR.SHIFT.*, HR.HOLIDAY.* (ACCESS/VIEW/ADD/EDIT), given to SUPER_ADMIN and ADMIN only.
--           Existing campuses get the 14 leave types and their entitlements here. Masters carry legacy_id for the later medi_hrm import.
-- Tables: leave_types, leave_entitlements, shifts, department_shifts, holidays (create); app_settings, permissions, role_permissions (insert rows)

CREATE TABLE leave_types (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id             BIGINT UNSIGNED NOT NULL,
  code                  VARCHAR(10) NOT NULL,                  -- upper-case, unique per campus
  name                  VARCHAR(100) NOT NULL,
  is_paid               TINYINT(1) NOT NULL DEFAULT 1,
  half_day_allowed      TINYINT(1) NOT NULL DEFAULT 0,
  counts_for_weekly_off TINYINT(1) NOT NULL DEFAULT 0,         -- a paid or ESI day that counts toward the "five days of work"
  gender_restriction    ENUM('ANY','FEMALE','MALE') NOT NULL DEFAULT 'ANY',
  doctors_only          TINYINT(1) NOT NULL DEFAULT 0,
  is_active             TINYINT(1) NOT NULL DEFAULT 1,
  legacy_id             BIGINT UNSIGNED NULL,
  created_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by            BIGINT UNSIGNED NULL,
  updated_by            BIGINT UNSIGNED NULL,
  CONSTRAINT uk_leave_types_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_leave_types_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_leave_types_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_leave_types_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE leave_entitlements (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  leave_type_id        BIGINT UNSIGNED NOT NULL,
  employment_category_id BIGINT UNSIGNED NOT NULL,
  days_per_year        DECIMAL(5,1) NOT NULL,                  -- PER_OCCASION: the maximum for one occasion
  credit_mode          ENUM('MONTHLY','ON_COMPLETION','YEARLY','PER_OCCASION','NONE') NOT NULL DEFAULT 'NONE',
  min_service_months   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  max_balance          DECIMAL(5,1) NULL,                      -- NULL = no cap
  lapses_at_year_end   TINYINT(1) NOT NULL DEFAULT 0,
  excludes_esi         TINYINT(1) NOT NULL DEFAULT 0,
  note                 VARCHAR(200) NULL,
  created_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by           BIGINT UNSIGNED NULL,
  updated_by           BIGINT UNSIGNED NULL,
  CONSTRAINT uk_leave_entitlements_type_category UNIQUE (leave_type_id, employment_category_id),
  CONSTRAINT fk_leave_entitlements_leave_types FOREIGN KEY (leave_type_id) REFERENCES leave_types (id),
  CONSTRAINT fk_leave_entitlements_employment_categories FOREIGN KEY (employment_category_id) REFERENCES employment_categories (id),
  CONSTRAINT chk_leave_entitlements_days CHECK (days_per_year >= 0),
  CONSTRAINT chk_leave_entitlements_max_balance CHECK (max_balance IS NULL OR max_balance >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE shifts (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  code             VARCHAR(20) NOT NULL,
  name             VARCHAR(100) NOT NULL,
  kind             ENUM('WORK','WEEKLY_OFF','OTHER_OFF') NOT NULL DEFAULT 'WORK',
  start_time       TIME NULL,
  end_time         TIME NULL,
  crosses_midnight TINYINT(1) NOT NULL DEFAULT 0,
  break_start      TIME NULL,
  break_end        TIME NULL,
  in_window_start  TIME NULL,                                  -- punch windows
  in_window_end    TIME NULL,
  out_window_start TIME NULL,
  out_window_end   TIME NULL,
  is_night_shift   TINYINT(1) NOT NULL DEFAULT 0,
  is_active        TINYINT(1) NOT NULL DEFAULT 1,
  legacy_id        BIGINT UNSIGNED NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NULL,
  updated_by       BIGINT UNSIGNED NULL,
  CONSTRAINT uk_shifts_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_shifts_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_shifts_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT chk_shifts_work_times CHECK (kind <> 'WORK' OR (start_time IS NOT NULL AND end_time IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE department_shifts (
  department_id BIGINT UNSIGNED NOT NULL,
  shift_id      BIGINT UNSIGNED NOT NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by    BIGINT UNSIGNED NULL,
  PRIMARY KEY (department_id, shift_id),
  CONSTRAINT fk_department_shifts_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_department_shifts_shifts FOREIGN KEY (shift_id) REFERENCES shifts (id),
  KEY idx_department_shifts_shift (shift_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE holidays (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id    BIGINT UNSIGNED NOT NULL,
  holiday_date DATE NOT NULL,
  name         VARCHAR(150) NOT NULL,
  holiday_type ENUM('NATIONAL','FESTIVAL','SPECIAL') NOT NULL DEFAULT 'FESTIVAL',
  is_active    TINYINT(1) NOT NULL DEFAULT 1,
  legacy_id    BIGINT UNSIGNED NULL,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by   BIGINT UNSIGNED NULL,
  updated_by   BIGINT UNSIGNED NULL,
  CONSTRAINT uk_holidays_campus_date_name UNIQUE (campus_id, holiday_date, name),
  CONSTRAINT uk_holidays_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_holidays_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The 14 leave types per campus. Flags are editable defaults.
INSERT IGNORE INTO leave_types (campus_id, code, name, is_paid, half_day_allowed, counts_for_weekly_off, gender_restriction, doctors_only)
SELECT c.id, v.code, v.name, v.is_paid, v.half_day_allowed, v.counts_for_weekly_off, v.gender_restriction, v.doctors_only
FROM campuses c
JOIN (
  SELECT 'CL' AS code, 'Casual' AS name, 1 AS is_paid, 1 AS half_day_allowed, 1 AS counts_for_weekly_off, 'ANY' AS gender_restriction, 0 AS doctors_only
  UNION ALL SELECT 'AL', 'Annual', 1, 1, 1, 'ANY', 0
  UNION ALL SELECT 'SL', 'Sick', 1, 1, 1, 'ANY', 0
  UNION ALL SELECT 'LWP', 'Leave without pay', 0, 1, 0, 'ANY', 0
  UNION ALL SELECT 'ML', 'Maternity', 1, 0, 1, 'FEMALE', 0
  UNION ALL SELECT 'CNFL', 'Conference', 1, 0, 1, 'ANY', 1
  UNION ALL SELECT 'WO', 'Weekly off', 1, 0, 0, 'ANY', 0
  UNION ALL SELECT 'NFH', 'National and festival holiday', 1, 0, 1, 'ANY', 0
  UNION ALL SELECT 'NO', 'Night off', 1, 0, 0, 'ANY', 0
  UNION ALL SELECT 'OHP', 'One-hour permission', 1, 0, 0, 'ANY', 0
  UNION ALL SELECT 'SLP', 'Special leave with pay', 1, 1, 1, 'ANY', 0
  UNION ALL SELECT 'SLW', 'Special leave without pay', 0, 1, 0, 'ANY', 0
  UNION ALL SELECT 'ESI', 'ESI leave', 1, 0, 1, 'ANY', 0
  UNION ALL SELECT 'CO', 'Compensatory off', 1, 1, 1, 'ANY', 0
) v;

-- Entitlements only where the policy (or the owner) gives a number, joined to the category by STAGE.
INSERT IGNORE INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi, note)
SELECT lt.id, ec.id, v.days_per_year, v.credit_mode, v.min_service_months, v.max_balance, v.lapses_at_year_end, v.excludes_esi, v.note
FROM leave_types lt
JOIN (
  SELECT 'CL' AS code, 'NATS' AS stage, 12.0 AS days_per_year, 'MONTHLY' AS credit_mode, 0 AS min_service_months, NULL AS max_balance, 1 AS lapses_at_year_end, 0 AS excludes_esi, NULL AS note
  UNION ALL SELECT 'CL', 'TRAINEE', 12.0, 'MONTHLY', 0, NULL, 1, 0, NULL
  UNION ALL SELECT 'CL', 'CONTRACT', 12.0, 'MONTHLY', 0, NULL, 1, 0, NULL
  UNION ALL SELECT 'CL', 'PERMANENT', 12.0, 'MONTHLY', 0, NULL, 1, 0, NULL
  UNION ALL SELECT 'CL', 'POST_RETIREMENT', 12.0, 'MONTHLY', 0, NULL, 1, 0, NULL
  UNION ALL SELECT 'LWP', 'NATS', 12.0, 'MONTHLY', 0, NULL, 0, 0, NULL
  UNION ALL SELECT 'LWP', 'TRAINEE', 12.0, 'MONTHLY', 0, NULL, 0, 0, NULL
  UNION ALL SELECT 'LWP', 'CONTRACT', 12.0, 'MONTHLY', 0, NULL, 0, 0, NULL
  UNION ALL SELECT 'LWP', 'PERMANENT', 12.0, 'MONTHLY', 0, NULL, 0, 0, NULL
  UNION ALL SELECT 'LWP', 'POST_RETIREMENT', 12.0, 'MONTHLY', 0, NULL, 0, 0, NULL
  UNION ALL SELECT 'AL', 'PERMANENT', 12.0, 'ON_COMPLETION', 12, 24.0, 0, 0, NULL
  UNION ALL SELECT 'AL', 'CONTRACT', 12.0, 'ON_COMPLETION', 12, 24.0, 0, 0, NULL
  UNION ALL SELECT 'AL', 'POST_RETIREMENT', 0.0, 'NONE', 0, NULL, 0, 0, 'Balance at retirement carries forward'
  UNION ALL SELECT 'SL', 'PERMANENT', 12.0, 'MONTHLY', 0, NULL, 1, 1, NULL
  UNION ALL SELECT 'ML', 'PERMANENT', 180.0, 'PER_OCCASION', 0, NULL, 0, 0, NULL
  UNION ALL SELECT 'ML', 'CONTRACT', 180.0, 'PER_OCCASION', 0, NULL, 0, 0, NULL
  UNION ALL SELECT 'CNFL', 'PERMANENT', 7.0, 'YEARLY', 0, NULL, 1, 0, NULL
  UNION ALL SELECT 'CNFL', 'CONTRACT', 7.0, 'YEARLY', 0, NULL, 1, 0, NULL
) v ON v.code = lt.code
JOIN employment_categories ec ON ec.campus_id = lt.campus_id AND ec.stage = v.stage;

INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('hr.grace_month_minutes', '90'),
  ('hr.grace_day_max_minutes', '30'),
  ('hr.one_hour_per_year', '6'),
  ('hr.one_hour_per_month', '1'),
  ('hr.regularize_level1_max', '3'),
  ('hr.regularize_level2_max', '6'),
  ('hr.attendance_lock_day', '1'),
  ('hr.attendance_lock_time', '18:00'),
  ('hr.leave_max_consecutive_days', '5'),
  ('hr.leave_director_above_days', '4'),
  ('hr.leave_window_days', '30'),
  ('hr.leave_window_max_days', '4'),
  ('hr.comp_off_within_days', '60'),
  ('hr.hod_approval_days', '3');

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.LEAVETYPE.ACCESS', 'HR', 'Open the Leave types menu'),
  ('HR.LEAVETYPE.VIEW',   'HR', 'View leave types and their entitlements'),
  ('HR.LEAVETYPE.ADD',    'HR', 'Create leave types'),
  ('HR.LEAVETYPE.EDIT',   'HR', 'Edit and deactivate leave types and change their entitlements'),
  ('HR.SHIFT.ACCESS',     'HR', 'Open the Shifts menu'),
  ('HR.SHIFT.VIEW',       'HR', 'View shifts and the departments allowed to use them'),
  ('HR.SHIFT.ADD',        'HR', 'Create shifts'),
  ('HR.SHIFT.EDIT',       'HR', 'Edit and deactivate shifts and change the departments allowed to use them'),
  ('HR.HOLIDAY.ACCESS',   'HR', 'Open the Holidays menu'),
  ('HR.HOLIDAY.VIEW',     'HR', 'View holidays'),
  ('HR.HOLIDAY.ADD',      'HR', 'Create holidays'),
  ('HR.HOLIDAY.EDIT',     'HR', 'Edit and deactivate holidays');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'HR.LEAVETYPE.ACCESS', 'HR.LEAVETYPE.VIEW', 'HR.LEAVETYPE.ADD', 'HR.LEAVETYPE.EDIT',
  'HR.SHIFT.ACCESS', 'HR.SHIFT.VIEW', 'HR.SHIFT.ADD', 'HR.SHIFT.EDIT',
  'HR.HOLIDAY.ACCESS', 'HR.HOLIDAY.VIEW', 'HR.HOLIDAY.ADD', 'HR.HOLIDAY.EDIT'
)
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
