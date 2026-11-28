-- 0011_create_mfa_tables.sql
-- What/why: TOTP second factor (authenticator app) for privileged roles. The TOTP secret is stored AES-256-GCM
--           encrypted (key = MFA_ENCRYPTION_KEY in .env); recovery codes are stored as keyed hashes and are
--           single-use; last_used_step blocks replay of an accepted code. user_sessions gets mfa_verified_at:
--           a session of a user who needs the second factor is only half signed in until it is set.
--           Approved by the product owner on 2026-10-26.
-- Tables: user_mfa, user_mfa_recovery_codes (new); user_sessions (ADD COLUMN, nullable)

CREATE TABLE user_mfa (
  user_id        BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  secret_enc     VARBINARY(255) NOT NULL,              -- iv(12) | tag(16) | ciphertext; never the plain secret
  enabled_at     DATETIME(3) NULL,                     -- NULL while enrolment is pending (QR shown, not confirmed)
  last_used_step BIGINT UNSIGNED NULL,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_user_mfa_users FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE user_mfa_recovery_codes (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    BIGINT UNSIGNED NOT NULL,
  code_hash  CHAR(64) NOT NULL,
  used_at    DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_user_mfa_recovery_codes_hash UNIQUE (user_id, code_hash),
  CONSTRAINT fk_user_mfa_recovery_codes_users FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE user_sessions
  ADD COLUMN mfa_verified_at DATETIME(3) NULL AFTER absolute_expires_at;
