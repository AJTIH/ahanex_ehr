-- 0032_create_documents.sql
-- M5b: the document record, its versions, files and custodians (doc/plan/phase-1-m5b-documents.md, approved 2026-11-19).
-- What/why: a document is classified with the M5a masters, carries one or more files per version (kept by the file
--           engine in stored_files) and names the people responsible for it.
--             documents               one row per document; number DOC-<year>-<6 digits> from document_sequences
--             document_versions       append-only: 1, 2, 3 ... A correction is a new version, never an edit (rule 7)
--             document_version_files  append-only: the files of one version (the user asked for multi-file upload)
--             document_custodians     who is responsible: OWNER (whose document it is), SAFE_CUSTODIAN (keeps the paper
--                                     original), EXECUTION_CUSTODIAN (renews it). People are HR employees. A change
--                                     closes the old row and adds a new one, so the history is kept.
--           document_at is the date AND time of the document, stored in UTC and shown in the campus time zone.
--           valid_from / valid_to are set only when the document's group requires validity; "expired" is derived from
--           valid_to and is not a stored status.
--           status is the approval lifecycle (DRAFT now; IN_REVIEW and APPROVED arrive with the approval engine, M3).
--           Archiving is separate (archived_at), so an archived document keeps its lifecycle status and can be restored.
--           room_id is where the paper original is kept (the location masters in Settings); optional.
--           A secure document's files are stored under the file purpose DOCUMENT_SECURE (own right, view-only).
--           Rights: DOC.DOCUMENT.ACCESS / VIEW / ADD (upload documents and new versions) / EDIT (details, archive) and
--           DOC.DOCUMENT.SECURE (open secure documents). Campus-wide data.
-- Tables: documents, document_versions, document_version_files, document_custodians (create);
--         permissions, role_permissions (insert rows)

CREATE TABLE documents (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id          BIGINT UNSIGNED NOT NULL,
  document_no        VARCHAR(30)  NOT NULL,
  title              VARCHAR(200) NOT NULL,
  description        TEXT         NULL,
  legal_entity_id    BIGINT UNSIGNED NOT NULL,
  stream_id          BIGINT UNSIGNED NOT NULL,
  organization_id    BIGINT UNSIGNED NULL,               -- the institution, when the stream asks for it
  category_id        BIGINT UNSIGNED NOT NULL,           -- a sub category, or a nested one where they exist
  group_id           BIGINT UNSIGNED NOT NULL,
  document_at        DATETIME(3)  NOT NULL,              -- UTC
  valid_from         DATE         NULL,
  valid_to           DATE         NULL,
  is_secure          TINYINT(1)   NOT NULL DEFAULT 0,
  room_id            BIGINT UNSIGNED NULL,
  status             ENUM('DRAFT','IN_REVIEW','APPROVED') NOT NULL DEFAULT 'DRAFT',
  current_version_no INT UNSIGNED NOT NULL DEFAULT 1,
  archived_at        DATETIME(3)  NULL,
  archived_by        BIGINT UNSIGNED NULL,
  created_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by         BIGINT UNSIGNED NULL,
  updated_by         BIGINT UNSIGNED NULL,
  CONSTRAINT uk_documents_campus_number UNIQUE (campus_id, document_no),
  CONSTRAINT fk_documents_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_documents_legal_entities FOREIGN KEY (legal_entity_id) REFERENCES legal_entities (id),
  CONSTRAINT fk_documents_streams FOREIGN KEY (stream_id) REFERENCES document_streams (id),
  CONSTRAINT fk_documents_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id),
  CONSTRAINT fk_documents_categories FOREIGN KEY (category_id) REFERENCES document_categories (id),
  CONSTRAINT fk_documents_groups FOREIGN KEY (group_id) REFERENCES document_groups (id),
  CONSTRAINT fk_documents_rooms FOREIGN KEY (room_id) REFERENCES rooms (id),
  CONSTRAINT chk_documents_validity CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from),
  INDEX idx_documents_campus_created (campus_id, id),
  INDEX idx_documents_campus_valid_to (campus_id, valid_to),
  INDEX idx_documents_campus_title (campus_id, title)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE document_versions (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  document_id  BIGINT UNSIGNED NOT NULL,
  version_no   INT UNSIGNED NOT NULL,
  version_date DATE         NOT NULL,
  change_note  VARCHAR(500) NULL,                          -- what changed; required from version 2 (service rule)
  uploaded_by  BIGINT UNSIGNED NOT NULL,
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_document_versions_number UNIQUE (document_id, version_no),
  CONSTRAINT fk_document_versions_documents FOREIGN KEY (document_id) REFERENCES documents (id),
  CONSTRAINT fk_document_versions_uploader FOREIGN KEY (uploaded_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE document_version_files (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  document_version_id BIGINT UNSIGNED NOT NULL,
  stored_file_id      BIGINT UNSIGNED NOT NULL,
  sort_order          INT UNSIGNED NOT NULL DEFAULT 0,
  created_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_document_version_files_file UNIQUE (stored_file_id),      -- a stored file belongs to one version
  CONSTRAINT fk_document_version_files_versions FOREIGN KEY (document_version_id) REFERENCES document_versions (id),
  CONSTRAINT fk_document_version_files_files FOREIGN KEY (stored_file_id) REFERENCES stored_files (id),
  INDEX idx_document_version_files_version (document_version_id, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE document_custodians (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  document_id    BIGINT UNSIGNED NOT NULL,
  custodian_type ENUM('OWNER','SAFE_CUSTODIAN','EXECUTION_CUSTODIAN') NOT NULL,
  employee_id    BIGINT UNSIGNED NOT NULL,
  effective_from DATE NOT NULL,
  effective_to   DATE NULL,                                -- NULL = the current custodian of that type
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NULL,
  CONSTRAINT fk_document_custodians_documents FOREIGN KEY (document_id) REFERENCES documents (id),
  CONSTRAINT fk_document_custodians_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT chk_document_custodians_dates CHECK (effective_to IS NULL OR effective_to >= effective_from),
  INDEX idx_document_custodians_document (document_id, custodian_type, effective_to),
  INDEX idx_document_custodians_employee (employee_id, effective_to)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('DOC.DOCUMENT.ACCESS', 'DOC', 'Open the Documents menu'),
  ('DOC.DOCUMENT.VIEW',   'DOC', 'View documents and open their files'),
  ('DOC.DOCUMENT.ADD',    'DOC', 'Upload documents and add new versions'),
  ('DOC.DOCUMENT.EDIT',   'DOC', 'Edit document details and custodians, archive and restore documents'),
  ('DOC.DOCUMENT.SECURE', 'DOC', 'Open secure documents');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('DOC.DOCUMENT.ACCESS', 'DOC.DOCUMENT.VIEW', 'DOC.DOCUMENT.ADD', 'DOC.DOCUMENT.EDIT', 'DOC.DOCUMENT.SECURE')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('DOC.DOCUMENT.ACCESS', 'DOC.DOCUMENT.VIEW')
WHERE r.code = 'VIEWER';
