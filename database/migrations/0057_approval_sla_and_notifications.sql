-- 0057_approval_sla_and_notifications.sql
-- Approval engine v2, slice AW4: reminders, escalation and in-app notifications (doc/plan/design-approval-engine-v2.md §2
-- "Migration 0056_approval_sla_and_notifications" - the design's number; the real number is 0057 because 0055 is the AW2b reference
-- alignment and 0056 the AW3 delegations - §8 Reminders, escalation, notifications; owner decisions OQ6-OQ9).
-- BEFORE APPLYING: 0054, 0055 and 0056 are applied; take a database BACKUP; run the read-only database/ops/preflight-0057.sql
--           (every count as stated there). Afterwards run database/ops/verify-0057.sql. The new build writes notifications and
--           reads the SLA rules on every approval start / decision: deploy it only AFTER this migration. The old build ignores the
--           new tables and keeps working with the changed job_runs key (it never names run_key, which defaults to ''), so this
--           migration may run before the deploy. Runbook: doc/plan/runbook-approval-engine-v2-0054.md, section "0057", and
--           doc/plan/runbook-hr-worker.md (the worker's second task). Not re-runnable after a partial failure (CREATE TABLE /
--           ALTER TABLE); the INSERT IGNORE settings and rights are safe to repeat. Existing rows are not changed.
-- What/why:
--   approval_sla_rules   Timing per workflow variant, optionally per step number (step_no NULL = every step of the variant). It is
--                        operational, so NOT versioned: changing a rule never republishes the routing. The most specific active rule
--                        applies (the step's own, else the variant's). An assignment's due time = the step's own time limit
--                        (workflow_steps.time_limit_hours, 0055) -> the step rule's due_after_hours -> the variant rule's ->
--                        app_settings approval.default_due_hours (0 or missing = no due time). Reminders: the first when the
--                        assignment becomes overdue, then every remind_every_hours (NULL = only the first) up to max_reminders.
--                        Escalation: once, escalate_after_hours after the due time, to the head of the request department's parent
--                        department, the holders of a role, or one user. Escalation ONLY notifies (OQ8): no vote, no assignment,
--                        no quorum or mode change, nothing decided by time. Rules are switched off (is_active), never deleted.
--                        step_key (generated) makes "one rule per variant and step, and one for the whole variant" a unique key.
--   approval_reminders   Append-only log of every reminder / escalation sent for an assignment. UNIQUE (assignment_id, kind, seq) is
--                        the idempotency key: the job may run twice (worker and button at once) and still sends once.
--                        notified_user_id = the assignee (REMINDER) or the one person escalated to (USER / department head);
--                        notified_role_id = the role escalated to (its holders were notified); recipient_count = notifications
--                        written (0 = an escalation found nobody to notify, recorded so it is not tried again). channels says
--                        whether an e-mail was also queued. job_run_id = the job_runs row of the run that sent it.
--   notifications        The first table of the notification engine (milestone M3b, owned by notificationService): one row per
--                        user and event, in-app only; written in the same transaction as the event. Title / body carry the request
--                        number, the kind of record and the sender's name only - never a sensitive value. href is an internal
--                        relative link (checked by the service and by a CHECK here). read_at NULL = unread. Never deleted.
--   job_runs             + run_key: the approval reminder job runs every 30 minutes and on a button, so (job_name, run_date) can no
--                        longer be unique. The key becomes (job_name, run_date, run_key); the daily HR job keeps run_key '' and so
--                        keeps exactly one row per day (unchanged behaviour). Existing rows get ''.
--   app_settings         approval.default_due_hours '48' (calendar hours, OQ9), approval.email_enabled '0' (OQ6: e-mail off until
--                        the mail texts are agreed). INSERT IGNORE keeps a value already set.
--   rights               WORKFLOW.ESCALATION.ACCESS (open Reminders & escalation), .MANAGE (add / change / switch off SLA rules),
--                        .RUN ("Send reminders now") to SUPER_ADMIN and ADMIN.
-- Tables: approval_sla_rules, approval_reminders, notifications (create); job_runs (alter); app_settings, permissions,
--         role_permissions (insert rows)

