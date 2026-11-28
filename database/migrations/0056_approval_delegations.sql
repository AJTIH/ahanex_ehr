-- 0056_approval_delegations.sql
-- Approval engine v2, slice AW3: delegations (doc/plan/design-approval-engine-v2.md §2 "Migration 0055_approval_delegations" - the
-- design's number; the real number is 0056 because 0055 is the AW2b reference alignment - §7 Delegation, owner decision OQ10;
-- doc/plan/approval-reference-gap.md R9).
-- BEFORE APPLYING: 0054 and 0055 are applied; take a database BACKUP; run the read-only database/ops/preflight-0056.sql (every
--           count as stated there). Afterwards run database/ops/verify-0056.sql. The new build reads approval_delegations: deploy it
--           only after this migration. The old build ignores the table, so this migration may run before the deploy.
--           Runbook: doc/plan/runbook-approval-engine-v2-0054.md, section "0056". Not re-runnable after a partial failure (CREATE TABLE);
--           the INSERT IGNORE rights are safe to repeat.
-- What/why:
--   approval_delegations  A user hands their approvals to another user for a date range, optionally for one module (subject_module,
--                         NULL = every module). Decision-time, not copied: no assignment row is created; while the row is ACTIVE and
--                         now is in [starts_at, ends_at) and the module matches, the delegate may decide the delegator's OPEN
--                         assignments and the action row records acting_for_user_id = the delegator (column from 0054). One hop only:
--                         only assignments held by the delegator directly. The screen chooses whole campus days (Asia/Kolkata):
--                         starts_at = the start of the first day, ends_at = the start of the day after the last day (exclusive), both
--                         stored as UTC. Revoked or ended rows are kept (never deleted); created_by records an administrator who
--                         created it on someone's behalf. The service refuses a second ACTIVE delegation of the same delegator that
--                         overlaps in time and module (NULL overlaps every module), under a lock on the delegator.
--   rights                WORKFLOW.DELEGATION.MANAGE (create / revoke a delegation for anyone; own delegations need no right) to
--                         SUPER_ADMIN and ADMIN.
-- Tables: approval_delegations (create); permissions, role_permissions (insert rows)

-- 1. Delegations.
CREATE TABLE approval_delegations (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id         BIGINT UNSIGNED NOT NULL,
  delegator_user_id BIGINT UNSIGNED NOT NULL,                -- whose approvals are handed over
  delegate_user_id  BIGINT UNSIGNED NOT NULL,                -- who may decide them meanwhile
  subject_module    VARCHAR(30) NULL,                        -- e.g. 'doc', or NULL = every module
  starts_at         DATETIME(3) NOT NULL,                    -- UTC, the start of the first campus day
  ends_at           DATETIME(3) NOT NULL,                    -- UTC, exclusive: the start of the day after the last campus day
  reason            VARCHAR(300) NULL,
  status            ENUM('ACTIVE','REVOKED') NOT NULL DEFAULT 'ACTIVE',  -- "ended" = ACTIVE and ends_at <= now (computed on read)
  revoked_at        DATETIME(3) NULL,
  revoked_by        BIGINT UNSIGNED NULL,
  revoke_reason     VARCHAR(300) NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by        BIGINT UNSIGNED NOT NULL,                -- the delegator, or the administrator who created it for them
  CONSTRAINT fk_approval_delegations_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_approval_delegations_delegator FOREIGN KEY (delegator_user_id) REFERENCES users (id),
  CONSTRAINT fk_approval_delegations_delegate FOREIGN KEY (delegate_user_id) REFERENCES users (id),
  CONSTRAINT fk_approval_delegations_revoked_by FOREIGN KEY (revoked_by) REFERENCES users (id),
  CONSTRAINT fk_approval_delegations_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_approval_delegations_not_self CHECK (delegator_user_id <> delegate_user_id),
  CONSTRAINT chk_approval_delegations_dates CHECK (ends_at > starts_at),
  CONSTRAINT chk_approval_delegations_revoked CHECK ((status = 'REVOKED') = (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)),
  INDEX idx_approval_delegations_delegate (delegate_user_id, status, starts_at, ends_at),
  INDEX idx_approval_delegations_delegator (delegator_user_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. Rights: delegations for anyone (campus-wide). Own delegations need no right.
INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('WORKFLOW.DELEGATION.MANAGE', 'APPROVALS', 'Create or revoke an approval delegation for anyone (your own need no right)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code = 'WORKFLOW.DELEGATION.MANAGE'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
