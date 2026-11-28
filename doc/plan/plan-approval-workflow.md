# Approval Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.
> **Project overrides of the skill defaults:** no `git add` / `git commit` (the owner commits); tests are **written, never run** until the owner approves; before hand-over run `npm run lint` and `npm run build`, tick this checklist, add a `Version.MD` entry.

**Goal:** A fresh approval engine: hand-made workflows per document kind with typed stages, an inbox, and the six admin screens plus a HoD / incharge page.

**Architecture:** Controller (Server Action) → Service (rules, authorization, audit) → Repository (SQL). A document-kind registry drives the builder; a stage opens by resolving approvers from `department_approvers` / roles / persons; the final decision records an execution that calls the kind's existing service. Everything writes through `withTransaction()` with `auditService.record()`.

**Tech Stack:** Next.js 16 JS, MySQL 8 (`mysql2`, no ORM), zod, React Hook Form, shadcn/ui (no new npm package), existing file engine and `notificationService`.

**Spec:** `doc/plan/design-approval-workflow.md` (approved 2026-11-24).

## Global Constraints
- Owner applies migrations; **`0061_remove_approval_engine.sql` must be applied before `0062`** (drops old `approval_*`/`workflow_*` tables). New numbers: 0062, 0063, 0064.
- Authorization on the server per record (permission + data scope); history tables append-only; audit row in the same transaction; no secrets in audit.
- Polymorphic subject link (`subject_type` + `subject_id`) has no FK; the service validates existence and the actor's right to submit.
- Timestamps `DATETIME(3)` UTC; dates `DATE`; lists paginated and date-bounded. Strict shadcn, theme tokens, light/dark, mobile; `Field`/`FieldLabel`/`FieldError` in forms.
- Stage types `APPROVAL | REVIEW | ACKNOWLEDGEMENT`; completion rules `ANY | ALL | COUNT` (+ `required_count`); approver sources `DEPT_HEAD | DEPT_INCHARGE | NAMED_DEPT | ROLE | PERSON`.
- Settings screens live at `/settings/approval-workflows`, `-signatures`, `-dashboard`, `-reassignments`, `-executions`, `-delegations`, `/settings/department-approvers`; inbox at `/approvals`. Navigation only in `src/constants/nav.js`; permissions only in `src/constants/permission-catalogue.js` (+ a migration granting to roles).
- Do not touch the login page or unrelated code.

## Review Focus
- Subject employee is also the only HoD/incharge found → stage must hold in *needs an approver*, never self-approve. (Task 6)
- Department head sits in another department (Billing HoD in Accounts) → resolves via the department's own row, not the employee's department. (Task 6)
- COUNT rule with `required_count` greater than people found → held, not auto-completed. (Task 6)
- Two approvers decide the same stage at the same moment → stage closes once; second gets a clear "already decided" error. (Task 7)
- Workflow edited while requests run → running requests keep their version. (Tasks 3, 7)
- Final-approval action fails (e.g. term already changed) → request stays APPROVED, execution FAILED, retry works and is idempotent. (Task 9)
- Delegation ends / delegator is the subject → delegate cannot decide own-subject. (Task 10)

---

## Progress and rulings (ledger)
- Slice 0 and Slice 1 (Tasks 0-5) built 2026-11-24, linted; tests written, not run. `npm run build` is run once after the last task (a dev server may be using `.next`).
- Ruling: URLs are the short ones the owner first asked for (`/approval-workflows`, `/department-approvers` ...), because every Ahanex Settings page lives at the top level of the `(settings)` group (`/departments`, `/designations`) — the plan's `/settings/...` paths were wrong. Costs a rename if the owner prefers `/settings/...`.
- Ruling: `approval_workflows.current_version_id` dropped (circular FK); the newest `version_no` is the version in force.
- Ruling: acting incharge = an INCHARGE `department_approvers` row whose note starts with "Acting incharge" (no schema change); the add dialog has an "Acting incharge" choice that writes it.
- Ruling: HoD page = overview board (`/department-approvers`) + per-department page reusing the existing approvers panel; no new table.
- Ruling: the builder keeps its editing state in React state (pure helpers in `utils/workflow-builder-model.js`) and validates with the zod schema on save, instead of React Hook Form's field arrays.

