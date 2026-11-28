-- 0034_create_app_settings.sql
-- What/why: application-wide settings an administrator changes from Settings -> Security instead of .env:
--           auth.mfa_mode (OFF | ROLES | EVERYONE: who must pass two-factor at sign-in; default ROLES = today's
--           behaviour) and doc.unlock_minutes (how long one OTP keeps the Document module open; default 15).
--           Also adds the rights SECURITY.ACCESS / SECURITY.MANAGE (Settings -> Security) and
--           DOC.RIGHTS.ACCESS / DOC.RIGHTS.MANAGE (Doc -> user rights and grants, used by the Document
--           step-up security work). Super Administrator and Administrator get them; nobody else.
--           Requested by the product owner on 2026-11-19.
-- Tables: app_settings (new), permissions (insert rows), role_permissions (insert rows)

CREATE TABLE app_settings (
  setting_key   VARCHAR(80)  NOT NULL PRIMARY KEY,
  setting_value VARCHAR(255) NOT NULL,
  updated_by    BIGINT UNSIGNED NULL,
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_app_settings_users FOREIGN KEY (updated_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('SECURITY.ACCESS', 'SETTINGS', 'Open the Security menu'),
  ('SECURITY.MANAGE', 'SETTINGS', 'Change the sign-in two-factor mode and the Document unlock time'),
  ('DOC.RIGHTS.ACCESS', 'DOC', 'Open the Document rights menu'),
  ('DOC.RIGHTS.MANAGE', 'DOC', 'Set each user''s view, print, download and send rights and grant one-time or time-limited access to secure documents');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('SECURITY.ACCESS', 'SECURITY.MANAGE', 'DOC.RIGHTS.ACCESS', 'DOC.RIGHTS.MANAGE')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
