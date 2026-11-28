-- 0054_approval_engine_v2.sql
-- Approval engine v2, slice AW1 (doc/plan/design-approval-engine-v2.md §2 "Migration 0054", plan-approval-engine-v2.md AW1;
-- owner decisions 2026-11-22, OQ1-OQ13 = the recommendations).
-- BEFORE APPLYING: take a database BACKUP and do a DRY RUN on a copy of the database first; run the read-only
--           database/ops/preflight-0054.sql and resolve every non-zero count (MySQL DDL is not transactional: a failure half way
--           leaves the earlier statements applied). Afterwards run database/ops/verify-0054.sql. Runbook:
--           doc/plan/runbook-approval-engine-v2-0054.md.
-- What/why: the M3a engine (0033) runs one sequential chain per kind of record, each step decided live by a named user or by any
--           campus-wide holder of a role. v2 keeps every M3a row and adds:
--             workflow_variants        who a version chain is for: the campus default (one per definition, backfilled here) and,
--                                      from AW2, organization / department overrides. scope_id has no FK (rule 8): the service
--                                      checks it is an active organization / department of the campus.
--             workflow_versions        + variant, + change note (required at publish); the database itself allows at most ONE
--                                      published and ONE draft version per variant (generated slot columns, unique).
--             workflow_steps           + stage (steps with the same stage run in parallel), approver sources DEPARTMENT_HEAD /
--                                      DEPARTMENT_ROLE / DYNAMIC, head fallback, mode ANY / ALL / QUORUM, a condition (constrained
--                                      JSON written only by the builder form, validated by the service), skip rules.
--             approval_requests        + pinned routing: variant, matched scope, the organization / department context, the facts the
--                                      conditions were evaluated on, the cycle chain after a return, the current stage.
--             approval_request_steps   the pinned step list of one request (copied once at submit; status and counts are its state).
--             approval_assignments     who may decide one step of one request (resolved when the stage starts; reassignable).
--             approval_actions         still APPEND-ONLY (rule 7): + step / assignment links, + acting-for (AW3), + actions SKIPPED,
--                                      REASSIGNED, ESCALATED, WAIVED. Existing rows are not touched.
--             workflow_definitions     + "No approval needed" switch per kind of record (OQ13): who / when / reason.
--           Backfill: one CAMPUS variant per definition; variant on every version and request; one request-step row per step of
--           every existing request; OPEN assignments for the current step of every PENDING request (USER: the user; ROLE: active
--           campus-wide holders of an active role, except the requester - the same people M3a's countApproversExcept counted).
--           Check afterwards with database/ops/verify-0054.sql (read-only).
--           Rights WORKFLOW.REQUEST.ACCESS / VIEW / MANAGE (Approvals -> All requests, Needs an approver) to SUPER_ADMIN and ADMIN.
-- Tables: workflow_variants, approval_request_steps, approval_assignments (create); workflow_definitions, workflow_versions,
--         workflow_steps, approval_requests, approval_actions (alter); permissions, role_permissions (insert rows)

-- 1. "No approval needed" per kind of record (OQ13). approval_required = 0 means a record sent for approval is approved at once
--    with a WAIVED action; the service refuses the switch for a subject that does not allow it (leave).
ALTER TABLE workflow_definitions
  ADD COLUMN approval_required  TINYINT(1)   NOT NULL DEFAULT 1 AFTER is_active,
  ADD COLUMN approval_waived_at DATETIME(3)  NULL AFTER approval_required,
  ADD COLUMN approval_waived_by BIGINT UNSIGNED NULL AFTER approval_waived_at,
  ADD COLUMN waiver_reason      VARCHAR(300) NULL AFTER approval_waived_by,
  ADD CONSTRAINT fk_workflow_definitions_waived_by FOREIGN KEY (approval_waived_by) REFERENCES users (id);

-- 2. Variants: the campus default + (AW2) organization / department overrides, each with its own version chain.
CREATE TABLE workflow_variants (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workflow_definition_id BIGINT UNSIGNED NOT NULL,
  scope_type             ENUM('CAMPUS','ORGANIZATION','DEPARTMENT') NOT NULL,
  scope_id               BIGINT UNSIGNED NULL,               -- organizations.id / departments.id; no FK (rule 8), checked by the service
  scope_key              BIGINT UNSIGNED GENERATED ALWAYS AS (COALESCE(scope_id, 0)) STORED,
  applies_to_children    TINYINT(1)   NOT NULL DEFAULT 1,    -- a department override also covers its sub-departments
  name                   VARCHAR(120) NOT NULL,
  is_active              TINYINT(1)   NOT NULL DEFAULT 1,
  created_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by             BIGINT UNSIGNED NULL,
  updated_by             BIGINT UNSIGNED NULL,
  CONSTRAINT uk_workflow_variants_scope UNIQUE (workflow_definition_id, scope_type, scope_key),  -- two overrides for one scope cannot exist
  CONSTRAINT fk_workflow_variants_definitions FOREIGN KEY (workflow_definition_id) REFERENCES workflow_definitions (id),
  CONSTRAINT chk_workflow_variants_scope CHECK ((scope_type = 'CAMPUS' AND scope_id IS NULL) OR (scope_type <> 'CAMPUS' AND scope_id IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO workflow_variants (workflow_definition_id, scope_type, scope_id, applies_to_children, name, is_active)
SELECT d.id, 'CAMPUS', NULL, 1, 'Campus default', 1 FROM workflow_definitions d;

-- 3. Versions belong to a variant; at most one published and one draft per variant (enforced by the database).
ALTER TABLE workflow_versions
  ADD COLUMN workflow_variant_id BIGINT UNSIGNED NULL AFTER workflow_definition_id,
  ADD COLUMN change_note         VARCHAR(500) NULL AFTER status;

UPDATE workflow_versions v
  JOIN workflow_variants w ON w.workflow_definition_id = v.workflow_definition_id AND w.scope_type = 'CAMPUS'
   SET v.workflow_variant_id = w.id;

ALTER TABLE workflow_versions
  MODIFY COLUMN workflow_variant_id BIGINT UNSIGNED NOT NULL,
  ADD COLUMN published_slot BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'PUBLISHED', workflow_variant_id, NULL)) STORED,
  ADD COLUMN draft_slot     BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'DRAFT', workflow_variant_id, NULL)) STORED,
  ADD CONSTRAINT fk_workflow_versions_variants FOREIGN KEY (workflow_variant_id) REFERENCES workflow_variants (id),
  ADD CONSTRAINT uk_workflow_versions_variant_number UNIQUE (workflow_variant_id, version_no),
  ADD CONSTRAINT uk_workflow_versions_published_slot UNIQUE (published_slot),
  ADD CONSTRAINT uk_workflow_versions_draft_slot UNIQUE (draft_slot);

