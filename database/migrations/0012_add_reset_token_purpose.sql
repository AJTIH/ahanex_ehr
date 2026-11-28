-- 0012_add_reset_token_purpose.sql
-- What/why: an administrator can now issue a set-password link (emailed to the user, or handed over by the
--           administrator for someone without a mailbox). Such an INVITE link lives longer than the
--           self-service RESET link and is audited differently, so each token records its purpose.
--           Existing rows are RESET. The token is still single-use and stored only as a SHA-256 hash.
--           Approved by the product owner on 2026-10-26.
-- Tables: password_reset_tokens (ADD COLUMN, defaulted)

ALTER TABLE password_reset_tokens
  ADD COLUMN purpose ENUM('RESET', 'INVITE') NOT NULL DEFAULT 'RESET' AFTER token_hash;
