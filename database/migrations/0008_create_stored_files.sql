-- 0008_create_stored_files.sql
-- What/why: metadata for files kept on the separate storage server (CLAUDE.md rule 12: files are not columns).
--           The bytes live encrypted on that server under `storage_key`; this table holds what is needed to find,
--           decrypt, authorize and audit them. It is the file store UNDER the future Document engine (M5): a
--           document version will point at a stored file. Approved by the product owner on 2026-10-21.
--           `source_module` + `source_id` link a file to its owning record WITHOUT a foreign key (rule 8) — the
--           owning module's service validates the pair. Rows are never hard-deleted: deleting a file marks it
--           DELETED and removes its bytes, so the audit trail keeps pointing at something.
-- Tables: stored_files

CREATE TABLE stored_files (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  purpose          VARCHAR(40)  NOT NULL,                 -- registered in features/file/constants (decides who may open it)
  storage_key      CHAR(44)     NOT NULL,                 -- YYYY/MM/<32 hex>.bin on the storage server; never user input
  original_name    VARCHAR(150) NOT NULL,                 -- display only, sanitised
  mime_type        VARCHAR(100) NOT NULL,                 -- decided from the file's bytes, not the client
  size_bytes       BIGINT UNSIGNED NOT NULL,              -- plaintext size
  sha256           CHAR(64)     NOT NULL,                 -- of the plaintext, to prove integrity later
  enc_key_wrapped  VARCHAR(200) NOT NULL,                 -- per-file data key, wrapped by the master key (id:base64)
  enc_nonce        VARCHAR(24)  NOT NULL,                 -- per-file nonce (base64)
  scan_status      ENUM('PENDING','CLEAN','INFECTED','ERROR') NOT NULL DEFAULT 'PENDING',
  scanner          VARCHAR(20)  NOT NULL,                 -- which scanner said so (defender / mock)
  scanned_at       DATETIME(3)  NULL,
  sensitivity      ENUM('NORMAL','VIEW_ONLY') NOT NULL DEFAULT 'NORMAL',
  source_module    VARCHAR(40)  NULL,
  source_id        BIGINT UNSIGNED NULL,
  status           ENUM('ACTIVE','DELETED') NOT NULL DEFAULT 'ACTIVE',
  uploaded_by      BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deleted_at       DATETIME(3)  NULL,
  deleted_by       BIGINT UNSIGNED NULL,
  CONSTRAINT uk_stored_files_storage_key UNIQUE (storage_key),
  INDEX idx_stored_files_source (source_module, source_id),
  INDEX idx_stored_files_campus_created (campus_id, created_at),
  INDEX idx_stored_files_uploader (uploaded_by),
  CONSTRAINT fk_stored_files_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_stored_files_uploader FOREIGN KEY (uploaded_by) REFERENCES users (id),
  CONSTRAINT fk_stored_files_deleter FOREIGN KEY (deleted_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
