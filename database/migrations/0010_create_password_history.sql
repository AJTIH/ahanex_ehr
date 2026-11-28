-- 0010_create_password_history.sql
-- What/why: remembers the hashes of a user's recent passwords so the change- and reset-password flows can refuse
--           to reuse one of the last N (N = PASSWORD_HISTORY_DEPTH in src/lib/auth/config.js). Only Argon2id
--           hashes are stored - never a plain password. A row is added in the same transaction as every
--           password change or reset. Approved by the product owner on 2026-10-26.
-- Tables: password_history

CREATE TABLE password_history (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id       BIGINT UNSIGNED NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_password_history_user (user_id, created_at),
  CONSTRAINT fk_password_history_users FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
