-- 0063_create_approval_runtime.sql
-- Approval workflow, slice 2 (doc/plan/design-approval-workflow.md; plan Task 6).
-- What/why: the RUNNING side of the approval engine - a request for one document (probation confirmation, contract renewal, employee profile),
--           its stages copied from the workflow version it started with, who must act, what they decided, and what happened once approved.
--             approval_requests         one per submitted document. subject_* = what it is about (no FK: the service checks the record and the
--                                       actor's right; the three kinds are all about an employee term, so the employee's department / organization
--                                       are copied here for scope and display). payload = the non-sensitive parameters the "on approved"
--                                       action needs (e.g. the confirmation date). One PENDING request per document at a time.
--             approval_request_stages   the stages of the version the request started with (a later edit of the workflow never changes them).
--                                       HELD = nobody (or too few) were found; an administrator names the approvers.
--             approval_assignments      one row per person who must act on an ACTIVE stage; CANCELLED when the stage closed without them.
--             approval_actions          append-only history: submitted, approved, rejected, returned, reviewed, acknowledged, assigned, cancelled.
--             approval_executions       what happened once a request was approved: the kind's action ran DONE, or FAILED (retry on its screen).
--             rights                    APPROVAL_INBOX.ACCESS to every role (an approver is anyone a workflow names). Submitting needs the
--                                       document's own right (HR.PROBATION.EDIT, HR.RENEWAL.EDIT, HR.EMPLOYEE.EDIT), so there is no separate submit right.
-- Tables: approval_requests, approval_request_stages, approval_assignments, approval_actions, approval_executions (create); permissions, role_permissions (insert rows)

CREATE TABLE approval_requests (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id               BIGINT UNSIGNED NOT NULL,
  request_no              BIGINT UNSIGNED NOT NULL,                 -- from document_sequences (document type APPROVAL_REQUEST)
  document_type           VARCHAR(40) NOT NULL,
  subject_type            VARCHAR(30) NOT NULL,                     -- 'employee' (an employee term)
  subject_id              BIGINT UNSIGNED NOT NULL,
  subject_summary         VARCHAR(200) NOT NULL,                    -- e.g. "Emp No 1204 - Asha K" (no sensitive value)
  subject_employee_id     BIGINT UNSIGNED NULL,                     -- the employee term the document is about (never approves their own)
  subject_department_id   BIGINT UNSIGNED NULL,
  subject_organization_id BIGINT UNSIGNED NULL,
  workflow_id             BIGINT UNSIGNED NOT NULL,
  workflow_version_id     BIGINT UNSIGNED NOT NULL,
  status                  ENUM('PENDING','APPROVED','REJECTED','RETURNED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  current_stage_no        INT UNSIGNED NULL,
  payload                 JSON NULL,
  requested_by            BIGINT UNSIGNED NOT NULL,
  requested_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  completed_at            DATETIME(3) NULL,
  open_key                VARCHAR(80) GENERATED ALWAYS AS (IF(status = 'PENDING', CONCAT(campus_id, ':', document_type, ':', subject_id), NULL)) STORED,
  CONSTRAINT uk_approval_requests_number UNIQUE (campus_id, request_no),
  CONSTRAINT uk_approval_requests_open UNIQUE (open_key),            -- one open request per document
  CONSTRAINT fk_approval_requests_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_approval_requests_workflows FOREIGN KEY (workflow_id) REFERENCES approval_workflows (id),
  CONSTRAINT fk_approval_requests_versions FOREIGN KEY (workflow_version_id) REFERENCES approval_workflow_versions (id),
  CONSTRAINT fk_approval_requests_requested_by FOREIGN KEY (requested_by) REFERENCES users (id),
  INDEX idx_approval_requests_subject (document_type, subject_id),
  INDEX idx_approval_requests_status (campus_id, status, requested_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE approval_request_stages (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_id      BIGINT UNSIGNED NOT NULL,
  stage_no        INT UNSIGNED NOT NULL,
  name            VARCHAR(120) NOT NULL,
  stage_type      ENUM('APPROVAL','REVIEW','ACKNOWLEDGEMENT') NOT NULL,
  completion_rule ENUM('ANY','ALL','COUNT') NOT NULL,
  required_count  INT UNSIGNED NULL,
  due_days        INT UNSIGNED NULL,
  status          ENUM('WAITING','ACTIVE','DONE','HELD') NOT NULL DEFAULT 'WAITING',
  needed_count    INT UNSIGNED NULL,                           -- how many forward decisions close the stage, fixed when it opens
  held_reason     VARCHAR(255) NULL,
  opened_at       DATETIME(3) NULL,
  due_at          DATETIME(3) NULL,
  closed_at       DATETIME(3) NULL,
  CONSTRAINT uk_approval_request_stages UNIQUE (request_id, stage_no),
  CONSTRAINT fk_approval_request_stages_requests FOREIGN KEY (request_id) REFERENCES approval_requests (id),
  INDEX idx_approval_request_stages_status (status, due_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE approval_assignments (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_stage_id BIGINT UNSIGNED NOT NULL,
  user_id          BIGINT UNSIGNED NOT NULL,
  status           ENUM('PENDING','DECIDED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  decided_at       DATETIME(3) NULL,
  CONSTRAINT uk_approval_assignments UNIQUE (request_stage_id, user_id),
  CONSTRAINT fk_approval_assignments_stages FOREIGN KEY (request_stage_id) REFERENCES approval_request_stages (id),
  CONSTRAINT fk_approval_assignments_users FOREIGN KEY (user_id) REFERENCES users (id),
  INDEX idx_approval_assignments_inbox (user_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE approval_actions (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_id       BIGINT UNSIGNED NOT NULL,
  request_stage_id BIGINT UNSIGNED NULL,
  actor_user_id    BIGINT UNSIGNED NOT NULL,
  outcome          ENUM('SUBMITTED','APPROVED','REJECTED','RETURNED','REVIEWED','ACKNOWLEDGED','ASSIGNED','CANCELLED') NOT NULL,
  comment          VARCHAR(500) NULL,
  acted_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_approval_actions_requests FOREIGN KEY (request_id) REFERENCES approval_requests (id),
  CONSTRAINT fk_approval_actions_stages FOREIGN KEY (request_stage_id) REFERENCES approval_request_stages (id),
  CONSTRAINT fk_approval_actions_users FOREIGN KEY (actor_user_id) REFERENCES users (id),
  INDEX idx_approval_actions_request (request_id, acted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE approval_executions (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_id  BIGINT UNSIGNED NOT NULL,
  status      ENUM('PENDING','DONE','FAILED') NOT NULL DEFAULT 'PENDING',
  attempts    INT UNSIGNED NOT NULL DEFAULT 0,
  last_error  VARCHAR(500) NULL,                               -- a message, never a stack trace or SQL
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  finished_at DATETIME(3) NULL,
  CONSTRAINT uk_approval_executions_request UNIQUE (request_id),
  CONSTRAINT fk_approval_executions_requests FOREIGN KEY (request_id) REFERENCES approval_requests (id),
  INDEX idx_approval_executions_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('APPROVAL_INBOX.ACCESS', 'APPROVAL', 'Open the Approvals inbox (the requests waiting for the user)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'APPROVAL_INBOX.ACCESS';
