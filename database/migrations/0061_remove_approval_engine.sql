-- 0061_remove_approval_engine.sql
-- Removes the approval / workflow engine (owner decision 2026-11-23: "remove the complete approval workflow everywhere"). The code, screens,
-- tests and plan documents are removed in the same change; this migration removes what the database holds. IRREVERSIBLE: the requests,
-- steps, actions, comments, delegations, reminders and workflow definitions are dropped with their data (a copy of the code was zipped
-- outside the repository; take a database backup before applying).
-- What/why:   approval_* and workflow_* tables      dropped, children before parents (the foreign keys between them)
--             documents                             a document waiting in review would never be decided: it goes back to DRAFT;
--                                                   the document module now approves directly
--             job_runs                              the reminder job's rows are deleted (the column run_key stays: harmless)
--             app_settings                          the approval.* settings are deleted
--             permissions / role_permissions        every WORKFLOW.* right is deleted
-- Kept on purpose: notifications (the shared notification engine), department_approvers (department head / incharge: HR and leave will use
--             them), the HR_MANAGER role, audit_events history, and the documents.approved_* columns.
-- Tables: approval_comments, approval_reminders, approval_sla_rules, approval_delegations, approval_actions, approval_assignments,
--         approval_request_steps, approval_requests, workflow_step_approvers, workflow_steps, workflow_versions, workflow_variants,
--         workflow_definitions (drop); documents, job_runs, app_settings, role_permissions, permissions (delete / update rows)

UPDATE documents SET status = 'DRAFT' WHERE status = 'IN_REVIEW';

DROP TABLE IF EXISTS approval_comments;
DROP TABLE IF EXISTS approval_reminders;
DROP TABLE IF EXISTS approval_sla_rules;
DROP TABLE IF EXISTS approval_delegations;
DROP TABLE IF EXISTS approval_actions;
DROP TABLE IF EXISTS approval_assignments;
DROP TABLE IF EXISTS approval_request_steps;
DROP TABLE IF EXISTS approval_requests;
DROP TABLE IF EXISTS workflow_step_approvers;
DROP TABLE IF EXISTS workflow_steps;
DROP TABLE IF EXISTS workflow_versions;
DROP TABLE IF EXISTS workflow_variants;
DROP TABLE IF EXISTS workflow_definitions;

DELETE FROM job_runs WHERE job_name = 'approval-reminders';
DELETE FROM app_settings WHERE setting_key LIKE 'approval.%';

DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code LIKE 'WORKFLOW.%';
DELETE FROM permissions WHERE code LIKE 'WORKFLOW.%';
