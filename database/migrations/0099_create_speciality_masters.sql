-- Speciality (the clinical department a doctor works in: General Medicine, Surgery, Orthopaedics, ...) and Specialization (the kind of
-- doctor: Physician, Surgeon, ...) become two lookup lists of the Clinic masters, and a doctor picks one of each. Until now the doctor
-- held the speciality as free text, which spelled the same department several ways and split the Appointment screen's speciality groups.
-- Existing doctors keep their text: every distinct speciality already typed becomes a speciality row and the doctor is linked to it.
-- The old doctors.speciality text column stays (the doctor service keeps it equal to the chosen speciality's name) so nothing that reads it breaks.
--           Rights: CLINIC.SPECIALITY.* and CLINIC.SPECIALIZATION.* (Access / View / Add / Edit), campus-wide data.
-- Tables: specialities, specializations (create); doctors (add speciality_id, specialization_id); permissions, role_permissions (insert rows)

CREATE TABLE IF NOT EXISTS specialities (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_specialities_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_specialities_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_specialities_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS specializations (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_specializations_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_specializations_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_specializations_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE doctors
  ADD COLUMN speciality_id     BIGINT UNSIGNED NULL AFTER speciality,
  ADD COLUMN specialization_id BIGINT UNSIGNED NULL AFTER speciality_id,
  ADD CONSTRAINT fk_doctors_specialities FOREIGN KEY (speciality_id) REFERENCES specialities (id),
  ADD CONSTRAINT fk_doctors_specializations FOREIGN KEY (specialization_id) REFERENCES specializations (id);

-- One speciality row per distinct text already typed on a doctor (per campus), coded S001, S002, ... then the doctors are linked to them.
INSERT INTO specialities (campus_id, code, name)
SELECT campus_id, CONCAT('S', LPAD(ROW_NUMBER() OVER (PARTITION BY campus_id ORDER BY speciality), 3, '0')), speciality
FROM (SELECT DISTINCT campus_id, TRIM(speciality) AS speciality FROM doctors WHERE speciality IS NOT NULL AND TRIM(speciality) <> '') t;

UPDATE doctors d
JOIN specialities s ON s.campus_id = d.campus_id AND s.name = TRIM(d.speciality)
SET d.speciality_id = s.id;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('CLINIC.SPECIALITY.ACCESS',     'CLINIC', 'Open the Specialities menu'),
  ('CLINIC.SPECIALITY.VIEW',       'CLINIC', 'View specialities'),
  ('CLINIC.SPECIALITY.ADD',        'CLINIC', 'Create specialities'),
  ('CLINIC.SPECIALITY.EDIT',       'CLINIC', 'Edit and deactivate specialities'),
  ('CLINIC.SPECIALIZATION.ACCESS', 'CLINIC', 'Open the Specializations menu'),
  ('CLINIC.SPECIALIZATION.VIEW',   'CLINIC', 'View specializations'),
  ('CLINIC.SPECIALIZATION.ADD',    'CLINIC', 'Create specializations'),
  ('CLINIC.SPECIALIZATION.EDIT',   'CLINIC', 'Edit and deactivate specializations');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'CLINIC.SPECIALITY.ACCESS', 'CLINIC.SPECIALITY.VIEW', 'CLINIC.SPECIALITY.ADD', 'CLINIC.SPECIALITY.EDIT',
  'CLINIC.SPECIALIZATION.ACCESS', 'CLINIC.SPECIALIZATION.VIEW', 'CLINIC.SPECIALIZATION.ADD', 'CLINIC.SPECIALIZATION.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
