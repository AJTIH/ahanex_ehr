-- 0051_create_person_documents.sql
-- Employee profile, Plan 4 (doc/plan/design-employee-profile.md "Documents and photo"; plan: doc/plan/plan-profile-4-documents.md).
-- Needs 0031 (persons), the file engine's stored_files table, and 0048 (HR.PROFILE.* rights) applied first.
-- What/why: links a PERSON to files kept by the shared file engine (virus-scanned, encrypted, opened only through one-time links).
--             person_documents   one row per attached file: the kind (certificate, ID proof, appointment letter, experience
--                                letter, other), an optional title and note, and whether the file is the person's profile photo
--                                (is_photo = 1; a photo row has kind OTHER and is never listed as a document).
--                                Files are never deleted: "Remove" sets is_active = 0 and the file stays in the file engine.
--                                The file's own record (stored_files.source_module = 'PERSON', source_id = person_id) is set by the
--                                file engine when the service claims the file; this table only adds the profile-specific meaning.
--           Right: HR.PROFILE.DOCUMENT (view and upload ordinary profile documents), given to SUPER_ADMIN and ADMIN only.
--                  ID proofs additionally need the existing sensitive-data right AND the user's sensitive-data switch.
-- Tables: person_documents (create); permissions, role_permissions (insert rows)

CREATE TABLE person_documents (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  person_id  BIGINT UNSIGNED NOT NULL,
  kind       ENUM('CERTIFICATE','ID_PROOF','APPOINTMENT_LETTER','EXPERIENCE_LETTER','OTHER') NOT NULL,
  file_id    BIGINT UNSIGNED NOT NULL,
  title      VARCHAR(150) NULL,
  note       VARCHAR(300) NULL,
  is_photo   TINYINT(1) NOT NULL DEFAULT 0,
  is_active  TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  CONSTRAINT uk_person_documents_file UNIQUE (file_id),
  CONSTRAINT fk_person_documents_persons FOREIGN KEY (person_id) REFERENCES persons (id),
  CONSTRAINT fk_person_documents_stored_files FOREIGN KEY (file_id) REFERENCES stored_files (id),
  INDEX idx_person_documents_person (person_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.PROFILE.DOCUMENT', 'HR', 'View and upload an employee''s profile documents (certificates, letters, photo); ID proofs also need sensitive-data access');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code = 'HR.PROFILE.DOCUMENT'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
