# Plan — Approval workflow v2 (definition side rebuilt)

Status: **BUILT and APPLIED 2026-11-24 (migrations `0068`, `0069`). Lint, build, workflow unit tests and all 703 integration tests pass; e2e not run.
Screens already exist (UI only): `/approval-workflows` (list), `/approval-workflows/new`, `/approval-workflows/[id]` (manage). This plan is
the backend they need. Look and feel reference: the Indo-Africa Steel ERP.

## The rules (from the owner)
Every document kind (employee profile, probation confirmation, contract renewal) can have two kinds of workflow:

| Kind | Applies to | Limit |
| --- | --- | --- |
| **Organization-wide** | every employee of **one organization** (the campus has eight) | at most **one active per organization** per document kind |
| **Department** | the employees of the departments it lists | **one active workflow per department** per document kind |

1. An employee's document uses the **department workflow if its department has one, else the organization-wide one**. No priority number:
   the **Priority field is removed** from the list, add and manage screens (the rule above replaces it).
2. So at most two workflows can ever match one document (one for its organization, one for its department) ; the department one wins.
3. **One workflow may serve several departments.** A department workflow carries a list of departments; each department can be in only one
   *active* workflow of the same document kind (the database enforces it). Example: "Nursing + ICU + Ward" share one probation workflow.
4. Nothing matches → the document is sent without approval, as today (`approvalService.submit` already returns `{ direct: true }`).

## What "remove all the backend workflow code" means here
The approval feature has two halves. This plan removes and rebuilds only the **definition half**; the **running half** (requests, stages,
assignments, decisions, inbox, delegations, signatures, executions, reassign, dashboard) keeps working because a request already stores its own
copy of the stages it started with.

**Removed (definition half):**
- `src/features/approval/services/workflowService.js`, `repositories/workflowRepository.js`, `actions/workflow-actions.js`,
  `validation/workflow-validation.js`, `rules/workflow-match.js`, `utils/workflow-builder-model.js`
- the old builder components (`workflow-builder.jsx`, `workflow-stage-editor.jsx`, `workflow-versions-panel.jsx`, `workflows-table.jsx`)
- their tests: `workflow-service.test.js`, `workflow-validation.test.js`, `workflow-builder*.test.*`, the workflow part of `integration/approval-schema.test.js`
- tables `approval_workflows`, `approval_workflow_versions`, `approval_workflow_stages`, `approval_stage_approvers` (dropped and recreated by a new migration)

**Kept and rewired:** `approvalService` calls `workflowService.findFor(...)` and `loadVersionById(...)`. The new `workflowService` provides the same two
calls, so the running half needs only an import-level change plus the new matching rule.

**Order matters:** the old code cannot be deleted first (the app would not build). It is removed in the same change that adds the new one (steps below).

## Data model (new migration, next number after 0065)
- `approval_workflows` — id, campus_id, `organization_id` (NOT NULL: every workflow belongs to one organization), `document_type`, `code` (unique per
  campus, permanent), `name`, `scope` ENUM(`ORGANIZATION`,`DEPARTMENT`), `description`, `is_active`, audit columns. Generated column
  `active_org_key` = `IF(scope='ORGANIZATION' AND is_active, organization_id, NULL)` with `UNIQUE (campus_id, document_type, active_org_key)` →
  one active organization-wide workflow per organization per document kind.
- `approval_workflow_departments` — workflow_id, department_id, plus copies `campus_id`, `document_type`, `is_active` kept in step by the service;
  generated `active_dept_key` = `IF(is_active, department_id, NULL)` with `UNIQUE (campus_id, document_type, active_dept_key)` → a department is in
  one active workflow per document kind. A DEPARTMENT workflow needs at least one row, and every listed department must belong to the workflow's organization (service check); an ORGANIZATION workflow has none.