-- 1. SLA rules (not versioned).
CREATE TABLE approval_sla_rules (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workflow_variant_id  BIGINT UNSIGNED NOT NULL,
  step_no              INT UNSIGNED NULL,                                  -- NULL = every step of the variant
  step_key             INT UNSIGNED GENERATED ALWAYS AS (COALESCE(step_no, 0)) STORED,
  due_after_hours      SMALLINT UNSIGNED NULL,                             -- NULL = the step's time limit or the campus default
  remind_every_hours   SMALLINT UNSIGNED NULL,                             -- NULL = only the first reminder (when it becomes overdue)
  max_reminders        TINYINT UNSIGNED NOT NULL DEFAULT 2,                -- 0 = no reminders
  escalate_after_hours SMALLINT UNSIGNED NULL,                             -- hours after the due time; NULL = no escalation
  escalate_to          ENUM('PARENT_DEPARTMENT_HEAD','ROLE','USER') NULL,
  escalate_role_id     BIGINT UNSIGNED NULL,
  escalate_user_id     BIGINT UNSIGNED NULL,
  is_active            TINYINT(1) NOT NULL DEFAULT 1,
  created_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by           BIGINT UNSIGNED NULL,
  updated_by           BIGINT UNSIGNED NULL,
  CONSTRAINT uk_approval_sla_rules_variant_step UNIQUE (workflow_variant_id, step_key),
  CONSTRAINT fk_approval_sla_rules_variants FOREIGN KEY (workflow_variant_id) REFERENCES workflow_variants (id),
  CONSTRAINT fk_approval_sla_rules_roles FOREIGN KEY (escalate_role_id) REFERENCES roles (id),
  CONSTRAINT fk_approval_sla_rules_users FOREIGN KEY (escalate_user_id) REFERENCES users (id),
  CONSTRAINT fk_approval_sla_rules_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_approval_sla_rules_updated_by FOREIGN KEY (updated_by) REFERENCES users (id),
  CONSTRAINT chk_approval_sla_rules_step CHECK (step_no IS NULL OR step_no >= 1),
  CONSTRAINT chk_approval_sla_rules_hours CHECK (
    (due_after_hours IS NULL OR due_after_hours <= 8760)
    AND (remind_every_hours IS NULL OR remind_every_hours BETWEEN 1 AND 8760)
    AND max_reminders <= 10
    AND (escalate_after_hours IS NULL OR escalate_after_hours <= 8760)
  ),
  CONSTRAINT chk_approval_sla_rules_escalation CHECK (
    (escalate_to IS NULL AND escalate_after_hours IS NULL AND escalate_role_id IS NULL AND escalate_user_id IS NULL)
    OR (escalate_to = 'PARENT_DEPARTMENT_HEAD' AND escalate_after_hours IS NOT NULL AND escalate_role_id IS NULL AND escalate_user_id IS NULL)
    OR (escalate_to = 'ROLE' AND escalate_after_hours IS NOT NULL AND escalate_role_id IS NOT NULL AND escalate_user_id IS NULL)
    OR (escalate_to = 'USER' AND escalate_after_hours IS NOT NULL AND escalate_user_id IS NOT NULL AND escalate_role_id IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. job_runs: several runs a day for the reminder job (the daily HR job keeps run_key '' = one a day).
ALTER TABLE job_runs
  ADD COLUMN run_key VARCHAR(40) NOT NULL DEFAULT '' AFTER run_date,
  DROP INDEX uk_job_runs_job_date,
  ADD CONSTRAINT uk_job_runs_job_date_key UNIQUE (job_name, run_date, run_key);

-- 3. The reminder / escalation log (append-only).
CREATE TABLE approval_reminders (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  assignment_id     BIGINT UNSIGNED NOT NULL,
  kind              ENUM('REMINDER','ESCALATION') NOT NULL,
  seq               TINYINT UNSIGNED NOT NULL,                           -- 1, 2, ... per assignment and kind (an escalation is always 1)
  notified_user_id  BIGINT UNSIGNED NULL,                                -- the assignee / the one person escalated to
  notified_role_id  BIGINT UNSIGNED NULL,                                -- escalation to a role: its holders were notified
  recipient_count   SMALLINT UNSIGNED NOT NULL DEFAULT 0,                -- notifications written (incl. active delegates of the assignee)
  channels          SET('IN_APP','EMAIL') NOT NULL DEFAULT 'IN_APP',
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  job_run_id        BIGINT UNSIGNED NULL,
  CONSTRAINT uk_approval_reminders_once UNIQUE (assignment_id, kind, seq),
  CONSTRAINT fk_approval_reminders_assignments FOREIGN KEY (assignment_id) REFERENCES approval_assignments (id),
  CONSTRAINT fk_approval_reminders_users FOREIGN KEY (notified_user_id) REFERENCES users (id),
  CONSTRAINT fk_approval_reminders_roles FOREIGN KEY (notified_role_id) REFERENCES roles (id),
  CONSTRAINT fk_approval_reminders_job_runs FOREIGN KEY (job_run_id) REFERENCES job_runs (id),
  CONSTRAINT chk_approval_reminders_seq CHECK (seq >= 1 AND (kind = 'REMINDER' OR seq = 1)),
  CONSTRAINT chk_approval_reminders_reminder_user CHECK (kind = 'ESCALATION' OR notified_user_id IS NOT NULL),
  INDEX idx_approval_reminders_user (notified_user_id, kind),
  INDEX idx_approval_reminders_role (notified_role_id, kind),
  INDEX idx_approval_reminders_job_run (job_run_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. In-app notifications (notification engine, owned by notificationService).
CREATE TABLE notifications (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  user_id        BIGINT UNSIGNED NOT NULL,                               -- the one person who sees it
  kind           VARCHAR(40) NOT NULL,                                   -- e.g. APPROVAL_ASSIGNED, APPROVAL_REMINDER
  title          VARCHAR(150) NOT NULL,
  body           VARCHAR(500) NULL,
  href           VARCHAR(300) NULL,                                      -- internal relative link, e.g. /approvals/55
  source_module  VARCHAR(30) NULL,                                       -- polymorphic link, no FK (rule 8)
  source_id      BIGINT UNSIGNED NULL,
  read_at        DATETIME(3) NULL,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_notifications_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_notifications_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT chk_notifications_href CHECK (href IS NULL OR (href LIKE '/%' AND href NOT LIKE '//%')),
  INDEX idx_notifications_unread (user_id, read_at, id),
  INDEX idx_notifications_user_campus (user_id, campus_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 5. Settings (INSERT IGNORE keeps a value already set).
INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('approval.default_due_hours', '48'),
  ('approval.email_enabled', '0');

-- 6. Rights: Reminders & escalation (campus-wide).
INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('WORKFLOW.ESCALATION.ACCESS', 'SETTINGS', 'Open Settings -> Workflow -> Reminders & escalation'),
  ('WORKFLOW.ESCALATION.MANAGE', 'SETTINGS', 'Add, change or switch off approval reminder and escalation rules'),
  ('WORKFLOW.ESCALATION.RUN', 'SETTINGS', 'Send approval reminders and escalations now');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('WORKFLOW.ESCALATION.ACCESS', 'WORKFLOW.ESCALATION.MANAGE', 'WORKFLOW.ESCALATION.RUN')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
