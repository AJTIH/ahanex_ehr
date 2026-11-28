-- 0066_profile_verification_levels.sql
-- Two-level verification of an employee's profile (owner request 2026-11-24; design agreed in conversation).
-- What/why:   Level 1 = the mandatory fields are complete (verified by HR staff); Level 2 = the fuller profile is complete (verified by the HR Manager).
--             profile_completion_fields.level_no says which level a field belongs to (0 = not required, 1, 2). Level 2 includes the Level 1 fields.
--             `counts` stays and means "level_no > 0", so the dashboard and "Profiles to complete" keep working (they now see every required field).
--             The due dates are days after the employee's joining date, one setting per level. A verification is one append-only row per employee and level.
-- Tables:     profile_completion_fields (ADD level_no), employee_profile_verifications (create), app_settings, permissions, roles, role_permissions (insert rows)

ALTER TABLE profile_completion_fields
  ADD COLUMN level_no TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER counts,
  ADD CONSTRAINT chk_profile_completion_fields_level CHECK (level_no IN (0, 1, 2));

-- Everything that counted so far is a Level 1 (mandatory) field; HR moves fields to Level 2 on the master screen.
UPDATE profile_completion_fields SET level_no = 1 WHERE counts = 1;

INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('hr.verify_level1_due_days', '7'),
  ('hr.verify_level2_due_days', '30');

CREATE TABLE employee_profile_verifications (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id     BIGINT UNSIGNED NOT NULL,
  employee_id   BIGINT UNSIGNED NOT NULL,
  level_no      TINYINT UNSIGNED NOT NULL,
  percent_at    TINYINT UNSIGNED NOT NULL,                       -- the completion at that moment (always 100: a verification needs a complete profile)
  verified_by   BIGINT UNSIGNED NOT NULL,
  verified_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_employee_profile_verifications UNIQUE (employee_id, level_no),
  CONSTRAINT fk_employee_profile_verifications_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_employee_profile_verifications_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT fk_employee_profile_verifications_users FOREIGN KEY (verified_by) REFERENCES users (id),
  CONSTRAINT chk_employee_profile_verifications_level CHECK (level_no IN (1, 2)),
  INDEX idx_employee_profile_verifications_campus (campus_id, level_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.VERIFY.ACCESS',      'HR', 'Open the Profile verification menu'),
  ('HR.VERIFY.VIEW',        'HR', 'See the profile verification lists (inside your data scope)'),
  ('HR.VERIFY_L1.EDIT',     'HR', 'Verify an employee profile at Level 1 (mandatory fields complete)'),
  ('HR.VERIFY_L2.EDIT',     'HR', 'Verify an employee profile at Level 2 (full profile complete)');

INSERT IGNORE INTO roles (code, name, description, is_system)
VALUES ('HR_STAFF', 'HR Staff', 'Enters employee records and verifies profiles at Level 1', 0);

-- Administrators get all four; the HR manager gets the menu, the lists and Level 2; HR staff get the menu, the lists and Level 1.
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN ('HR.VERIFY.ACCESS', 'HR.VERIFY.VIEW', 'HR.VERIFY_L1.EDIT', 'HR.VERIFY_L2.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN ('HR.VERIFY.ACCESS', 'HR.VERIFY.VIEW', 'HR.VERIFY_L2.EDIT')
WHERE r.code = 'HR_MANAGER';
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN ('HR.VERIFY.ACCESS', 'HR.VERIFY.VIEW', 'HR.VERIFY_L1.EDIT')
WHERE r.code = 'HR_STAFF';
-- HR staff also need to see and fix the profiles they verify.
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN (
  'DASHBOARD.VIEW', 'HR.PROFILE.ACCESS', 'HR.PROFILE.VIEW', 'HR.PROFILE.EDIT', 'HR.EMPLOYEE.ACCESS', 'HR.EMPLOYEE.VIEW', 'HR.EMPLOYEE.ADD', 'HR.EMPLOYEE.EDIT'
)
WHERE r.code = 'HR_STAFF';
