-- 0033_create_approval_engine.sql
-- M3a: the shared approval engine, and documents wired to it (doc/plan/phase-1-m3a-approval-engine.md, decisions A1-A6
--      accepted 2026-11-19).
-- What/why: one way to approve a record. A workflow is data (rule 9): a definition per kind of record, versioned; a version
--           is a list of ordered steps; a request is pinned to the version it started on. Modules call the engine inside
--           their own transaction and never write these tables (rule 2).
--             workflow_definitions  one per kind of record (DOC_DOCUMENT); created by a seed/migration when a module connects
--             workflow_versions     DRAFT (editable) -> PUBLISHED (in use, never edited) -> RETIRED
--             workflow_steps        ordered steps; each is decided by a named USER or by anyone holding a ROLE
--             approval_requests     one per submission; polymorphic subject (module + type + id, no FK - rule 8)
--             approval_actions      APPEND-ONLY decision history (rule 7); step_no 0 = the submission itself
--           documents: status gains REJECTED; approved_version_no / approved_at / approved_by record the last approval, and
--           stay when a new version sends the document back to DRAFT.
--           Rights WORKFLOW.ACCESS / VIEW / MANAGE (Settings -> Workflows). The inbox needs no right: being named in a
--           step, or holding its role, is what makes someone an approver.
-- Tables: workflow_definitions, workflow_versions, workflow_steps, approval_requests, approval_actions (create);
--         documents (alter); permissions, role_permissions (insert rows)

CREATE TABLE workflow_definitions (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  code           VARCHAR(40)  NOT NULL,
  name           VARCHAR(120) NOT NULL,
  subject_module VARCHAR(30)  NOT NULL,                    -- 'doc'
  subject_type   VARCHAR(30)  NOT NULL,                    -- 'document'
  description    VARCHAR(255) NULL,
  is_active      TINYINT(1)   NOT NULL DEFAULT 1,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NULL,
  updated_by     BIGINT UNSIGNED NULL,
  CONSTRAINT uk_workflow_definitions_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_workflow_definitions_campus_subject UNIQUE (campus_id, subject_module, subject_type),
  CONSTRAINT fk_workflow_definitions_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE workflow_versions (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workflow_definition_id BIGINT UNSIGNED NOT NULL,
  version_no             INT UNSIGNED NOT NULL,
  status                 ENUM('DRAFT','PUBLISHED','RETIRED') NOT NULL DEFAULT 'DRAFT',
  published_at           DATETIME(3) NULL,
  published_by           BIGINT UNSIGNED NULL,
  created_at             DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by             BIGINT UNSIGNED NULL,
  CONSTRAINT uk_workflow_versions_number UNIQUE (workflow_definition_id, version_no),
  CONSTRAINT fk_workflow_versions_definitions FOREIGN KEY (workflow_definition_id) REFERENCES workflow_definitions (id),
  CONSTRAINT fk_workflow_versions_publisher FOREIGN KEY (published_by) REFERENCES users (id),
  INDEX idx_workflow_versions_definition_status (workflow_definition_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE workflow_steps (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workflow_version_id BIGINT UNSIGNED NOT NULL,
  step_no           INT UNSIGNED NOT NULL,                 -- 1, 2, 3 ...
  name              VARCHAR(120) NOT NULL,
  approver_type     ENUM('USER','ROLE') NOT NULL,
  approver_user_id  BIGINT UNSIGNED NULL,
  approver_role_id  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_workflow_steps_number UNIQUE (workflow_version_id, step_no),
  CONSTRAINT fk_workflow_steps_versions FOREIGN KEY (workflow_version_id) REFERENCES workflow_versions (id),
  CONSTRAINT fk_workflow_steps_users FOREIGN KEY (approver_user_id) REFERENCES users (id),
  CONSTRAINT fk_workflow_steps_roles FOREIGN KEY (approver_role_id) REFERENCES roles (id),
  CONSTRAINT chk_workflow_steps_approver CHECK (
    (approver_type = 'USER' AND approver_user_id IS NOT NULL AND approver_role_id IS NULL)
    OR (approver_type = 'ROLE' AND approver_role_id IS NOT NULL AND approver_user_id IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE approval_requests (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id           BIGINT UNSIGNED NOT NULL,
  request_no          VARCHAR(30)  NOT NULL,               -- APR-<year>-<6 digits>, from document_sequences (type APPROVAL, yearly)
  workflow_version_id BIGINT UNSIGNED NOT NULL,            -- pinned: the request finishes on the version it started on
  subject_module      VARCHAR(30)  NOT NULL,
  subject_type        VARCHAR(30)  NOT NULL,
  subject_id          BIGINT UNSIGNED NOT NULL,            -- polymorphic, no FK (rule 8); the owning module validates it
  subject_ref         VARCHAR(60)  NOT NULL,               -- snapshot for lists: the record's own number
  subject_title       VARCHAR(200) NOT NULL,
  requested_by        BIGINT UNSIGNED NOT NULL,
  status              ENUM('PENDING','APPROVED','REJECTED','RETURNED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  current_step_no     INT UNSIGNED NOT NULL DEFAULT 1,
  submitted_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  completed_at        DATETIME(3)  NULL,
  created_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_approval_requests_campus_number UNIQUE (campus_id, request_no),
  CONSTRAINT fk_approval_requests_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_approval_requests_versions FOREIGN KEY (workflow_version_id) REFERENCES workflow_versions (id),
  CONSTRAINT fk_approval_requests_requester FOREIGN KEY (requested_by) REFERENCES users (id),
  INDEX idx_approval_requests_campus_status (campus_id, status, id),
  INDEX idx_approval_requests_requester (requested_by, id),
  INDEX idx_approval_requests_subject (subject_module, subject_type, subject_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE approval_actions (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  approval_request_id BIGINT UNSIGNED NOT NULL,
  step_no             INT UNSIGNED NOT NULL,               -- 0 = the submission, otherwise the step that was decided
  action              ENUM('SUBMITTED','APPROVED','REJECTED','RETURNED','CANCELLED') NOT NULL,
  actor_user_id       BIGINT UNSIGNED NOT NULL,
  comment             VARCHAR(1000) NULL,
  created_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_approval_actions_requests FOREIGN KEY (approval_request_id) REFERENCES approval_requests (id),
  CONSTRAINT fk_approval_actions_actor FOREIGN KEY (actor_user_id) REFERENCES users (id),
  INDEX idx_approval_actions_request (approval_request_id, id),
  INDEX idx_approval_actions_actor (actor_user_id, action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE documents
  MODIFY COLUMN status ENUM('DRAFT','IN_REVIEW','APPROVED','REJECTED') NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN approved_version_no INT UNSIGNED NULL AFTER current_version_no,
  ADD COLUMN approved_at DATETIME(3) NULL AFTER approved_version_no,
  ADD COLUMN approved_by BIGINT UNSIGNED NULL AFTER approved_at,
  ADD CONSTRAINT fk_documents_approver FOREIGN KEY (approved_by) REFERENCES users (id);

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('WORKFLOW.ACCESS', 'SETTINGS', 'Open the Workflows menu'),
  ('WORKFLOW.VIEW',   'SETTINGS', 'View approval workflows and their steps'),
  ('WORKFLOW.MANAGE', 'SETTINGS', 'Change the steps of an approval workflow and publish a new version');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('WORKFLOW.ACCESS', 'WORKFLOW.VIEW', 'WORKFLOW.MANAGE')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
