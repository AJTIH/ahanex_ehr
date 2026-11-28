-- 0079_approval_stage_skip.sql
-- Approval workflow: a stage can be skipped when nobody can act on it (doc/plan/plan-hrm-leave-approval-engine-extensions.md, Task 1).
-- What/why: leave is approved by the head of department, then HR. When the person applying IS the head (or the department has no head) the head stage
--           has nobody who may decide it and would stall as HELD. A stage flagged "skip when nobody can act" is marked SKIPPED instead and the request
--           moves to the next stage. The flag is set per stage in the workflow builder (the "Mandatory step" box, unticked) and copied onto each request's
--           own stages when it starts, so a published version never changes (rule 9). The reason a stage was skipped is kept in the existing held_reason
--           column. The last stage of a workflow can never be skippable (checked when a version is published).
--             approval_workflow_stages.skip_if_no_approver  0 = the stage must be decided (default, every existing stage), 1 = skip when nobody can act
--             approval_request_stages.skip_if_no_approver   the copy a running request uses
--             approval_request_stages.status                gains 'SKIPPED'
-- Tables: approval_workflow_stages (alter), approval_request_stages (alter)
-- Not applied until the owner has seen it (npm run db:migrate).

ALTER TABLE approval_workflow_stages
  ADD COLUMN skip_if_no_approver TINYINT(1) NOT NULL DEFAULT 0 AFTER due_days;

ALTER TABLE approval_request_stages
  ADD COLUMN skip_if_no_approver TINYINT(1) NOT NULL DEFAULT 0 AFTER due_days,
  MODIFY COLUMN status ENUM('WAITING','ACTIVE','DONE','HELD','SKIPPED') NOT NULL DEFAULT 'WAITING';
