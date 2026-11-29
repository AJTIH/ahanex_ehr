-- 0086_create_clinic_masters.sql
-- Clinic foundation (P0-B): doc/plan/plan-patient-registration.md, approved 2026-11-28.
-- What/why: two short lookup lists the patient registration form needs before the patient tables exist.
--             patient_categories  the group a patient is registered under (General, Senior citizen, Staff, Insured)
--             relationships       how an emergency contact is related to the patient (Spouse, Parent, ...)
--           Same shape as the Doc masters (migration 0029): code and name unique per campus, deactivated never deleted.
--           The starting rows are loaded by `npm run db:seed` (database/seeds/clinic-masters.js), which is idempotent.
--           Rights: CLINIC.CATEGORY.* and CLINIC.RELATION.* (Access / View / Add / Edit), campus-wide data.
-- Tables: patient_categories, relationships (create); permissions, role_permissions (insert rows)

CREATE TABLE patient_categories (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_patient_categories_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_patient_categories_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_patient_categories_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE relationships (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_relationships_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_relationships_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_relationships_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('CLINIC.CATEGORY.ACCESS', 'CLINIC', 'Open the Patient categories menu'),
  ('CLINIC.CATEGORY.VIEW',   'CLINIC', 'View patient categories'),
  ('CLINIC.CATEGORY.ADD',    'CLINIC', 'Create patient categories'),
  ('CLINIC.CATEGORY.EDIT',   'CLINIC', 'Edit and deactivate patient categories'),
  ('CLINIC.RELATION.ACCESS', 'CLINIC', 'Open the Relationships menu'),
  ('CLINIC.RELATION.VIEW',   'CLINIC', 'View relationships'),
  ('CLINIC.RELATION.ADD',    'CLINIC', 'Create relationships'),
  ('CLINIC.RELATION.EDIT',   'CLINIC', 'Edit and deactivate relationships');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'CLINIC.CATEGORY.ACCESS', 'CLINIC.CATEGORY.VIEW', 'CLINIC.CATEGORY.ADD', 'CLINIC.CATEGORY.EDIT',
  'CLINIC.RELATION.ACCESS', 'CLINIC.RELATION.VIEW', 'CLINIC.RELATION.ADD', 'CLINIC.RELATION.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
