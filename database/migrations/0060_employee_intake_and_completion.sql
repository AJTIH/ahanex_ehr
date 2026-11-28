-- 0060_employee_intake_and_completion.sql
-- Add-employee intake, profile completion and profile approval (doc/plan/design-employee-intake-and-profile-completion.md;
-- plan: doc/plan/plan-employee-intake-and-completion.md, Task 1). Needs 0042 (grades, doctor_types), 0048 (person_profiles) applied first.
-- What/why: the add-employee form now captures a second phone (the landline is the existing `phone`), grade and the doctor flag, so those live on the person's profile.
--             profile_completion_fields   the master checklist of profile fields; `counts` says whether a field counts toward the
--                                         "profile complete" percentage (HR changes the ticks on Settings -> HRM; a new field arrives
--                                         as a new row). doctor_only fields count only for employees flagged as doctors.
--             app_settings                the joining-date window: how far back (default 30 days, ceiling 183 = 6 months, enforced by the
--                                         policy validation) and how far ahead (default 30 days) a joining date may be.
--             roles / permissions         HR_MANAGER (the default approver of the employee-profile approval) and HR.COMPLETION.ACCESS / VIEW / EDIT.
--           The approval workflow itself (HR_EMPLOYEE_PROFILE) is loaded by database/seeds/approval-workflows.js (npm run db:seed).
-- Tables: person_profiles (ADD COLUMN x4); profile_completion_fields (create + seed);
--         app_settings, roles, permissions, role_permissions (insert rows)

ALTER TABLE person_profiles
  ADD COLUMN secondary_phone VARCHAR(20) NULL AFTER phone,
  ADD COLUMN is_doctor       TINYINT(1) NOT NULL DEFAULT 0 AFTER secondary_phone,
  ADD COLUMN doctor_type_id  BIGINT UNSIGNED NULL AFTER is_doctor,
  ADD COLUMN grade_id        BIGINT UNSIGNED NULL AFTER doctor_type_id,
  ADD CONSTRAINT fk_person_profiles_doctor_types FOREIGN KEY (doctor_type_id) REFERENCES doctor_types (id),
  ADD CONSTRAINT fk_person_profiles_grades FOREIGN KEY (grade_id) REFERENCES grades (id);

CREATE TABLE profile_completion_fields (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  field_code  VARCHAR(40)  NOT NULL,
  label       VARCHAR(80)  NOT NULL,
  section     VARCHAR(30)  NOT NULL,
  doctor_only TINYINT(1)   NOT NULL DEFAULT 0,
  counts      TINYINT(1)   NOT NULL DEFAULT 0,
  sort_order  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_profile_completion_fields_campus_code UNIQUE (campus_id, field_code),
  CONSTRAINT fk_profile_completion_fields_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO profile_completion_fields (campus_id, field_code, label, section, doctor_only, counts, sort_order)
SELECT c.id, v.field_code, v.label, v.section, v.doctor_only, v.counts, v.sort_order
FROM campuses c
JOIN (
  SELECT 'DOB' AS field_code,                'Date of birth' AS label,            'PERSONAL' AS section, 0 AS doctor_only, 1 AS counts, 10 AS sort_order
  UNION ALL SELECT 'GENDER',                 'Gender',                            'PERSONAL', 0, 1, 20
  UNION ALL SELECT 'MARITAL_STATUS',         'Marital status',                    'PERSONAL', 0, 0, 30
  UNION ALL SELECT 'BLOOD_GROUP',            'Blood group',                       'PERSONAL', 0, 1, 40
  UNION ALL SELECT 'RELIGION',               'Religion',                          'PERSONAL', 0, 1, 50
  UNION ALL SELECT 'NATIONALITY',            'Nationality',                       'PERSONAL', 0, 0, 60
  UNION ALL SELECT 'GRADE',                  'Grade',                             'PERSONAL', 0, 1, 70
  UNION ALL SELECT 'MOBILE',                 'Mobile number',                     'CONTACT',  0, 1, 80
  UNION ALL SELECT 'SECONDARY_PHONE',        'Secondary phone',                   'CONTACT',  0, 0, 90
  UNION ALL SELECT 'LANDLINE',               'Landline',                          'CONTACT',  0, 0, 100
  UNION ALL SELECT 'PERMANENT_ADDRESS',      'Permanent address',                 'CONTACT',  0, 1, 110
  UNION ALL SELECT 'PRESENT_ADDRESS',        'Present address',                   'CONTACT',  0, 1, 120
  UNION ALL SELECT 'LANGUAGES',              'Languages',                         'LANGUAGES',0, 0, 130
  UNION ALL SELECT 'DOCTOR_TYPE',            'Doctor type',                       'PERSONAL', 1, 0, 140
  UNION ALL SELECT 'COUNCIL_REGISTRATION',   'Council registration',              'REGISTRATIONS', 1, 0, 150
) v;

INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('hr.joining_backdate_max_days', '30'),
  ('hr.joining_future_max_days',   '30');

INSERT IGNORE INTO roles (code, name, description, is_system)
VALUES ('HR_MANAGER', 'HR Manager', 'Approves employee profiles and manages HR records', 0);

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.COMPLETION.ACCESS', 'HR', 'Open the Profile completion settings menu'),
  ('HR.COMPLETION.VIEW',   'HR', 'View which profile fields count toward completion'),
  ('HR.COMPLETION.EDIT',   'HR', 'Choose which profile fields count toward profile completion');

-- Super Administrator and Administrator get the new right; the HR manager gets it and the HR rights the role needs.
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('HR.COMPLETION.ACCESS', 'HR.COMPLETION.VIEW', 'HR.COMPLETION.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'DASHBOARD.VIEW', 'HR.PROFILE.ACCESS', 'HR.PROFILE.VIEW', 'HR.PROFILE.EDIT',
  'HR.PROBATION.VIEW', 'HR.PROBATION.EDIT', 'HR.EMPLOYEE.ACCESS', 'HR.EMPLOYEE.VIEW', 'HR.EMPLOYEE.ADD', 'HR.EMPLOYEE.EDIT'
)
WHERE r.code = 'HR_MANAGER';
