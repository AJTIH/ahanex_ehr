-- 0037_create_document_access_grants.sql
-- What/why: one-time and time-limited access to a SECURE document for one user. mode ONCE = the user may open the
--           document one time (used_at is stamped by that open); mode UNTIL = the user may open it any number of times
--           until expires_at. Grants are never edited into something else: use stamps used_at, a revoke stamps
--           revoked_at, a new grant is a new row (append-only history). Super Administrator / Administrator open secure
--           documents without a grant. Requested by the product owner on 2026-11-19.
-- Tables: document_access_grants (new)

CREATE TABLE document_access_grants (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  document_id BIGINT UNSIGNED NOT NULL,
  user_id     BIGINT UNSIGNED NOT NULL,
  mode        ENUM('ONCE','UNTIL') NOT NULL,
  expires_at  DATETIME(3) NULL,
  used_at     DATETIME(3) NULL,
  revoked_at  DATETIME(3) NULL,
  granted_by  BIGINT UNSIGNED NOT NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_document_access_grants_lookup (document_id, user_id, id),
  INDEX idx_document_access_grants_user (user_id, created_at),
  CONSTRAINT fk_document_access_grants_documents FOREIGN KEY (document_id) REFERENCES documents (id),
  CONSTRAINT fk_document_access_grants_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_document_access_grants_granted_by FOREIGN KEY (granted_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
