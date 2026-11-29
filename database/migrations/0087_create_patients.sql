-- 0087_create_patients.sql
-- Clinic, patient registration P1 (doc/plan/plan-patient-registration.md section 5.1, approved 2026-11-28).
-- What/why: the one patient record every later visit, bill and prescription links to (a revisit never creates a new patient).
--             patients                    demographics, UHID, category, photo (file engine), medical history text
--             patient_addresses           current address plus history: a changed address is a NEW row, the old one stops being current
--             patient_emergency_contacts  who to call, with the relationship (relationships master, migration 0086)
--             patient_allergies           allergen, reaction, severity; a resolved allergy is deactivated, never deleted (clinical safety)
--           Age is NOT stored: it is computed from date_of_birth. dob_is_estimated marks a birth date made up from an age.
--           uhid comes from document_sequences (type PATIENT_UHID), unique per campus. mobile_no holds digits only (10), full_name_search
--           holds the lower-cased, punctuation-free name the search and the duplicate check compare; both are written by the service.
--           Name search is a FULLTEXT prefix search on full_name_search (an index, not LIKE '%x%'); UHID and mobile use ordinary indexes.
--           Rows are never deleted: patients are deactivated (is_active), contacts and allergies likewise.
-- Tables: patients, patient_addresses, patient_emergency_contacts, patient_allergies (create)

CREATE TABLE patients (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  uhid             VARCHAR(20)  NOT NULL,
  full_name        VARCHAR(120) NOT NULL,
  full_name_search VARCHAR(160) NOT NULL,
  date_of_birth    DATE         NOT NULL,
  dob_is_estimated TINYINT(1)   NOT NULL DEFAULT 0,
  gender           ENUM('MALE','FEMALE','OTHER') NOT NULL,
  mobile_no        VARCHAR(15)  NOT NULL,
  alt_mobile_no    VARCHAR(15)  NULL,
  email            VARCHAR(150) NULL,
  category_id      BIGINT UNSIGNED NOT NULL,
  photo_file_id    BIGINT UNSIGNED NULL,
  medical_history  TEXT         NULL,
  is_active        TINYINT(1)   NOT NULL DEFAULT 1,
  registered_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NOT NULL,
  updated_by       BIGINT UNSIGNED NULL,
  CONSTRAINT uk_patients_campus_uhid UNIQUE (campus_id, uhid),
  CONSTRAINT fk_patients_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_patients_categories FOREIGN KEY (category_id) REFERENCES patient_categories (id),
  CONSTRAINT fk_patients_stored_files FOREIGN KEY (photo_file_id) REFERENCES stored_files (id),
  CONSTRAINT fk_patients_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_patients_campus_mobile (campus_id, mobile_no),
  INDEX idx_patients_campus_dob (campus_id, date_of_birth),
  INDEX idx_patients_campus_registered (campus_id, registered_at),
  FULLTEXT KEY ft_patients_name (full_name_search)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE patient_addresses (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  patient_id  BIGINT UNSIGNED NOT NULL,
  line1       VARCHAR(150) NOT NULL,
  line2       VARCHAR(150) NULL,
  city        VARCHAR(80)  NULL,
  district    VARCHAR(80)  NULL,
  state       VARCHAR(80)  NULL,
  pincode     VARCHAR(10)  NULL,
  is_current  TINYINT(1)   NOT NULL DEFAULT 1,
  -- 1 while current, NULL otherwise: the unique key below then allows many old rows but only ONE current row per patient.
  current_key TINYINT GENERATED ALWAYS AS (IF(is_current = 1, 1, NULL)) STORED,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_patient_addresses_current UNIQUE (patient_id, current_key),
  CONSTRAINT fk_patient_addresses_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_patient_addresses_created_by FOREIGN KEY (created_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE patient_emergency_contacts (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  patient_id      BIGINT UNSIGNED NOT NULL,
  contact_name    VARCHAR(120) NOT NULL,
  relationship_id BIGINT UNSIGNED NOT NULL,
  mobile_no       VARCHAR(15)  NOT NULL,
  is_primary      TINYINT(1)   NOT NULL DEFAULT 0,
  is_active       TINYINT(1)   NOT NULL DEFAULT 1,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  updated_by      BIGINT UNSIGNED NULL,
  CONSTRAINT fk_patient_contacts_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_patient_contacts_relationships FOREIGN KEY (relationship_id) REFERENCES relationships (id),
  CONSTRAINT fk_patient_contacts_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_patient_contacts_patient (patient_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE patient_allergies (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  patient_id  BIGINT UNSIGNED NOT NULL,
  allergen    VARCHAR(150) NOT NULL,
  reaction    VARCHAR(250) NULL,
  severity    ENUM('MILD','MODERATE','SEVERE') NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  noted_by    BIGINT UNSIGNED NOT NULL,
  noted_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT fk_patient_allergies_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_patient_allergies_noted_by FOREIGN KEY (noted_by) REFERENCES users (id),
  INDEX idx_patient_allergies_patient (patient_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
