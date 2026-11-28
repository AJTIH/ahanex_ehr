-- 0068_rebuild_approval_workflows.sql
-- Approval workflow v2 (plan: doc/plan/plan-approval-workflow-v2.md, owner decisions 2026-11-24).
-- What/why: the definition side is rebuilt around two kinds of workflow per document kind:
--             ORGANIZATION  every employee of ONE organization; at most one ACTIVE per (campus, document kind, organization)
--             DEPARTMENT    the employees of the departments it lists (one workflow may list several); a department is in at most one
--                           ACTIVE department workflow per (campus, document kind)
--           A department workflow beats the organization one for the same document. Versions are DRAFT / PUBLISHED / RETIRED; at most one draft and one
--           published version per workflow; a published version never changes.
--           The uniqueness rules are enforced by generated "active key" columns (NULL when not active, so inactive rows never collide).
-- Data (owner choice "delete them", 2026-11-24): the two old workflows (ids 2 and 3) and their versions, stages and approvers are deleted.
--           Requests that were still open are withdrawn first (assignments cancelled, stages closed, a CANCELLED action recorded, status
--           CANCELLED), because an open request reads its approvers from its workflow version. Request rows and their history stay; their
--           workflow_id / workflow_version_id become NULL (the workflow no longer exists).
-- Tables: approval_requests (alter: the two workflow columns become nullable); approval_stage_approvers, approval_workflow_stages,
--           approval_workflow_versions, approval_workflows (drop and create); approval_workflow_departments (create);
--           permissions, role_permissions (insert APPROVAL_WORKFLOW.PUBLISH)

-- 1. Withdraw requests that are still open (what approvalService.cancel does).
UPDATE approval_assignments a
  JOIN approval_request_stages s ON s.id = a.request_stage_id
  JOIN approval_requests r ON r.id = s.request_id
   SET a.status = 'CANCELLED'
 WHERE r.status = 'PENDING' AND a.status = 'PENDING';

UPDATE approval_request_stages s
  JOIN approval_requests r ON r.id = s.request_id
   SET s.status = 'DONE', s.closed_at = CURRENT_TIMESTAMP(3)
 WHERE r.status = 'PENDING' AND s.status IN ('ACTIVE', 'HELD');

INSERT INTO approval_actions (request_id, request_stage_id, actor_user_id, outcome, comment)
SELECT r.id, NULL, r.requested_by, 'CANCELLED', 'Withdrawn when the approval workflows were rebuilt (migration 0068). Send the document again.'
  FROM approval_requests r WHERE r.status = 'PENDING';

UPDATE approval_requests SET status = 'CANCELLED', completed_at = CURRENT_TIMESTAMP(3) WHERE status = 'PENDING';

-- 2. Detach every request from the old definitions.
ALTER TABLE approval_requests DROP FOREIGN KEY fk_approval_requests_workflows;
ALTER TABLE approval_requests DROP FOREIGN KEY fk_approval_requests_versions;
ALTER TABLE approval_requests MODIFY workflow_id BIGINT UNSIGNED NULL, MODIFY workflow_version_id BIGINT UNSIGNED NULL;
UPDATE approval_requests SET workflow_id = NULL, workflow_version_id = NULL;

-- 3. Drop the old definition tables (children first).
DROP TABLE approval_stage_approvers;
DROP TABLE approval_workflow_stages;
DROP TABLE approval_workflow_versions;
DROP TABLE approval_workflows;

