-- 0043_create_employment_categories_and_hr_rights.sql
-- HRM Wave 2, step 1 (doc/plan/design-hrm-masters-and-numbering.md, approved 2026-11-21; plan: doc/plan/plan-hrm-wave2-employment-and-numbering.md).
-- What/why: the employment categories of HR Policy - TMC (Draft 2, final) and the settings and rights the term rules need.
--             employment_categories  an editable master. The STAGE (fixed list) comes with the category, so an employee term only
--                                    stores the category and the stage is read from it (no second column that could disagree).
--                                    term_months is the length of one term (NULL only for Permanent); max_total_months caps the
--                                    total (Post-retirement contract: 36). has_probation says whether a NEW joiner in this category
--                                    serves the probation period; is_pf_esi_eligible follows the policy (NATS / Trainee are not).
--             app_settings           the policy numbers HR may change without a release: re-engagement gap (30 days), probation
--                                    (180 days, extension up to 60, total up to 240) and the renewal review window (60 days).
--             rights                 HR.CATEGORY.*, HR.POLICY.*, HR.RENEWAL.* (EDIT = Approve and issue next term) and HR.PROBATION.*,
--                                    given to SUPER_ADMIN and ADMIN only. The description of HR.EMPLOYEE.EDIT no longer promises
--                                    changing a number: Emp No is issued by the system.
--           Existing campuses get the five policy categories here; a new database gets them from database/seed.js (same rows).
-- Tables: employment_categories (create); app_settings, permissions, role_permissions (insert / update rows)

CREATE TABLE employment_categories (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id          BIGINT UNSIGNED NOT NULL,
  name               VARCHAR(150) NOT NULL,
  stage              ENUM('NATS','TRAINEE','CONTRACT','PERMANENT','POST_RETIREMENT') NOT NULL,
  term_months        TINYINT UNSIGNED NULL,                 -- length of one term; NULL only for PERMANENT
  max_total_months   SMALLINT UNSIGNED NULL,                -- only POST_RETIREMENT (36 = 3 years)
  has_probation      TINYINT(1) NOT NULL DEFAULT 0,
  is_pf_esi_eligible TINYINT(1) NOT NULL DEFAULT 0,
  is_active          TINYINT(1) NOT NULL DEFAULT 1,
  legacy_id          BIGINT UNSIGNED NULL,
  created_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by         BIGINT UNSIGNED NULL,
  updated_by         BIGINT UNSIGNED NULL,
  CONSTRAINT uk_employment_categories_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_employment_categories_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_employment_categories_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT chk_employment_categories_term CHECK ((stage = 'PERMANENT') = (term_months IS NULL)),
  CONSTRAINT chk_employment_categories_total CHECK (max_total_months IS NULL OR (stage = 'POST_RETIREMENT' AND max_total_months >= term_months))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO employment_categories (campus_id, name, stage, term_months, max_total_months, has_probation, is_pf_esi_eligible)
SELECT c.id, v.name, v.stage, v.term_months, v.max_total_months, v.has_probation, v.is_pf_esi_eligible
FROM campuses c
JOIN (
  SELECT 'Apprentice - NATS' AS name, 'NATS' AS stage, 12 AS term_months, NULL AS max_total_months, 0 AS has_probation, 0 AS is_pf_esi_eligible
  UNION ALL SELECT 'Trainee', 'TRAINEE', 12, NULL, 0, 0
  UNION ALL SELECT 'Contract', 'CONTRACT', 12, NULL, 1, 1
  UNION ALL SELECT 'Permanent', 'PERMANENT', NULL, NULL, 1, 1
  UNION ALL SELECT 'Post-retirement contract', 'POST_RETIREMENT', 6, 36, 0, 1
) v;

INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('hr.reengage_max_gap_days', '30'),
  ('hr.probation_days', '180'),
  ('hr.probation_extension_max_days', '60'),
  ('hr.probation_total_max_days', '240'),
  ('hr.renewal_review_days', '60');

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.CATEGORY.ACCESS', 'HR', 'Open the Employment categories menu'),
  ('HR.CATEGORY.VIEW',   'HR', 'View employment categories'),
  ('HR.CATEGORY.ADD',    'HR', 'Create employment categories'),
  ('HR.CATEGORY.EDIT',   'HR', 'Edit and deactivate employment categories'),
  ('HR.POLICY.ACCESS',   'HR', 'Open the HR policy settings menu'),
  ('HR.POLICY.VIEW',     'HR', 'View the HR policy settings'),
  ('HR.POLICY.EDIT',     'HR', 'Change the HR policy settings (re-engagement gap, probation days, renewal window)'),
  ('HR.RENEWAL.ACCESS',  'HR', 'Open the Renewals menu'),
  ('HR.RENEWAL.VIEW',    'HR', 'View the terms due for renewal or conversion'),
  ('HR.RENEWAL.EDIT',    'HR', 'Approve and issue the next term (renewal or conversion) of an employee'),
  ('HR.PROBATION.VIEW',  'HR', 'View an employee''s probation'),
  ('HR.PROBATION.EDIT',  'HR', 'Record probation reviews, extend probation and confirm an employee');

UPDATE permissions
SET description = 'Edit employees, change their department, designation or organization and mark them as left'
WHERE code = 'HR.EMPLOYEE.EDIT';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'HR.CATEGORY.ACCESS', 'HR.CATEGORY.VIEW', 'HR.CATEGORY.ADD', 'HR.CATEGORY.EDIT',
  'HR.POLICY.ACCESS', 'HR.POLICY.VIEW', 'HR.POLICY.EDIT',
  'HR.RENEWAL.ACCESS', 'HR.RENEWAL.VIEW', 'HR.RENEWAL.EDIT',
  'HR.PROBATION.VIEW', 'HR.PROBATION.EDIT'
)
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