-- The version number is now unique per variant (existing rows keep their numbers). The definition FK keeps
-- idx_workflow_versions_definition_status as its index.
ALTER TABLE workflow_versions DROP INDEX uk_workflow_versions_number;

-- 4. Steps: stages, sources, modes, conditions, skip rules. The old check names the old ENUM, so it goes first.
ALTER TABLE workflow_steps DROP CHECK chk_workflow_steps_approver;

ALTER TABLE workflow_steps
  ADD COLUMN stage_no                INT UNSIGNED NULL AFTER step_no,
  MODIFY COLUMN approver_type        ENUM('USER','ROLE','DEPARTMENT_HEAD','DEPARTMENT_ROLE','DYNAMIC') NOT NULL,
  ADD COLUMN approver_key            VARCHAR(60) NULL AFTER approver_role_id,      -- DYNAMIC: the resolver the subject registers
  ADD COLUMN head_fallback           ENUM('NONE','PARENT','NEAREST') NOT NULL DEFAULT 'NONE' AFTER approver_key,
  ADD COLUMN approval_mode           ENUM('ANY','ALL','QUORUM') NOT NULL DEFAULT 'ANY' AFTER head_fallback,
  ADD COLUMN quorum_count            TINYINT UNSIGNED NULL AFTER approval_mode,
  ADD COLUMN condition_json          JSON NULL AFTER quorum_count,                 -- built by the form only; validated by the service
  ADD COLUMN when_no_approver        ENUM('BLOCK','SKIP') NOT NULL DEFAULT 'BLOCK' AFTER condition_json,
  ADD COLUMN skip_when_only_excluded TINYINT(1) NOT NULL DEFAULT 0 AFTER when_no_approver;

