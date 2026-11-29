-- 0088_numbering_prefixes_and_patient_photo.sql
-- Clinic, patient registration follow-up (owner request 2026-11-28; doc/plan/plan-patient-registration.md).
-- What/why: 1. numbering_prefixes: the prefix of each clinic number series (the UHID is the first), set by an administrator on the new
--              Clinic -> Masters -> Numbering screen. A prefix is 1 or 2 capital letters. Changing it only affects the numbers issued
--              AFTER the change: the counter itself stays in document_sequences and keeps going, so two numbers can never collide and
--              numbers already issued keep their old prefix. No row yet for a series = its built-in default prefix (seed loads UH for the UHID).
--           2. patients.photo_file_id (a link into the shared file engine) is replaced by patients.photo_file_name: the owner asked for a
--              plain photo upload, the same simple way profile pictures are kept (a generated file name; the file sits in protected
--              storage outside the web root and is served only by an authorized route). The column was never used (no screen set it).
--           Rights: CLINIC.NUMBERING.ACCESS / VIEW / EDIT (the series are fixed by the application, so there is no Add).
-- Tables: numbering_prefixes (create); patients (drop photo_file_id and its foreign key, add photo_file_name);
--         permissions, role_permissions (insert rows)

CREATE TABLE numbering_prefixes (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id     BIGINT UNSIGNED NOT NULL,
  document_type VARCHAR(40)  NOT NULL,              -- same names as document_sequences.document_type (PATIENT_UHID ...)
  prefix        VARCHAR(2)   NOT NULL,              -- 1 or 2 capital letters, checked by the service
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by    BIGINT UNSIGNED NULL,
  updated_by    BIGINT UNSIGNED NULL,
  CONSTRAINT uk_numbering_prefixes_scope UNIQUE (campus_id, document_type),
  CONSTRAINT fk_numbering_prefixes_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE patients
  DROP FOREIGN KEY fk_patients_stored_files,
  DROP COLUMN photo_file_id,
  ADD COLUMN photo_file_name VARCHAR(60) NULL AFTER category_id;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('CLINIC.NUMBERING.ACCESS', 'CLINIC', 'Open the Numbering menu'),
  ('CLINIC.NUMBERING.VIEW',   'CLINIC', 'View the number series and their prefixes'),
  ('CLINIC.NUMBERING.EDIT',   'CLINIC', 'Change the prefix of a number series');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('CLINIC.NUMBERING.ACCESS', 'CLINIC.NUMBERING.VIEW', 'CLINIC.NUMBERING.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
