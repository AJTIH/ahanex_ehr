-- 0104_patient_statutory_and_documents.sql
-- Clinic, patient registration form: tab 2 "Address and statutory information" and tab 3 "Documents and photo" (owner request 2026-12-01).
-- Needs 0087 (patients), 0088 (patients.photo_file_name) and the file engine's stored_files table applied first.
-- What/why: 1. patients gets the patient's government / health identifiers: Aadhaar, ABHA and one other ID (type + number). Like the employee
--              profile's statutory numbers, each number is stored ENCRYPTED (AES-256-GCM, PROFILE_ENCRYPTION_KEY) with only its last four
--              characters in clear for display ("XXXX XXXX 1234"). The full number is shown only through an audited reveal that needs
--              PATIENT.ID.VIEW. All of them are optional.
--           2. patient_documents links a patient to files kept by the shared file engine (virus-scanned, encrypted, opened only through
--              one-time links): ID proof, address proof, referral letter, previous report, other. Files are never deleted: "Remove" sets
--              is_active = 0 and the file stays in the file engine. The file's own record (stored_files.source_module = 'PATIENT',
--              source_id = patient id) is set by the file engine when the service claims the file.
--           3. The photo needs no change: patients.photo_file_name (0088) already keeps it.
--           Rights: PATIENT.DOCUMENT.VIEW (list and open a patient's documents), PATIENT.DOCUMENT.ADD (upload and remove),
--                   PATIENT.ID.VIEW (reveal a patient's full Aadhaar / ABHA / other ID number).
--                   Documents: SUPER_ADMIN, ADMIN and RECEPTIONIST. The ID reveal: SUPER_ADMIN and ADMIN only.
-- Tables: patients (add columns); patient_documents (create); permissions, role_permissions (insert rows)

ALTER TABLE patients
  ADD COLUMN aadhaar_enc      VARCHAR(255) NULL AFTER photo_file_name,
  ADD COLUMN aadhaar_last4    VARCHAR(4)   NULL AFTER aadhaar_enc,
  ADD COLUMN abha_enc         VARCHAR(255) NULL AFTER aadhaar_last4,
  ADD COLUMN abha_last4       VARCHAR(4)   NULL AFTER abha_enc,
  ADD COLUMN other_id_type    ENUM('PASSPORT','VOTER_ID','DRIVING_LICENCE','PAN') NULL AFTER abha_last4,
  ADD COLUMN other_id_enc     VARCHAR(255) NULL AFTER other_id_type,
  ADD COLUMN other_id_last4   VARCHAR(4)   NULL AFTER other_id_enc;

CREATE TABLE patient_documents (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id  BIGINT UNSIGNED NOT NULL,
  patient_id BIGINT UNSIGNED NOT NULL,
  doc_type   ENUM('ID_PROOF','ADDRESS_PROOF','REFERRAL_LETTER','PREVIOUS_REPORT','OTHER') NOT NULL,
  file_id    BIGINT UNSIGNED NOT NULL,
  title      VARCHAR(150) NULL,
  is_active  TINYINT(1)   NOT NULL DEFAULT 1,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  CONSTRAINT uk_patient_documents_file UNIQUE (file_id),
  CONSTRAINT fk_patient_documents_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_patient_documents_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_patient_documents_stored_files FOREIGN KEY (file_id) REFERENCES stored_files (id),
  INDEX idx_patient_documents_patient (patient_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('PATIENT.DOCUMENT.VIEW', 'PATIENT', 'List and open a patient''s documents (ID proof, address proof, referral letter, reports)'),
  ('PATIENT.DOCUMENT.ADD',  'PATIENT', 'Upload and remove a patient''s documents'),
  ('PATIENT.ID.VIEW',       'PATIENT', 'Reveal a patient''s full Aadhaar, ABHA or other ID number (audited)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('PATIENT.DOCUMENT.VIEW', 'PATIENT.DOCUMENT.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'RECEPTIONIST');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code = 'PATIENT.ID.VIEW'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