UPDATE workflow_steps SET stage_no = step_no;

ALTER TABLE workflow_steps
  MODIFY COLUMN stage_no INT UNSIGNED NOT NULL,
  ADD INDEX idx_workflow_steps_stage (workflow_version_id, stage_no),
  ADD CONSTRAINT chk_workflow_steps_approver_v2 CHECK (
    (approver_type = 'USER' AND approver_user_id IS NOT NULL AND approver_role_id IS NULL AND approver_key IS NULL)
    OR (approver_type IN ('ROLE','DEPARTMENT_ROLE') AND approver_role_id IS NOT NULL AND approver_user_id IS NULL AND approver_key IS NULL)
    OR (approver_type = 'DYNAMIC' AND approver_key IS NOT NULL AND approver_user_id IS NULL AND approver_role_id IS NULL)
    OR (approver_type = 'DEPARTMENT_HEAD' AND approver_user_id IS NULL AND approver_role_id IS NULL AND approver_key IS NULL)
  ),
  ADD CONSTRAINT chk_workflow_steps_quorum CHECK (
    (approval_mode = 'QUORUM' AND quorum_count IS NOT NULL AND quorum_count >= 2)
    OR (approval_mode <> 'QUORUM' AND quorum_count IS NULL)
  );

-- 5. Requests: pinned routing and the cycle chain. current_step_no stays (kept in step with the first active step) until a
--    later clean-up.
ALTER TABLE approval_requests
  ADD COLUMN workflow_variant_id BIGINT UNSIGNED NULL AFTER workflow_version_id,
  ADD COLUMN matched_scope       ENUM('DEPARTMENT','ANCESTOR','ORGANIZATION','CAMPUS') NULL AFTER workflow_variant_id,
  ADD COLUMN organization_id     BIGINT UNSIGNED NULL AFTER matched_scope,       -- routing context snapshot, from the subject
  ADD COLUMN department_id       BIGINT UNSIGNED NULL AFTER organization_id,
  ADD COLUMN previous_request_id BIGINT UNSIGNED NULL AFTER department_id,       -- the cycle before, after a return
  ADD COLUMN cycle_no            INT UNSIGNED NOT NULL DEFAULT 1 AFTER previous_request_id,
  ADD COLUMN current_stage_no    INT UNSIGNED NOT NULL DEFAULT 1 AFTER current_step_no,
  ADD COLUMN routing_facts       JSON NULL AFTER current_stage_no;               -- allow-listed, non-sensitive facts only

UPDATE approval_requests r
  JOIN workflow_versions v ON v.id = r.workflow_version_id
   SET r.workflow_variant_id = v.workflow_variant_id,
       r.matched_scope = 'CAMPUS',
       r.current_stage_no = r.current_step_no;

-- 5b. Routing context of existing document requests: documents route by organization (OQ5), so the request gets the document's
--     organization. Only rows still without one (re-runnable).
UPDATE approval_requests r
  JOIN documents d ON d.id = r.subject_id
   SET r.organization_id = d.organization_id
 WHERE r.subject_module = 'doc' AND r.subject_type = 'document' AND r.organization_id IS NULL AND d.organization_id IS NOT NULL;

ALTER TABLE approval_requests
  MODIFY COLUMN workflow_variant_id BIGINT UNSIGNED NOT NULL,
  ADD CONSTRAINT fk_approval_requests_variants FOREIGN KEY (workflow_variant_id) REFERENCES workflow_variants (id),
  ADD CONSTRAINT fk_approval_requests_previous FOREIGN KEY (previous_request_id) REFERENCES approval_requests (id),
  ADD INDEX idx_approval_requests_department (campus_id, department_id, status),
  ADD INDEX idx_approval_requests_submitted (campus_id, status, submitted_at),
  ADD INDEX idx_approval_requests_previous (previous_request_id);

