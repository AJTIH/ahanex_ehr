-- 0035_doc_unlock_and_otp_challenges.sql
-- What/why: the Document module asks for a one-time code even when the user is already signed in.
--           user_sessions.doc_unlocked_until = until when this session may use the Document module (NULL = locked).
--           It lives on the session, so logout, password change and "revoke session" lock the module again with no extra code.
--           document_otp_challenges holds each code sent for that gate: purpose DOC_UNLOCK (open the module) or DOC_FILE
--           (open one secure file, bound to file_id, usable once). Codes are stored only as keyed hashes (same hashing as
--           the sign-in codes). It is a separate table from user_otp_challenges so the sign-in flow is untouched.
--           Requested by the product owner on 2026-11-19.
-- Tables: user_sessions (ADD COLUMN doc_unlocked_until), document_otp_challenges (new)

ALTER TABLE user_sessions
  ADD COLUMN doc_unlocked_until DATETIME(3) NULL;

CREATE TABLE document_otp_challenges (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id     BIGINT UNSIGNED NOT NULL,
  session_id  BIGINT UNSIGNED NOT NULL,
  purpose     ENUM('DOC_UNLOCK','DOC_FILE') NOT NULL,
  file_id     BIGINT UNSIGNED NULL,
  code_hash   CHAR(64) NOT NULL,
  attempts    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expires_at  DATETIME(3) NOT NULL,
  verified_at DATETIME(3) NULL,
  used_at     DATETIME(3) NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_document_otp_session (session_id, purpose, file_id, id),
  INDEX idx_document_otp_user (user_id, created_at),
  CONSTRAINT fk_document_otp_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_document_otp_sessions FOREIGN KEY (session_id) REFERENCES user_sessions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
