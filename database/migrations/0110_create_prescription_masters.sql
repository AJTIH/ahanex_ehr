-- Dosage and Frequency become two lookup lists of the Clinic masters, so a prescription line is filled from one agreed set of words
-- ("500 mg", "1-0-1") instead of free text. A doctor can also add a missing dosage or frequency from the consultation screen.
-- The prescription lines keep their dose / frequency as text (consultation_prescriptions is not changed), so old prescriptions are untouched.
--           Rights: CLINIC.DOSAGE.* and CLINIC.FREQUENCY.* (Access / View / Add / Edit), campus-wide data.
-- Tables: dosages, frequencies (create); permissions, role_permissions (insert rows)

CREATE TABLE IF NOT EXISTS dosages (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_dosages_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_dosages_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_dosages_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS frequencies (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_frequencies_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_frequencies_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_frequencies_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('CLINIC.DOSAGE.ACCESS',    'CLINIC', 'Open the Dosages menu'),
  ('CLINIC.DOSAGE.VIEW',      'CLINIC', 'View dosages'),
  ('CLINIC.DOSAGE.ADD',       'CLINIC', 'Create dosages'),
  ('CLINIC.DOSAGE.EDIT',      'CLINIC', 'Edit and deactivate dosages'),
  ('CLINIC.FREQUENCY.ACCESS', 'CLINIC', 'Open the Frequencies menu'),
  ('CLINIC.FREQUENCY.VIEW',   'CLINIC', 'View frequencies'),
  ('CLINIC.FREQUENCY.ADD',    'CLINIC', 'Create frequencies'),
  ('CLINIC.FREQUENCY.EDIT',   'CLINIC', 'Edit and deactivate frequencies');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'CLINIC.DOSAGE.ACCESS', 'CLINIC.DOSAGE.VIEW', 'CLINIC.DOSAGE.ADD', 'CLINIC.DOSAGE.EDIT',
  'CLINIC.FREQUENCY.ACCESS', 'CLINIC.FREQUENCY.VIEW', 'CLINIC.FREQUENCY.ADD', 'CLINIC.FREQUENCY.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