-- 6. The pinned step list of a request.
CREATE TABLE approval_request_steps (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  approval_request_id BIGINT UNSIGNED NOT NULL,
  workflow_step_id    BIGINT UNSIGNED NOT NULL,
  step_no             INT UNSIGNED NOT NULL,
  stage_no            INT UNSIGNED NOT NULL,
  name                VARCHAR(120) NOT NULL,
  approver_type       ENUM('USER','ROLE','DEPARTMENT_HEAD','DEPARTMENT_ROLE','DYNAMIC') NOT NULL,
  approval_mode       ENUM('ANY','ALL','QUORUM') NOT NULL DEFAULT 'ANY',
  quorum_count        TINYINT UNSIGNED NULL,
  applies             TINYINT(1)   NOT NULL DEFAULT 1,      -- the condition result at submit
  condition_note      VARCHAR(200) NULL,
  required_count      SMALLINT UNSIGNED NOT NULL DEFAULT 1, -- set when the stage starts: ANY 1, ALL = assignees, QUORUM = n
  approved_count      SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  status              ENUM('WAITING','ACTIVE','APPROVED','SKIPPED','REJECTED','RETURNED','CANCELLED') NOT NULL DEFAULT 'WAITING',
  skip_reason         ENUM('CONDITION_FALSE','NO_APPROVER','ONLY_EXCLUDED') NULL,
  resolved_note       VARCHAR(200) NULL,                    -- e.g. "Head of Cardiology - parent of Cath Lab, which has no head"
  activated_at        DATETIME(3)  NULL,
  completed_at        DATETIME(3)  NULL,
  created_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_approval_request_steps_number UNIQUE (approval_request_id, step_no),
  CONSTRAINT fk_approval_request_steps_requests FOREIGN KEY (approval_request_id) REFERENCES approval_requests (id),
  CONSTRAINT fk_approval_request_steps_steps FOREIGN KEY (workflow_step_id) REFERENCES workflow_steps (id),
  INDEX idx_approval_request_steps_stage (approval_request_id, stage_no),
  INDEX idx_approval_request_steps_status (status, approval_request_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 7. Who may decide one step of one request.
CREATE TABLE approval_assignments (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  approval_request_id BIGINT UNSIGNED NOT NULL,
  request_step_id     BIGINT UNSIGNED NOT NULL,
  user_id             BIGINT UNSIGNED NOT NULL,
  origin              ENUM('RESOLVED','REASSIGNED','ESCALATED') NOT NULL DEFAULT 'RESOLVED',
  reassigned_from_id  BIGINT UNSIGNED NULL,
  status              ENUM('OPEN','APPROVED','REJECTED','RETURNED','SUPERSEDED','CLOSED') NOT NULL DEFAULT 'OPEN',
  assigned_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  acted_at            DATETIME(3)  NULL,
  created_by          BIGINT UNSIGNED NULL,
  CONSTRAINT uk_approval_assignments_step_user UNIQUE (request_step_id, user_id),
  CONSTRAINT fk_approval_assignments_requests FOREIGN KEY (approval_request_id) REFERENCES approval_requests (id),
  CONSTRAINT fk_approval_assignments_steps FOREIGN KEY (request_step_id) REFERENCES approval_request_steps (id),
  CONSTRAINT fk_approval_assignments_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_approval_assignments_from FOREIGN KEY (reassigned_from_id) REFERENCES approval_assignments (id),
  INDEX idx_approval_assignments_inbox (user_id, status, approval_request_id),
  INDEX idx_approval_assignments_step_status (request_step_id, status),
  INDEX idx_approval_assignments_request (approval_request_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 8. Actions stay append-only; new links and kinds. Existing rows are not touched.
ALTER TABLE approval_actions
  ADD COLUMN request_step_id    BIGINT UNSIGNED NULL AFTER step_no,
  ADD COLUMN assignment_id      BIGINT UNSIGNED NULL AFTER request_step_id,
  ADD COLUMN acting_for_user_id BIGINT UNSIGNED NULL AFTER actor_user_id,        -- delegation (AW3)
  MODIFY COLUMN action ENUM('SUBMITTED','APPROVED','REJECTED','RETURNED','CANCELLED','SKIPPED','REASSIGNED','ESCALATED','WAIVED') NOT NULL,
  ADD CONSTRAINT fk_approval_actions_request_steps FOREIGN KEY (request_step_id) REFERENCES approval_request_steps (id),
  ADD CONSTRAINT fk_approval_actions_assignments FOREIGN KEY (assignment_id) REFERENCES approval_assignments (id),
  ADD CONSTRAINT fk_approval_actions_acting_for FOREIGN KEY (acting_for_user_id) REFERENCES users (id);

-- 9. Backfill the step list of every existing request from its pinned version. M3a steps are sequential, mode ANY.
--    Only requests that have no step rows yet (so sections 9-10 can be re-run safely; the integration test does that on an
--    M3a-shaped request).
INSERT INTO approval_request_steps
  (approval_request_id, workflow_step_id, step_no, stage_no, name, approver_type, approval_mode, quorum_count, applies,
   required_count, approved_count, status, activated_at, completed_at)
SELECT r.id, s.id, s.step_no, s.stage_no, s.name, s.approver_type, 'ANY', NULL, 1, 1,
       IF(r.status = 'APPROVED' OR s.step_no < r.current_step_no, 1, 0),
       CASE
         WHEN r.status = 'APPROVED' OR s.step_no < r.current_step_no THEN 'APPROVED'
         WHEN s.step_no = r.current_step_no AND r.status = 'PENDING' THEN 'ACTIVE'
         WHEN s.step_no = r.current_step_no AND r.status = 'REJECTED' THEN 'REJECTED'
         WHEN s.step_no = r.current_step_no AND r.status = 'RETURNED' THEN 'RETURNED'
         WHEN r.status = 'PENDING' THEN 'WAITING'
         ELSE 'CANCELLED'
       END,
       IF(s.step_no <= r.current_step_no, r.submitted_at, NULL),
       IF(r.status <> 'PENDING' AND s.step_no <= r.current_step_no, COALESCE(r.completed_at, r.updated_at),
          IF(s.step_no < r.current_step_no, r.updated_at, NULL))
  FROM approval_requests r
  JOIN workflow_steps s ON s.workflow_version_id = r.workflow_version_id
 WHERE NOT EXISTS (SELECT 1 FROM approval_request_steps x WHERE x.approval_request_id = r.id);

-- 10. OPEN assignments for the current step of every PENDING request (the requester is never one). INSERT IGNORE is there only
--     to absorb duplicates of the unique key (step, user), so a re-run adds nothing twice.
INSERT IGNORE INTO approval_assignments (approval_request_id, request_step_id, user_id, origin, status, assigned_at)
SELECT rs.approval_request_id, rs.id, s.approver_user_id, 'RESOLVED', 'OPEN', r.submitted_at
  FROM approval_request_steps rs
  JOIN approval_requests r ON r.id = rs.approval_request_id
  JOIN workflow_steps s ON s.id = rs.workflow_step_id
 WHERE rs.status = 'ACTIVE' AND r.status = 'PENDING' AND s.approver_type = 'USER' AND s.approver_user_id <> r.requested_by;

INSERT IGNORE INTO approval_assignments (approval_request_id, request_step_id, user_id, origin, status, assigned_at)
SELECT DISTINCT rs.approval_request_id, rs.id, a.user_id, 'RESOLVED', 'OPEN', r.submitted_at
  FROM approval_request_steps rs
  JOIN approval_requests r ON r.id = rs.approval_request_id
  JOIN workflow_steps s ON s.id = rs.workflow_step_id
  JOIN user_role_assignments a ON a.role_id = s.approver_role_id AND a.campus_id = r.campus_id AND a.scope_type = 'CAMPUS'
  JOIN roles x ON x.id = a.role_id AND x.is_active = 1
  JOIN users u ON u.id = a.user_id AND u.status = 'ACTIVE'
 WHERE rs.status = 'ACTIVE' AND r.status = 'PENDING' AND s.approver_type = 'ROLE' AND a.user_id <> r.requested_by;

-- 11. Rights: All requests (scoped view) and reassigning an approver (campus-wide).
INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('WORKFLOW.REQUEST.ACCESS', 'APPROVALS', 'Open Approvals -> All requests'),
  ('WORKFLOW.REQUEST.VIEW',   'APPROVALS', 'View every approval request in your scope (campus, organization or department)'),
  ('WORKFLOW.REQUEST.MANAGE', 'APPROVALS', 'Assign or reassign the approver of a waiting request, with a reason');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('WORKFLOW.REQUEST.ACCESS', 'WORKFLOW.REQUEST.VIEW', 'WORKFLOW.REQUEST.MANAGE')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
