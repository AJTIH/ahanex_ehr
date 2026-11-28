-- 0003_create_auth_tables.sql
-- What/why: server-side sessions, single-use password-reset tokens and DB-backed rate limiting.
--           Only SHA-256 hashes of tokens / identifiers are stored — never raw values.
-- Tables: user_sessions, password_reset_tokens, rate_limits

CREATE TABLE user_sessions (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id             BIGINT UNSIGNED NOT NULL,
  token_hash          CHAR(64) NOT NULL,               -- SHA-256 of the cookie token
  active_campus_id     BIGINT UNSIGNED NULL,
  ip_address          VARCHAR(45) NULL,
  user_agent          VARCHAR(255) NULL,
  created_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  idle_expires_at     DATETIME(3) NOT NULL,
  absolute_expires_at DATETIME(3) NOT NULL,
  revoked_at          DATETIME(3) NULL,
  revoked_reason      VARCHAR(30) NULL,                -- LOGOUT, PASSWORD_CHANGE, PASSWORD_RESET, ADMIN, EXPIRED
  CONSTRAINT uk_user_sessions_token_hash UNIQUE (token_hash),
  INDEX idx_user_sessions_user_revoked (user_id, revoked_at),
  CONSTRAINT fk_user_sessions_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_user_sessions_campuses FOREIGN KEY (active_campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE password_reset_tokens (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id       BIGINT UNSIGNED NOT NULL,
  token_hash    CHAR(64) NOT NULL,
  expires_at    DATETIME(3) NOT NULL,
  used_at       DATETIME(3) NULL,
  requested_ip  VARCHAR(45) NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_password_reset_tokens_token_hash UNIQUE (token_hash),
  INDEX idx_password_reset_tokens_user (user_id),
  CONSTRAINT fk_password_reset_tokens_users FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE rate_limits (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  scope         VARCHAR(40) NOT NULL,                  -- LOGIN_IP, LOGIN_USER, RESET_IP, RESET_EMAIL, ...
  key_hash      CHAR(64) NOT NULL,                     -- hashed identifier, never raw email/IP
  window_start  DATETIME(3) NOT NULL,
  hit_count     INT UNSIGNED NOT NULL DEFAULT 0,
  blocked_until DATETIME(3) NULL,
  CONSTRAINT uk_rate_limits_scope_key UNIQUE (scope, key_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
