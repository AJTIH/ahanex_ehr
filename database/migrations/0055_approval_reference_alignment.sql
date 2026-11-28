-- 0055_approval_reference_alignment.sql
-- Approval engine v2, slice AW2b: reference alignment and department approvers (doc/plan/design-approval-engine-v2.md
-- "Owner decisions 2026-11-23" OQ14-OQ16; doc/plan/approval-reference-gap.md §4.3 and §5 items 1, 2, 3, 6, 8).
-- BEFORE APPLYING: stop the app and the worker, take a database BACKUP, do a DRY RUN on a copy first, run the read-only
--           database/ops/preflight-0055.sql and resolve every non-zero count, and create the baseline copy _pre0055_steps (runbook).
--           This file is NOT re-runnable after a partial failure: MySQL DDL is not transactional, a second run fails on the
--           CREATE TABLE / DROP CHECK statements already applied, and migrate.js records the file only when every statement succeeded.
--           A partial failure therefore means RESTORING THE BACKUP. Afterwards run database/ops/verify-0055.sql (compares every step
--           with the baseline), deploy the new build, then start the app: the old code must never run against approver_type = 'RULES'.
--           Runbook: doc/plan/runbook-approval-engine-v2-0054.md, section "0055".
-- What/why:
--   workflow_step_approvers  "Who approves" - 1..10 approver rows per step (the reference's approver rules). The step's approvers are
--                            the UNION of its rows; a REQUIRED row that finds nobody (after its own fallback) holds the step, which then
--                            follows "Mandatory step" (when_no_approver BLOCK = mandatory, SKIP = not mandatory). Each row has a
--                            source and its target, and an "If nobody is found" fallback: NONE, BLOCK (stop), ROLE / USER (try a role /
--                            a person), PARENT / NEAREST (walk up the department tree - the former head_fallback).
--                            Sources: USER, ROLE (campus-wide holders), DEPARTMENT_HEAD and DEPARTMENT_INCHARGE (the record's
--                            department, via department_approvers), DEPARTMENT_ROLE (role held for the department / organization),
--                            DYNAMIC (a list the module offers), DEPARTMENT_OF (the head of one chosen department).
--                            DESIGNATION is NOT added: CHAMS has no link from a login user to an employee's designation yet.
--   department_approvers     OQ14: dated HEAD / INCHARGE per department; a named person OR "the HEAD of another department" (one hop,
--                            no chains - the service refuses a chain or a loop); several incharges may be in force. Ended
--                            (effective_to) or switched off (is_active = 0), never deleted.
--   workflow_steps           + step_code (letters and digits, unique in the version), step_kind (APPROVAL / REVIEW / ACKNOWLEDGE - a
--                            label: all three are decided like an approval), time_limit_hours (NULL = no limit). approver_type gains
--                            'RULES' = "see workflow_step_approvers" (every step after this migration); the single-source columns are
--                            legacy (kept for history, NULL on RULES steps). Every existing step gets one approver row (backfill) and
--                            becomes RULES, so every published workflow keeps working unchanged.
--   approval_request_steps   approver_type ENUM widened the same way (the copy of the step's type).
--   approval_assignments     + due_at (step activated_at + its time limit; NULL = no limit): the Overdue tab and, later, AW4's reminders.
-- Tables: workflow_step_approvers, department_approvers (create); workflow_steps, approval_request_steps, approval_assignments (alter)

-- 1. Department approvers (OQ14).
CREATE TABLE department_approvers (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  department_id        BIGINT UNSIGNED NOT NULL,
  approver_kind        ENUM('HEAD','INCHARGE') NOT NULL,
  user_id              BIGINT UNSIGNED NULL,                 -- a named person, OR
  source_department_id BIGINT UNSIGNED NULL,                 -- "the HEAD of this other department" (one hop)
  effective_from       DATE NOT NULL,
  effective_to         DATE NULL,                            -- NULL = open-ended
  is_active            TINYINT(1) NOT NULL DEFAULT 1,        -- 0 = entered by mistake (switched off); history is kept
  note                 VARCHAR(200) NULL,
  created_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by           BIGINT UNSIGNED NULL,
  updated_by           BIGINT UNSIGNED NULL,
  CONSTRAINT fk_department_approvers_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_department_approvers_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_department_approvers_source FOREIGN KEY (source_department_id) REFERENCES departments (id),
  CONSTRAINT chk_department_approvers_target CHECK ((user_id IS NULL) <> (source_department_id IS NULL)),
  CONSTRAINT chk_department_approvers_not_self CHECK (source_department_id IS NULL OR source_department_id <> department_id),
  CONSTRAINT chk_department_approvers_dates CHECK (effective_to IS NULL OR effective_to >= effective_from),
  INDEX idx_department_approvers_lookup (department_id, approver_kind, is_active, effective_from),
  INDEX idx_department_approvers_source (source_department_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. "Who approves": the approver rows of a step.
CREATE TABLE workflow_step_approvers (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workflow_step_id BIGINT UNSIGNED NOT NULL,
  rule_no          TINYINT UNSIGNED NOT NULL,                -- 1..10, the order shown
  source           ENUM('USER','ROLE','DEPARTMENT_HEAD','DEPARTMENT_INCHARGE','DEPARTMENT_ROLE','DYNAMIC','DEPARTMENT_OF') NOT NULL,
  user_id          BIGINT UNSIGNED NULL,                     -- USER
  role_id          BIGINT UNSIGNED NULL,                     -- ROLE, DEPARTMENT_ROLE
  department_id    BIGINT UNSIGNED NULL,                     -- DEPARTMENT_OF: the chosen department
  approver_key     VARCHAR(60) NULL,                         -- DYNAMIC
  is_required      TINYINT(1) NOT NULL DEFAULT 1,            -- the step is held if this finds nobody
  fallback         ENUM('NONE','BLOCK','ROLE','USER','PARENT','NEAREST') NOT NULL DEFAULT 'NONE',
  fallback_role_id BIGINT UNSIGNED NULL,
  fallback_user_id BIGINT UNSIGNED NULL,
  CONSTRAINT uk_workflow_step_approvers_rule UNIQUE (workflow_step_id, rule_no),
  CONSTRAINT fk_workflow_step_approvers_steps FOREIGN KEY (workflow_step_id) REFERENCES workflow_steps (id),
  CONSTRAINT fk_workflow_step_approvers_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_workflow_step_approvers_roles FOREIGN KEY (role_id) REFERENCES roles (id),
  CONSTRAINT fk_workflow_step_approvers_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_workflow_step_approvers_fallback_role FOREIGN KEY (fallback_role_id) REFERENCES roles (id),
  CONSTRAINT fk_workflow_step_approvers_fallback_user FOREIGN KEY (fallback_user_id) REFERENCES users (id),
  CONSTRAINT chk_workflow_step_approvers_rule_no CHECK (rule_no BETWEEN 1 AND 10),
  CONSTRAINT chk_workflow_step_approvers_target CHECK (
    (source = 'USER' AND user_id IS NOT NULL AND role_id IS NULL AND department_id IS NULL AND approver_key IS NULL)
    OR (source IN ('ROLE','DEPARTMENT_ROLE') AND role_id IS NOT NULL AND user_id IS NULL AND department_id IS NULL AND approver_key IS NULL)
    OR (source = 'DEPARTMENT_OF' AND department_id IS NOT NULL AND user_id IS NULL AND role_id IS NULL AND approver_key IS NULL)
    OR (source = 'DYNAMIC' AND approver_key IS NOT NULL AND user_id IS NULL AND role_id IS NULL AND department_id IS NULL)
    OR (source IN ('DEPARTMENT_HEAD','DEPARTMENT_INCHARGE') AND user_id IS NULL AND role_id IS NULL AND department_id IS NULL AND approver_key IS NULL)
  ),
  CONSTRAINT chk_workflow_step_approvers_fallback CHECK (
    (fallback = 'ROLE' AND fallback_role_id IS NOT NULL AND fallback_user_id IS NULL)
    OR (fallback = 'USER' AND fallback_user_id IS NOT NULL AND fallback_role_id IS NULL)
    OR (fallback IN ('NONE','BLOCK','PARENT','NEAREST') AND fallback_role_id IS NULL AND fallback_user_id IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3. Steps: code, kind, time limit; the RULES type. The old check names the old ENUM, so it goes first.
ALTER TABLE workflow_steps DROP CHECK chk_workflow_steps_approver_v2;

ALTER TABLE workflow_steps
  MODIFY COLUMN approver_type ENUM('USER','ROLE','DEPARTMENT_HEAD','DEPARTMENT_ROLE','DYNAMIC','RULES') NOT NULL,
  ADD COLUMN step_code        VARCHAR(20) NULL AFTER name,
  ADD COLUMN step_kind        ENUM('APPROVAL','REVIEW','ACKNOWLEDGE') NOT NULL DEFAULT 'APPROVAL' AFTER step_code,
  ADD COLUMN time_limit_hours SMALLINT UNSIGNED NULL AFTER skip_when_only_excluded;

-- 4. Backfill: one approver row per existing step, from its single-source columns (head_fallback becomes the row's fallback).
--    Not required: a single row that finds nobody behaves exactly as before (the step's when_no_approver decides). Only steps
--    without rows. skip_when_only_excluded of existing steps is NOT changed (OQ16's default applies to new steps only).
INSERT INTO workflow_step_approvers (workflow_step_id, rule_no, source, user_id, role_id, approver_key, is_required, fallback)
SELECT s.id, 1, s.approver_type,
       IF(s.approver_type = 'USER', s.approver_user_id, NULL),
       IF(s.approver_type IN ('ROLE','DEPARTMENT_ROLE'), s.approver_role_id, NULL),
       IF(s.approver_type = 'DYNAMIC', s.approver_key, NULL),
       0,
       IF(s.approver_type IN ('DEPARTMENT_HEAD','DEPARTMENT_ROLE'), s.head_fallback, 'NONE')
  FROM workflow_steps s
 WHERE s.approver_type <> 'RULES'
   AND NOT EXISTS (SELECT 1 FROM workflow_step_approvers x WHERE x.workflow_step_id = s.id);

UPDATE workflow_steps
   SET approver_type = 'RULES', approver_user_id = NULL, approver_role_id = NULL, approver_key = NULL, head_fallback = 'NONE'
 WHERE approver_type <> 'RULES'
   AND EXISTS (SELECT 1 FROM workflow_step_approvers x WHERE x.workflow_step_id = workflow_steps.id);

UPDATE workflow_steps SET step_code = CONCAT('S', step_no) WHERE step_code IS NULL;

ALTER TABLE workflow_steps
  MODIFY COLUMN step_code VARCHAR(20) NOT NULL,
  ADD CONSTRAINT uk_workflow_steps_code UNIQUE (workflow_version_id, step_code),
  ADD CONSTRAINT chk_workflow_steps_approver_v3 CHECK (
    (approver_type = 'RULES' AND approver_user_id IS NULL AND approver_role_id IS NULL AND approver_key IS NULL)
    OR (approver_type = 'USER' AND approver_user_id IS NOT NULL AND approver_role_id IS NULL AND approver_key IS NULL)
    OR (approver_type IN ('ROLE','DEPARTMENT_ROLE') AND approver_role_id IS NOT NULL AND approver_user_id IS NULL AND approver_key IS NULL)
    OR (approver_type = 'DYNAMIC' AND approver_key IS NOT NULL AND approver_user_id IS NULL AND approver_role_id IS NULL)
    OR (approver_type = 'DEPARTMENT_HEAD' AND approver_user_id IS NULL AND approver_role_id IS NULL AND approver_key IS NULL)
  ),
  ADD CONSTRAINT chk_workflow_steps_time_limit CHECK (time_limit_hours IS NULL OR time_limit_hours BETWEEN 1 AND 8760);

-- 5. The request's copy of the step type.
ALTER TABLE approval_request_steps
  MODIFY COLUMN approver_type ENUM('USER','ROLE','DEPARTMENT_HEAD','DEPARTMENT_ROLE','DYNAMIC','RULES') NOT NULL;

-- 6. Due dates (NULL = no time limit; every existing assignment has none).
ALTER TABLE approval_assignments
  ADD COLUMN due_at DATETIME(3) NULL AFTER assigned_at,
  ADD INDEX idx_approval_assignments_due (status, due_at),
  ADD INDEX idx_approval_assignments_user_due (user_id, status, due_at);
