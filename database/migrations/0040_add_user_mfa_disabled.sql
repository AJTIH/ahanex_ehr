-- 0040_add_user_mfa_disabled.sql
-- What/why: a per-user "Disable two-factor" switch, set only by a Super Administrator / Administrator on the Add user
--           and Edit user forms. A user with it on is never asked for a second factor at sign-in, whatever their
--           role, "Require two-factor", SMS OTP or enrolled authenticator say. Defaults to 0, so every existing
--           account behaves exactly as before. Read by mfaStatus() at sign-in and on every request.
--           It replaces the application-wide sign-in two-factor mode (Settings -> Security: Off / Required roles
--           only / Everyone), which is removed: its stored value is deleted here and no longer read.
--           Requested and approved by the product owner on 2026-11-20.
-- Tables: users (ADD COLUMN, NOT NULL DEFAULT 0); app_settings (DELETE the auth.mfa_mode row);
--         permissions (description of SECURITY.MANAGE only)

ALTER TABLE users
  ADD COLUMN mfa_disabled TINYINT(1) NOT NULL DEFAULT 0 AFTER mfa_required;

DELETE FROM app_settings WHERE setting_key = 'auth.mfa_mode';

UPDATE permissions
   SET description = 'Change the Document unlock time'
 WHERE code = 'SECURITY.MANAGE';
