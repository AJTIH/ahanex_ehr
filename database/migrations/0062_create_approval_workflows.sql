-- 0062_create_approval_workflows.sql
-- Approval workflow, slice 1 (doc/plan/design-approval-workflow.md approved 2026-11-24; plan: doc/plan/plan-approval-workflow.md, Task 1).
-- What/why: the DEFINITION side of the fresh approval engine (the old engine was removed by 0061). An administrator builds workflows by hand
--           per kind of document (employee profile, probation confirmation, contract renewal); each save is a NEW version, so a request that is
--           already running keeps the stages it started with.
--             approval_workflows         one per (campus, document kind, name). Scope: organization / department / employment category (all NULL
--                                        and is_default = 1 = the fallback for the kind). Most specific scope wins when a request is submitted.
--             approval_workflow_versions append-only: version_no 1, 2, 3 ... the newest is in force.
--             approval_workflow_stages   the ordered stages of one version: stage_type (APPROVAL / REVIEW / ACKNOWLEDGEMENT), completion_rule
--                                        (ANY / ALL / COUNT), required_count (COUNT only), due_days (optional).
--             approval_stage_approvers   who decides a stage: a source (HoD / incharge of the subject's department, HoD / incharge of a named
--                                        department, a role, a person) and the department / role / user it names.
--             rights                     APPROVAL_WORKFLOW.* and DEPARTMENT_APPROVER.ACCESS (opens the HoD / incharge page; changing a row is
--                                        still guarded by DEPARTMENT.VIEW / DEPARTMENT.EDIT), given to SUPER_ADMIN and ADMIN.
-- Tables: approval_workflows, approval_workflow_versions, approval_workflow_stages, approval_stage_approvers (create); permissions, role_permissions (insert rows)

CREATE TABLE approval_workflows (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id              BIGINT UNSIGNED NOT NULL,
  document_type          VARCHAR(40) NOT NULL,                 -- a code of the document-kind registry (constants/document-kinds.js)
  name                   VARCHAR(150) NOT NULL,
  organization_id        BIGINT UNSIGNED NULL,                 -- scope; all three NULL + is_default = 1 is the fallback for the kind
  department_id          BIGINT UNSIGNED NULL,
  employment_category_id BIGINT UNSIGNED NULL,
  is_default             TINYINT(1) NOT NULL DEFAULT 0,
  is_active              TINYINT(1) NOT NULL DEFAULT 1,
  default_key            VARCHAR(60) GENERATED ALWAYS AS (IF(is_default = 1 AND is_active = 1, CONCAT(campus_id, '-', document_type), NULL)) STORED,
  created_at             DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at             DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by             BIGINT UNSIGNED NULL,
  updated_by             BIGINT UNSIGNED NULL,
  CONSTRAINT uk_approval_workflows_name UNIQUE (campus_id, document_type, name),
  CONSTRAINT uk_approval_workflows_default UNIQUE (default_key),          -- one active default per kind and campus (NULLs do not collide)
  CONSTRAINT fk_approval_workflows_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_approval_workflows_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id),
  CONSTRAINT fk_approval_workflows_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_approval_workflows_categories FOREIGN KEY (employment_category_id) REFERENCES employment_categories (id),
  CONSTRAINT chk_approval_workflows_default_scope CHECK (is_default = 0 OR (organization_id IS NULL AND department_id IS NULL AND employment_category_id IS NULL)),
  INDEX idx_approval_workflows_lookup (campus_id, document_type, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE approval_workflow_versions (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workflow_id BIGINT UNSIGNED NOT NULL,
  version_no  INT UNSIGNED NOT NULL,
  note        VARCHAR(255) NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_approval_workflow_versions UNIQUE (workflow_id, version_no),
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

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('APPROVAL_WORKFLOW.ACCESS',  'APPROVAL', 'Open the Approval workflows menu'),
  ('APPROVAL_WORKFLOW.VIEW',    'APPROVAL', 'View approval workflows and their versions'),
  ('APPROVAL_WORKFLOW.ADD',     'APPROVAL', 'Create approval workflows'),
  ('APPROVAL_WORKFLOW.EDIT',    'APPROVAL', 'Edit (save a new version of), switch on and switch off approval workflows'),
  ('DEPARTMENT_APPROVER.ACCESS','ORG',      'Open the Department heads and incharges page');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'APPROVAL_WORKFLOW.ACCESS', 'APPROVAL_WORKFLOW.VIEW', 'APPROVAL_WORKFLOW.ADD', 'APPROVAL_WORKFLOW.EDIT', 'DEPARTMENT_APPROVER.ACCESS'
)
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

-- HR managers open the heads / incharges page (the HR_MANAGER role exists since migration 0060).
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'DEPARTMENT_APPROVER.ACCESS' WHERE r.code = 'HR_MANAGER';
