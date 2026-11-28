-- 0064_create_approval_delegations_signatures.sql
-- Approval workflow, slice 3 (doc/plan/design-approval-workflow.md; plan Tasks 10-14).
-- What/why: hand-overs while someone is away, the scanned signature of each approver, and the rights of the admin screens.
--             approval_delegations   a dated hand-over: while it is in force the delegate sees and decides the delegator's approvals. A person
--                                    delegates only their own approvals (a holder of APPROVAL_DELEGATION.EDIT may set one up for anyone).
--             approval_assignments   + via_delegation_id: the extra assignment a delegate gets beside the delegator's own. When either
--                                    decides, the other is cancelled, so one stage slot is never counted twice.
--             approval_signatures    one active signature image per person (a file of the shared file engine, purpose APPROVAL_SIGNATURE);
--                                    a replacement is a new row and the old one is switched off.
--             rights                 APPROVAL_DELEGATION.* (ACCESS / VIEW / ADD to every role: own hand-overs; EDIT to the admin roles),
--                                    APPROVAL_REASSIGN.*, APPROVAL_EXECUTION.*, APPROVAL_SIGNATURE.*, APPROVAL_DASHBOARD.* (admin roles).
-- Tables: approval_delegations, approval_signatures (create); approval_assignments (ADD COLUMN); permissions, role_permissions (insert rows)

CREATE TABLE approval_delegations (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id         BIGINT UNSIGNED NOT NULL,
  delegator_user_id BIGINT UNSIGNED NOT NULL,
  delegate_user_id  BIGINT UNSIGNED NOT NULL,
  from_date         DATE NOT NULL,
  to_date           DATE NOT NULL,
  reason            VARCHAR(200) NULL,
  is_active         TINYINT(1) NOT NULL DEFAULT 1,                 -- 0 = ended early or entered by mistake (history is kept)
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by        BIGINT UNSIGNED NULL,
  CONSTRAINT fk_approval_delegations_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_approval_delegations_delegator FOREIGN KEY (delegator_user_id) REFERENCES users (id),
  CONSTRAINT fk_approval_delegations_delegate FOREIGN KEY (delegate_user_id) REFERENCES users (id),
  CONSTRAINT chk_approval_delegations_dates CHECK (to_date >= from_date),
  CONSTRAINT chk_approval_delegations_self CHECK (delegator_user_id <> delegate_user_id),
  INDEX idx_approval_delegations_delegator (delegator_user_id, is_active, from_date, to_date),
  INDEX idx_approval_delegations_delegate (delegate_user_id, is_active, from_date, to_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE approval_assignments
  ADD COLUMN via_delegation_id BIGINT UNSIGNED NULL AFTER user_id,
  ADD CONSTRAINT fk_approval_assignments_delegations FOREIGN KEY (via_delegation_id) REFERENCES approval_delegations (id);

CREATE TABLE approval_signatures (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  user_id        BIGINT UNSIGNED NOT NULL,
  stored_file_id BIGINT UNSIGNED NOT NULL,
  is_active      TINYINT(1) NOT NULL DEFAULT 1,
  active_key     VARCHAR(40) GENERATED ALWAYS AS (IF(is_active = 1, CONCAT(campus_id, ':', user_id), NULL)) STORED,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NULL,
  CONSTRAINT uk_approval_signatures_active UNIQUE (active_key),     -- one active signature per person and campus
  CONSTRAINT fk_approval_signatures_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_approval_signatures_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_approval_signatures_files FOREIGN KEY (stored_file_id) REFERENCES stored_files (id),
  INDEX idx_approval_signatures_user (user_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('APPROVAL_DELEGATION.ACCESS', 'APPROVAL', 'Open the Approval delegations menu'),
  ('APPROVAL_DELEGATION.VIEW',   'APPROVAL', 'View the user''s own approval delegations'),
  ('APPROVAL_DELEGATION.ADD',    'APPROVAL', 'Hand the user''s own approvals to someone else for a period'),
  ('APPROVAL_DELEGATION.EDIT',   'APPROVAL', 'View, create and end approval delegations of any user'),
  ('APPROVAL_REASSIGN.ACCESS',   'APPROVAL', 'Open the Approvals needing an approver menu'),
  ('APPROVAL_REASSIGN.VIEW',     'APPROVAL', 'View requests held because nobody could approve a stage'),
  ('APPROVAL_REASSIGN.EDIT',     'APPROVAL', 'Name the approvers of a held stage'),
  ('APPROVAL_EXECUTION.ACCESS',  'APPROVAL', 'Open the Approval failures menu'),
  ('APPROVAL_EXECUTION.VIEW',    'APPROVAL', 'View approved documents whose action did not finish'),
  ('APPROVAL_EXECUTION.EDIT',    'APPROVAL', 'Run a failed approved action again'),
  ('APPROVAL_SIGNATURE.ACCESS',  'APPROVAL', 'Open the Approval signatures menu'),
  ('APPROVAL_SIGNATURE.VIEW',    'APPROVAL', 'View the approvers'' signature images'),
  ('APPROVAL_SIGNATURE.EDIT',    'APPROVAL', 'Upload and replace an approver''s signature'),
  ('APPROVAL_DASHBOARD.ACCESS',  'APPROVAL', 'Open the Approval dashboard menu'),
  ('APPROVAL_DASHBOARD.VIEW',    'APPROVAL', 'View the approval dashboard');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code LIKE 'APPROVAL\_%' AND p.code NOT IN ('APPROVAL_WORKFLOW.ACCESS','APPROVAL_WORKFLOW.VIEW','APPROVAL_WORKFLOW.ADD','APPROVAL_WORKFLOW.EDIT','APPROVAL_INBOX.ACCESS')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

-- Every role may hand over its own approvals.
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN ('APPROVAL_DELEGATION.ACCESS', 'APPROVAL_DELEGATION.VIEW', 'APPROVAL_DELEGATION.ADD');
