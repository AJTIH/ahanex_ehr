-- 0076_create_attendance_rules.sql
-- HRM attendance, slice 2: the late-coming / early-going policy as data (design: doc/plan/design-hrm-attendance-punches.md, approved 2026-11-25;
-- plan: doc/plan/plan-hrm-attendance-rules-s2.md).
-- What/why: HR Policy - TMC Draft 2 ("Late arrivals & early goings", "Attendance punching") gives grace per day and per month, a half-day deduction for a late
--           beyond grace and for an early going, and treats a missed punch as an unauthorised absence unless regularised. Those numbers were two settings
--           on the HR policy page; they become one master with worked examples, read by the attendance screens through one rule engine.
--             attendance_rules   one row = one rule set. organization_id NULL = the default for every organization; a rule for an organization wins.
--                                Exactly one ACTIVE rule per scope: active_scope_key (organization id, or 0 for the default; NULL while inactive) is UNIQUE per
--                                campus. updated_at is the stale-save token. Every number has a CHECK that matches the form's bounds.
--             seed               one "Default" per campus. Its two grace numbers are copied from the old settings hr.grace_day_max_minutes (30) and
--                                hr.grace_month_minutes (90) when they hold a valid whole number, so a value HR already changed is kept. The settings themselves
--                                stay in app_settings, untouched, and nothing reads them any more (the policy page points to this master).
--             rights             HR.ATTENDRULE.ACCESS / VIEW / ADD / EDIT, given to SUPER_ADMIN, ADMIN and HR_MANAGER.
-- Tables: attendance_rules (create); app_settings (read), permissions, role_permissions (insert rows)

CREATE TABLE attendance_rules (
  id                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id                BIGINT UNSIGNED NOT NULL,
  code                     VARCHAR(20) NOT NULL,
  name                     VARCHAR(100) NOT NULL,
  organization_id          BIGINT UNSIGNED NULL,                          -- NULL = the default rule for every organization
  late_grace_day_minutes   SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  late_grace_month_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 90,
  late_penalty             ENUM('NONE','HALF_DAY') NOT NULL DEFAULT 'HALF_DAY',
  early_tolerance_minutes  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  early_penalty            ENUM('NONE','HALF_DAY') NOT NULL DEFAULT 'HALF_DAY',
  missed_punch_treatment   ENUM('UNAUTHORIZED_ABSENCE','FLAG_ONLY') NOT NULL DEFAULT 'UNAUTHORIZED_ABSENCE',
  regularize_within_days   TINYINT UNSIGNED NOT NULL DEFAULT 2,
  double_tap_minutes       SMALLINT UNSIGNED NOT NULL DEFAULT 5,
  window_before_minutes    SMALLINT UNSIGNED NOT NULL DEFAULT 120,
  window_after_minutes     SMALLINT UNSIGNED NOT NULL DEFAULT 240,
  is_active                TINYINT(1) NOT NULL DEFAULT 1,
  active_scope_key         BIGINT UNSIGNED GENERATED ALWAYS AS (IF(is_active = 1, IFNULL(organization_id, 0), NULL)) VIRTUAL,
  created_at               DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at               DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by               BIGINT UNSIGNED NULL,
  updated_by               BIGINT UNSIGNED NULL,
  CONSTRAINT uk_attendance_rules_code UNIQUE (campus_id, code),
  CONSTRAINT uk_attendance_rules_active_scope UNIQUE (campus_id, active_scope_key),
  CONSTRAINT fk_attendance_rules_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_attendance_rules_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id),
  CONSTRAINT chk_attendance_rules_grace_day CHECK (late_grace_day_minutes <= 240),
  CONSTRAINT chk_attendance_rules_grace_month CHECK (late_grace_month_minutes <= 2400),
  CONSTRAINT chk_attendance_rules_grace_order CHECK (late_grace_day_minutes <= late_grace_month_minutes),
  CONSTRAINT chk_attendance_rules_early CHECK (early_tolerance_minutes <= 240),
  CONSTRAINT chk_attendance_rules_double_tap CHECK (double_tap_minutes <= 30),
  CONSTRAINT chk_attendance_rules_window_before CHECK (window_before_minutes <= 720),
  CONSTRAINT chk_attendance_rules_window_after CHECK (window_after_minutes <= 720),
  CONSTRAINT chk_attendance_rules_regularize CHECK (regularize_within_days <= 31)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One Default per campus. The two grace numbers keep what the HR policy page held (a value that is not a whole number in range falls back to the policy's 30 / 90).
INSERT IGNORE INTO attendance_rules (campus_id, code, name, late_grace_day_minutes, late_grace_month_minutes)
SELECT c.id, 'DEFAULT', 'Default (all organizations)',
       IF(d.setting_value REGEXP '^[0-9]{1,3}$' AND CAST(d.setting_value AS UNSIGNED) <= 240 AND CAST(d.setting_value AS UNSIGNED) <= IF(m.setting_value REGEXP '^[0-9]{1,4}$', CAST(m.setting_value AS UNSIGNED), 90), CAST(d.setting_value AS UNSIGNED), 30),
       IF(m.setting_value REGEXP '^[0-9]{1,4}$' AND CAST(m.setting_value AS UNSIGNED) <= 2400 AND CAST(m.setting_value AS UNSIGNED) >= IF(d.setting_value REGEXP '^[0-9]{1,3}$', CAST(d.setting_value AS UNSIGNED), 30), CAST(m.setting_value AS UNSIGNED), 90)
  FROM campuses c
  LEFT JOIN app_settings d ON d.setting_key = 'hr.grace_day_max_minutes'
  LEFT JOIN app_settings m ON m.setting_key = 'hr.grace_month_minutes';

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.ATTENDRULE.ACCESS', 'HR', 'Open the Attendance rules menu'),
  ('HR.ATTENDRULE.VIEW',   'HR', 'View the late and early attendance rules'),
  ('HR.ATTENDRULE.ADD',    'HR', 'Create attendance rules'),
  ('HR.ATTENDRULE.EDIT',   'HR', 'Change and switch off attendance rules');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r
JOIN permissions p ON p.code IN ('HR.ATTENDRULE.ACCESS', 'HR.ATTENDRULE.VIEW', 'HR.ATTENDRULE.ADD', 'HR.ATTENDRULE.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER');