-- 4. The new definition tables.
CREATE TABLE approval_workflows (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,                     -- every workflow belongs to one organization (the departments it lists are in it)
  document_type   VARCHAR(40) NOT NULL,                         -- a code of the document-kind registry (constants/document-kinds.js)
  code            VARCHAR(40) NOT NULL,                         -- permanent
  name            VARCHAR(150) NOT NULL,
  scope           ENUM('ORGANIZATION','DEPARTMENT') NOT NULL,
  description     VARCHAR(500) NULL,
  is_active       TINYINT(1) NOT NULL DEFAULT 1,
  active_org_key  VARCHAR(100) GENERATED ALWAYS AS (IF(scope = 'ORGANIZATION' AND is_active = 1, CONCAT(campus_id, '-', document_type, '-', organization_id), NULL)) STORED,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NULL,
  updated_by      BIGINT UNSIGNED NULL,
  CONSTRAINT uk_approval_workflows_code UNIQUE (campus_id, code),
  CONSTRAINT uk_approval_workflows_name UNIQUE (campus_id, document_type, name),
  CONSTRAINT uk_approval_workflows_active_org UNIQUE (active_org_key),        -- one active organization-wide workflow per organization and document kind
  CONSTRAINT fk_approval_workflows_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_approval_workflows_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id),
  INDEX idx_approval_workflows_lookup (campus_id, document_type, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The departments of a DEPARTMENT workflow. campus_id, document_type and is_active are copies of the workflow's (kept in step by the service,
-- in the workflow's transaction) so the database itself can refuse a department that is already in another active workflow of the kind.
CREATE TABLE approval_workflow_departments (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workflow_id     BIGINT UNSIGNED NOT NULL,
  department_id   BIGINT UNSIGNED NOT NULL,
  campus_id       BIGINT UNSIGNED NOT NULL,
  document_type   VARCHAR(40) NOT NULL,
  is_active       TINYINT(1) NOT NULL DEFAULT 1,
  active_dept_key VARCHAR(100) GENERATED ALWAYS AS (IF(is_active = 1, CONCAT(campus_id, '-', document_type, '-', department_id), NULL)) STORED,
  CONSTRAINT uk_approval_workflow_departments UNIQUE (workflow_id, department_id),
  CONSTRAINT uk_approval_workflow_departments_active UNIQUE (active_dept_key), -- a department is in one active workflow per document kind
  CONSTRAINT fk_approval_workflow_departments_workflows FOREIGN KEY (workflow_id) REFERENCES approval_workflows (id),
  CONSTRAINT fk_approval_workflow_departments_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  INDEX idx_approval_workflow_departments_lookup (campus_id, document_type, department_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE approval_workflow_versions (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workflow_id   BIGINT UNSIGNED NOT NULL,
  version_no    INT UNSIGNED NOT NULL,
  status        ENUM('DRAFT','PUBLISHED','RETIRED') NOT NULL DEFAULT 'DRAFT',
  note          VARCHAR(255) NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by    BIGINT UNSIGNED NULL,
  published_at  DATETIME(3) NULL,
  published_by  BIGINT UNSIGNED NULL,
  draft_key     BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'DRAFT', workflow_id, NULL)) STORED,
  published_key BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'PUBLISHED', workflow_id, NULL)) STORED,
  CONSTRAINT uk_approval_workflow_versions UNIQUE (workflow_id, version_no),
  CONSTRAINT uk_approval_workflow_versions_draft UNIQUE (draft_key),           -- at most one draft per workflow
  CONSTRAINT uk_approval_workflow_versions_published UNIQUE (published_key),   -- at most one version in force per workflow
  CONSTRAINT fk_approval_workflow_versions_workflows FOREIGN KEY (workflow_id) REFERENCES approval_workflows (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE approval_workflow_stages (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  version_id      BIGINT UNSIGNED NOT NULL,
  stage_no        INT UNSIGNED NOT NULL,
  name            VARCHAR(120) NOT NULL,
  stage_type      ENUM('APPROVAL','REVIEW','ACKNOWLEDGEMENT') NOT NULL DEFAULT 'APPROVAL',
  completion_rule ENUM('ANY','ALL','COUNT') NOT NULL DEFAULT 'ANY',
  required_count  INT UNSIGNED NULL,                           -- COUNT only: how many of the approvers must act
  due_days        INT UNSIGNED NULL,                           -- optional: the stage is overdue this many days after it opens
  CONSTRAINT uk_approval_workflow_stages UNIQUE (version_id, stage_no),
  CONSTRAINT fk_approval_workflow_stages_versions FOREIGN KEY (version_id) REFERENCES approval_workflow_versions (id),
  CONSTRAINT chk_approval_workflow_stages_count CHECK ((completion_rule = 'COUNT' AND required_count >= 1) OR (completion_rule <> 'COUNT' AND required_count IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE approval_stage_approvers (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  stage_id      BIGINT UNSIGNED NOT NULL,
  source        ENUM('DEPT_HEAD','DEPT_INCHARGE','NAMED_DEPT','ROLE','PERSON') NOT NULL,
  department_id BIGINT UNSIGNED NULL,                          -- NAMED_DEPT: HoD or incharge of this department decides
  role_id       BIGINT UNSIGNED NULL,                          -- ROLE
  user_id       BIGINT UNSIGNED NULL,                          -- PERSON
  CONSTRAINT fk_approval_stage_approvers_stages FOREIGN KEY (stage_id) REFERENCES approval_workflow_stages (id),
  CONSTRAINT fk_approval_stage_approvers_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_approval_stage_approvers_roles FOREIGN KEY (role_id) REFERENCES roles (id),
  CONSTRAINT fk_approval_stage_approvers_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT chk_approval_stage_approvers_target CHECK (
    (source IN ('DEPT_HEAD','DEPT_INCHARGE') AND department_id IS NULL AND role_id IS NULL AND user_id IS NULL)
    OR (source = 'NAMED_DEPT' AND department_id IS NOT NULL AND role_id IS NULL AND user_id IS NULL)
    OR (source = 'ROLE' AND role_id IS NOT NULL AND department_id IS NULL AND user_id IS NULL)
    OR (source = 'PERSON' AND user_id IS NOT NULL AND department_id IS NULL AND role_id IS NULL)),
  INDEX idx_approval_stage_approvers_stage (stage_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 5. A request may point at a workflow again (NULL = its workflow was deleted by this migration).
ALTER TABLE approval_requests
  ADD CONSTRAINT fk_approval_requests_workflows FOREIGN KEY (workflow_id) REFERENCES approval_workflows (id),
  ADD CONSTRAINT fk_approval_requests_versions FOREIGN KEY (workflow_version_id) REFERENCES approval_workflow_versions (id);

-- 6. Publishing is its own right.
INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('APPROVAL_WORKFLOW.PUBLISH', 'APPROVAL', 'Publish an approval workflow version (make it the version in force)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'APPROVAL_WORKFLOW.PUBLISH' WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
