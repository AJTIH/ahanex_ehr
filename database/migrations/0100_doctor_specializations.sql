-- Correction to 0099. The name "specializations" was already taken by the HRM qualification list (0042, used by person_qualifications), so 0099
-- skipped creating the doctor's list and pointed doctors.specialization_id at the HRM table. A doctor's kind (Physician, Surgeon, ...) is a
-- different list from a qualification's specialization, so it gets a table of its own, in the shape of the other clinic lookup lists.
-- No doctor has a specialization chosen yet, so nothing is lost by re-pointing the column.
-- Tables: doctor_specializations (create); doctors (re-point specialization_id)

CREATE TABLE doctor_specializations (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_doctor_specializations_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_doctor_specializations_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_doctor_specializations_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE doctors DROP FOREIGN KEY fk_doctors_specializations;
UPDATE doctors SET specialization_id = NULL;
ALTER TABLE doctors ADD CONSTRAINT fk_doctors_doctor_specializations FOREIGN KEY (specialization_id) REFERENCES doctor_specializations (id);