- Slices 2 and 3 (Tasks 6-15) built 2026-11-24 and linted; tests written, not run; the build is run next. Ruling: the execution handlers call approved-path methods (`probationService.confirmApproved`, `employmentService.issueNextTerm`) so the last approver needs no HR right; the profile kind's action is a recorded approval only (no schema change). Ruling: the delegations page is in the `(hub)` group so every approver can open it; Settings lists it for administrators. Ruling: no submit right of its own: submitting needs the document's own edit right in the subject's scope.

## Slice 0 — clean start
### Task 0: Verify the old engine is gone
**Files:** none changed (report only).
- [x] **Step 1:** Ask the owner to run `npm run db:migrate` (applies 0061); confirm with `SHOW TABLES LIKE 'approval%'` / `'workflow%'` = empty and `department_approvers` still present.
- [x] **Step 2:** `Grep` `src` and `database/seed.js` for `approval|workflow|WORKFLOW\.` and list every hit; each must be unrelated (e.g. `department_approvers`, the Doc module's direct approve) or is fixed here.
- [x] **Step 3:** Expected: no hits that reference removed tables, routes or permissions.

## Slice 1 — HoD page and workflow builder
### Task 1: Migration 0062 — workflow definitions and rights
**Files:** Create `database/migrations/0062_create_approval_workflows.sql`; Modify `src/constants/permission-catalogue.js`; Test `src/features/approval/integration/approval-schema.test.js`.
**Produces:** tables `approval_workflows(id, document_type, name, organization_id NULL, department_id NULL, employment_category_id NULL, is_default, is_active, current_version_id)`, `approval_workflow_versions(id, workflow_id, version_no, created_by, created_at)`, `approval_workflow_stages(id, version_id, stage_no, name, stage_type, completion_rule, required_count NULL, due_days NULL)`, `approval_stage_approvers(id, stage_id, source, department_id NULL, role_id NULL, user_id NULL)`; permissions `APPROVAL_WORKFLOW.{ACCESS,VIEW,ADD,EDIT}`, `DEPARTMENT_APPROVER.ACCESS` (opens the new page only; operations stay guarded by `DEPARTMENT.VIEW/EDIT`) granted to SUPER_ADMIN/ADMIN, HR roles get the HoD page.
- [x] **Step 1:** Write integration test `approval_workflows has unique (document_type, name)` and `stages cascade only from versions (no UPDATE path)`; assert seeded permission codes exist.
- [x] **Step 2:** Write the migration (header comment in the project's style: what/why/tables); add the permissions to the catalogue and the role-editor module tree.
- [x] **Step 3:** Verify `npm run lint`; (tests run later by the owner).

### Task 2: Constants and document-kind registry
**Files:** Create `src/features/approval/constants/{stage-types,completion-rules,approver-sources}.js`, `src/features/approval/constants/document-kinds.js`; Test `src/features/approval/test/document-kinds.test.js`.
**Produces:** `DOCUMENT_KINDS` = `{ EMPLOYEE_PROFILE, PROBATION_CONFIRMATION, CONTRACT_RENEWAL }`, each `{ code, label, subjectType, loadSubject(subjectId, conn) → { employeeId, departmentId, organizationId, employmentCategoryId, summary }, onApproved(actor, subject, conn) }` (onApproved bodies are wired in Task 9; here a stub that throws "not wired").
- [x] **Step 1:** Test: `every kind has code, label, subjectType, loadSubject, onApproved`; `listDocumentKinds() returns all three in label order`.
- [x] **Step 2:** Implement `listDocumentKinds()` and `getDocumentKind(code)` (throws on unknown).

### Task 3: Workflow validation, repository, service
**Files:** Create `validation/workflow-validation.js`, `repositories/workflowRepository.js`, `services/workflowService.js`, `actions/workflow-actions.js` (all under `src/features/approval/`); Test `test/workflow-validation.test.js`, `test/workflow-service.test.js`, `integration/workflow-repository.test.js`.
**Produces:** `workflowService.list(actor, filters)`, `.get(actor, id)`, `.create(actor, input)`, `.saveVersion(actor, id, input)` (always a new version; old versions and stages never updated), `.setActive(actor, id, bool)`, `.findFor(kindCode, subject, conn)` → the matching active workflow version or `null` (most specific scope wins: department > employment category > organization > default).
- [x] **Step 1:** Tests (names): `rejects stage_type outside APPROVAL/REVIEW/ACKNOWLEDGEMENT`; `COUNT requires required_count >= 1`; `a stage needs at least one approver source`; `saveVersion keeps the previous version's stages unchanged`; `findFor prefers department scope over default`; `findFor returns null when no active workflow`; `two defaults for one kind are refused`.
- [x] **Step 2:** Implement validation (zod), repository SQL, service with permission checks (`APPROVAL_WORKFLOW.*`) and audit; action wrappers via `runAction`.
- [x] **Step 3:** `npm run lint`.

### Task 4: HoD / incharge page
**Files:** Create `src/app/(portal)/(settings)/settings/department-approvers/{page.js,loading.js}`, `src/features/department/pages/department-approvers-page.js`, `src/features/department/components/department-approvers-board.jsx`; Modify `src/constants/nav.js`; Test `src/features/department/test/department-approvers-board.test.jsx`.
**Consumes:** `departmentApproverService` (existing; list/add/end/switch-off) and `department-approvers-panel.jsx` (reuse its add/end dialogs).
**Produces:** a page listing every department the actor may see with columns HoD, Incharge, Acting incharge (INCHARGE row with note "acting" and dates), each cell a person or "HoD of <department>"; filter by organization; Add / End actions per cell.
- [x] **Step 1:** Component test `shows HoD of Accounts for Billing as "HoD of Accounts"`, `shows an ended row as Ended`, `hides Add when the actor lacks DEPARTMENT.EDIT`.
- [x] **Step 2:** Implement page + board with the existing service (no new table); nav entry under Settings gated by `DEPARTMENT_APPROVER.ACCESS`.

### Task 5: Workflow screens (list, builder, versions)
**Files:** Create `src/app/(portal)/(settings)/settings/approval-workflows/{page.js,loading.js,new/page.js,[id]/page.js}`, `src/features/approval/pages/*.js`, `components/{workflows-table,workflow-builder,workflow-stage-editor,workflow-versions-panel}.jsx`; Modify `nav.js`; Test `test/workflow-builder.test.jsx`, `e2e/approval-workflows.spec.js`.
**Reference (look only):** `D:\00_indo_aftric_steel\src\features\approval\components\workflow-builder.jsx`, `workflow-stage-editor.jsx`, `workflow-versions-panel.jsx`, `pages/workflow-definition-page.js`; rebuild with Ahanex shadcn/theme and the master-crud-pattern.
**Builder behaviour:** pick document kind (from `listDocumentKinds()`), name, scope (organization / department / employment category / default); add, reorder, remove stages; per stage: name, type, completion rule (+ N when COUNT), due days, one or more approvers (source + department / role / person pickers). Live preview "who would approve" for a chosen sample employee is optional later.
- [x] **Step 1:** Component tests: `adding a stage appends stage_no`, `COUNT shows the required number field`, `Review and Acknowledgement hide nothing but are labelled`, `cannot save with no stage`.
- [x] **Step 2:** e2e spec: create "Probation confirmation approval" with stage 1 HoD/incharge (ANY) and stage 2 role HR (Approval), then see version 2 after an edit.
- [x] **Step 3:** Implement; `npm run lint && npm run build`.

## Slice 2 — Run approvals
### Task 6: Migration 0063 + approver resolver
**Files:** Create `database/migrations/0063_create_approval_runtime.sql`, `src/features/approval/services/approverResolver.js`; Test `test/approver-resolver.test.js`.
**Produces:** tables `approval_requests(id, request_no via document_sequences, document_type, subject_type, subject_id, workflow_version_id, status DRAFT|PENDING|APPROVED|REJECTED|RETURNED|CANCELLED, requested_by, requested_at, completed_at)`, `approval_request_stages(id, request_id, stage_no, name, stage_type, completion_rule, required_count, due_at, status WAITING|ACTIVE|DONE|HELD)`, `approval_assignments(id, request_stage_id, user_id, via_delegation_id NULL, status PENDING|DECIDED|CANCELLED)`, `approval_actions` (append-only: assignment_id, user_id, outcome APPROVED|REJECTED|RETURNED|REVIEWED|ACKNOWLEDGED, comment, acted_at), `approval_executions(id, request_id, status PENDING|DONE|FAILED, attempts, last_error, finished_at)`; permissions `APPROVAL_INBOX.ACCESS` (all roles with a login), `APPROVAL_REQUEST.SUBMIT`.
`resolveApprovers(stageApprovers, subject, conn, day) → { userIds: number[], missing: string[] }` — DEPT_HEAD/INCHARGE read in-force `department_approvers` rows of `subject.departmentId` (follow a "head of another department" pointer one hop); NAMED_DEPT reads that department's rows; ROLE reads active users holding the role; PERSON is itself. Always removes `subject.employeeUserId`.
- [x] **Step 1:** Tests: `Billing HoD resolves via pointer to Accounts HoD`; `acting incharge in force today is returned, ended one is not`; `the subject's own user is removed`; `empty result reports missing source`; `COUNT 2 with one person found is reported short`.
- [x] **Step 2:** Migration, then resolver (SQL via `departmentApproverRepository`; no new SQL on its tables).

### Task 7: Approval service (submit, decide, advance)
**Files:** Create `services/approvalService.js`, `repositories/requestRepository.js`, `actions/request-actions.js`, `validation/request-validation.js`; Test `test/approval-service.test.js`, `integration/approval-runtime.test.js`.
**Produces:** `approvalService.submit(actor, { documentType, subjectId })` → `{ requestId }` or `{ direct: true }` when `workflowService.findFor` returns null; `.decide(actor, assignmentId, { outcome, comment })`; `.cancel(actor, requestId)`; `.get(actor, requestId)`.
**Rules:** lock request + stage rows `FOR UPDATE`; stage completes per rule (ANY 1, ALL all, COUNT n) and pending assignments are marked CANCELLED; APPROVAL reject ends the request; REVIEW/ACK cannot reject; return sets RETURNED to the submitter; next stage opens (resolver; short or empty → stage HELD); last stage done → status APPROVED and an `approval_executions` row (Task 9 runs it); notify assignees via `notificationService`; audit every change.
- [x] **Step 1:** Tests: `ANY closes the stage on the first approval and cancels the other assignment`; `ALL waits for every approver`; `COUNT 2 of 3 closes on the second`; `a REVIEW stage rejects outcome REJECTED`; `a second decision on a closed stage fails with already decided`; `reject ends the request and later stages never open`; `request keeps the workflow version it started with after an edit`.
- [x] **Step 2:** Implement; verify lint.

### Task 8: Inbox and request detail
**Files:** Create `src/app/(portal)/approvals/{page.js,loading.js,[id]/page.js}`, `features/approval/pages/{inbox-page,request-detail-page}.js`, `components/{inbox-table,request-timeline,decision-panel}.jsx`; Modify `nav.js` (top-level Approvals item); Test `test/decision-panel.test.jsx`, `e2e/approvals-inbox.spec.js`.
- [x] **Step 1:** Tests: `Review shows Reviewed/Return buttons only`, `Acknowledgement shows Acknowledge only`, `reject needs a comment`.
- [x] **Step 2:** Inbox = my pending assignments (incl. delegated) paginated; detail = subject summary, stage timeline, history; implement.

### Task 9: Hook the three document kinds
**Files:** Modify `src/features/employee/actions/{probation-actions.js,employee-actions.js}`, `src/features/employee/pages/renewals-page.js` actions, `approval/constants/document-kinds.js`; Create `services/executionService.js`; Test `test/execution-service.test.js`, `e2e/approval-probation.spec.js`.
**Produces:** `executionService.run(actor, requestId)` — calls `document-kind.onApproved` in its own transaction, sets DONE/FAILED, increments attempts; `.retry(actor, executionId)`. Kinds: `PROBATION_CONFIRMATION` → `probationService.confirm`; `CONTRACT_RENEWAL` → the existing "approve and issue next term" in `employeeService`; `EMPLOYEE_PROFILE` → employee Confirm. Existing buttons call `approvalService.submit` first and run directly only on `{ direct: true }`.
- [x] **Step 1:** Tests: `no workflow → action runs directly as today`; `approved probation request confirms the employee once`; `retry after FAILED is idempotent (term already confirmed → DONE)`.
- [x] **Step 2:** Implement and wire; e2e: probation with stage 1 HoD (another department) → stage 2 HR → employee confirmed.

## Slice 3 — Admin screens
### Task 10: Delegations (migration 0064 part 1)
**Files:** Create `database/migrations/0064_create_approval_delegations_signatures.sql`, `services/delegationService.js`, `repositories/delegationRepository.js`, `actions/delegation-actions.js`, `validation/delegation-validation.js`, `components/delegation-form.jsx`, `settings/approval-delegations/{page.js,new/page.js}`; Test `test/delegation-service.test.js`. Reference: source `delegation-form.jsx`, `delegations-board.jsx`.
**Produces:** `approval_delegations(id, delegator_user_id, delegate_user_id, from_date, to_date, is_active, reason)`; assignments also appear for the delegate (`via_delegation_id`); right `APPROVAL_DELEGATION.{ACCESS,ADD,EDIT}`; users may delegate only their own.
- [x] **Step 1:** Tests: `delegate sees and decides the delegator's assignment within dates`; `ended delegation hides it`; `delegate cannot decide when they are the subject`; `cannot delegate to self`.
- [x] **Step 2:** Implement.

### Task 11: Needs-an-approver screen
**Files:** Create `settings/approval-reassignments/{page.js,loading.js}`, `services/reassignService.js`, `components/reassign-dialog.jsx`; Test `test/reassign-service.test.js`. Right `APPROVAL_REASSIGN.{ACCESS,EDIT}`.
**Produces:** `reassignService.listHeld(actor, filters)`, `.assign(actor, requestStageId, userIds)` (opens the held stage, audited, notifies).
- [x] **Step 1:** Tests: `held stage opens after naming enough approvers for COUNT`; `cannot name the subject`.
- [x] **Step 2:** Implement.

### Task 12: Approval failures screen
**Files:** Create `settings/approval-executions/{page.js,loading.js}`, `components/executions-table.jsx`; uses `executionService.retry`. Right `APPROVAL_EXECUTION.{ACCESS,EDIT}`; Test `test/executions-table.test.jsx`.
- [x] **Step 1:** Test: `Retry shown only for FAILED rows`, shows last error text.
- [x] **Step 2:** Implement (paginated, date-bounded, filter by kind/status).

### Task 13: Signatures
**Files:** Create `settings/approval-signatures/{page.js,loading.js}`, `services/signatureService.js`, `repositories/signatureRepository.js`, `components/signatures-board.jsx`; Test `test/signature-service.test.js`. Reference: source `approval-signatures-board.jsx`. Right `APPROVAL_SIGNATURE.{ACCESS,EDIT}`.
**Rules:** image uploaded through the shared file engine only (virus scan, encryption, one-time link), one active signature per user, replacing creates a new row and switches the old one off; stored `stored_file_id` in `approval_signatures`.
- [x] **Step 1:** Tests: `replacing keeps the old row inactive`; `non-image file is refused`; `a user can only manage own signature unless APPROVAL_SIGNATURE.EDIT`.
- [x] **Step 2:** Implement.

### Task 14: Dashboard
**Files:** Create `settings/approval-dashboard/{page.js,loading.js}`, `services/dashboardService.js`, `repositories/dashboardRepository.js`, `components/dashboard-cards.jsx` (Recharts exists); Test `test/dashboard-service.test.js`. Right `APPROVAL_DASHBOARD.ACCESS`.
**Produces:** `dashboardService.summary(actor, { from, to })` → waiting count, overdue count (stage `due_at` < now and ACTIVE), average hours per workflow, requests by status; date range max 366 days.
- [x] **Step 1:** Tests: `overdue counts only ACTIVE stages past due_at`; `range over 366 days is refused`.
- [x] **Step 2:** Implement.

### Task 15: Close-out
**Files:** Modify `CLAUDE.md` (rule 9: engine rebuilt 2026-11-24 per this design; keep "no generic engine for other modules"), `doc/plan/phase-1-platform-foundation.md` (M3 section: no longer `[removed]`, link this plan), `doc/plan/open-questions.md` (signature use; profile-approval meaning), `Version.MD`; memory notes `approval-engine-removed.md` → update to "rebuilt fresh 2026-11-24".
- [x] **Step 1:** Update docs; tick this checklist.
- [x] **Step 2:** `npm run lint` and `npm run build`; report the test commands for the owner to run (`npm test`, `npm run test:integration`, `npm run test:e2e`).
