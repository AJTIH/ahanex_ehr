-- 0013_add_user_mfa_required.sql
-- What/why: lets an administrator require the two-factor step (authenticator app) for one specific user when
--           creating the account, on top of the role-based rule (MFA_REQUIRED_ROLES) and "already enrolled".
--           Defaults to 0, so every existing account behaves exactly as before. Read by mfaStatus() at sign-in
--           and on every request. Approved by the product owner on 2026-10-27 (Add user form).
-- Tables: users (ADD COLUMN, NOT NULL DEFAULT 0)

ALTER TABLE users
  ADD COLUMN mfa_required TINYINT(1) NOT NULL DEFAULT 0 AFTER must_change_password;