- `approval_workflow_versions` — id, workflow_id, `version_no`, `status` ENUM(`DRAFT`,`PUBLISHED`,`RETIRED`), `note`, created / published by + at.
  At most one DRAFT and one PUBLISHED per workflow (generated-column unique keys, same trick).
- `approval_workflow_stages` and `approval_stage_approvers` — as today (stage type, completion rule ANY / ALL / COUNT, due days; approver source
  DEPT_HEAD / DEPT_INCHARGE / NAMED_DEPT / ROLE / PERSON), now hanging off a version of the new tables. Versions are append-only; a published
  version is never edited (rule 7).
- `approval_requests.workflow_id` / `workflow_version_id` keep pointing at the new tables (migration re-creates the two foreign keys).
- Existing workflow rows are discarded (the old UI let owners create test ones; none are in use — to be confirmed before the migration runs).

## Service rules (`workflowService`, one transaction each, audited, permission + campus scope)
- `create` — a new workflow starts with an empty **draft** version 1. Code, document kind, scope and departments are fixed… except the department
  list, which can change while no request is open on it (rule below).
- `saveDraft` — replaces the draft's stages and approvers. `check` — dry validation. `publish` — draft becomes PUBLISHED, the previous one RETIRED.
  `discardDraft`, `newDraft` (copy of the version in force).
- `setActive` — activating fails if it would break a uniqueness rule (another active org-wide workflow, or a department already covered), and the
  error names the clashing workflow. Deactivating never touches running requests.
- `findFor(documentType, subject)` — department workflow for `subject.departmentId` if one is active **and has a published version**, else the
  active organization-wide one for `subject.organizationId`, else `null`. Pure matching function with unit tests (replaces `pickWorkflow`).
- Existing permissions (`APPROVAL_WORKFLOW.*`) are reused; `PUBLISH` is checked separately for publish.

## Build steps
1. Migration: drop the four old tables, create the new ones, re-create the two foreign keys. *(needs your approval — schema change)*
2. New repository, validation, service (`list`, `get`, `create`, `saveDraft`, `check`, `publish`, `discardDraft`, `newDraft`, `setActive`, `findFor`,
   `loadVersionById`, `formOptions`) and actions.
3. Wire the three screens to them: save/check/publish/discard/new draft buttons become real; the add form gets the **scope** choice
   (Whole organization / Department(s)) and a multi-department picker; Priority is removed.
4. Delete the old definition code and tests listed above; update `approvalService` imports; update `CLAUDE.md` rule 9 and the phase checklist.
5. Tests written (unit: matching, uniqueness errors, publish/retire; integration: the unique keys; component: the add form and builder);
   not run until you approve. `npm run lint` and `npm run build`; `Version.MD` entry.

## Decisions (owner, 2026-11-24)
1. **Organization-wide = per organization.** Each of the eight organizations may have its own organization-wide workflow per document kind.
2. **One workflow may serve several departments** of its organization; a department is in at most one active workflow per document kind.
3. **Conditions, reminders/escalation, parallel steps and step events stay as design only** on the screens: they are not saved and nothing runs
   them. (Risk noted: a person can fill them in and nothing happens. They get a visible "not active yet" note on the screens.)
4. **Definition half only** is removed and rebuilt; the running half stays.

## Still to confirm before step 1 runs
- That no workflow in the real database is in use (the migration discards the existing workflow rows).
- Go-ahead for the schema change (new migration, next number after 0065).

## Done (2026-11-24)
- Owner chose to delete the old data: workflows 2 and 3 deleted, open request #3 withdrawn (migration `0068`), request rows kept with `workflow_id` NULL.
- The seeded "Employee profile approval" workflow is gone (`db:seed` no longer creates one); `db:reset-approvals` only clears.
- Screens: list, add (scope, organization, department checklist with taken departments greyed out), manage (details, builder, Try it, Tools, Versions).
- Design-only on the screens (labelled "not active yet", not saved): conditions, reminders / escalation, parallel steps, step events, mandatory, sender-may-approve, required / fallback on an approver.
