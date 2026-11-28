-- 0038_create_document_view_log.sql
-- What/why: every time a document file is opened, one row records who, when and from where, under the same view
--           UUID that is printed on the watermark. A leaked screenshot or print can then be matched to this row.
--           Append-only (never updated or deleted). ip is "unknown" unless TRUST_PROXY=true; location and device are
--           advisory (offline IP database, user-agent header). Requested by the product owner on 2026-11-19.
-- Tables: document_view_log (new)

CREATE TABLE document_view_log (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  view_uuid   CHAR(36) NOT NULL,
  file_id     BIGINT UNSIGNED NOT NULL,
  user_id     BIGINT UNSIGNED NOT NULL,
  session_id  BIGINT UNSIGNED NOT NULL,
  role_names  VARCHAR(200) NOT NULL DEFAULT '',
  ip          VARCHAR(45)  NOT NULL,
  location    VARCHAR(120) NOT NULL,
  device      VARCHAR(160) NOT NULL,
  user_agent  VARCHAR(255) NOT NULL DEFAULT '',
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_document_view_log_uuid UNIQUE (view_uuid),
  INDEX idx_document_view_log_file (file_id, created_at),
  INDEX idx_document_view_log_user (user_id, created_at),
  CONSTRAINT fk_document_view_log_files FOREIGN KEY (file_id) REFERENCES stored_files (id),
  CONSTRAINT fk_document_view_log_users FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
