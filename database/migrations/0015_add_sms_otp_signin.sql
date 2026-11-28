-- 0015_add_sms_otp_signin.sql
-- What/why: SMS one-time-password (OTP) as a second sign-in factor, switched on per user by an administrator
--           ("Allow OTP sign-in" on the user form). users.mobile is the number the code is sent to (10-digit
--           Indian mobile) and users.otp_enabled is the administrator's switch; both default so every existing
--           account behaves exactly as before. user_otp_challenges holds each code that was sent: only a keyed
--           hash of the 6-digit code is stored, bound to the half-signed-in session it was sent for, with an
--           expiry, an attempt counter and a used marker (single use). Rows are never updated except to count an
--           attempt or mark use. Requested by the product owner on 2026-10-27.
-- Tables: users (ADD COLUMN mobile, otp_enabled), user_otp_challenges (new)

ALTER TABLE users
  ADD COLUMN mobile VARCHAR(15) NULL AFTER email,
  ADD COLUMN otp_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER mfa_required;

CREATE TABLE user_otp_challenges (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    BIGINT UNSIGNED NOT NULL,
  session_id BIGINT UNSIGNED NOT NULL,
  code_hash  CHAR(64) NOT NULL,                       -- keyed HMAC of the code; never the code itself
  expires_at DATETIME(3) NOT NULL,
  attempts   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  used_at    DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_user_otp_challenges_session (session_id, created_at),
  INDEX idx_user_otp_challenges_user (user_id, created_at),
  CONSTRAINT fk_user_otp_challenges_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_user_otp_challenges_sessions FOREIGN KEY (session_id) REFERENCES user_sessions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
