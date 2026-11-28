# Leave approval — engine extensions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the approval engine the two generic extensions leave needs: (1) a request whose subject is not an employee term, started by a module inside its own transaction; (2) a stage that is skipped when nobody can act on it.

**Architecture:** The engine already stores `subject_id` (what the document is) apart from `subject_employee_id` / `subject_department_id` (who and where), so extension 1 is a subject-loader registry plus an in-transaction `approvalService.start()` for kinds a module sends itself. Extension 2 is one flag on workflow stages, copied onto each request's stages, plus a `SKIPPED` stage status handled in `openStage`. No leave kind, table or handler is added here (that is plan LR1).

**Tech Stack:** Next.js 16 server code (JavaScript), MySQL 8 via `mysql2/promise`, zod, vitest.

**Spec:** [`design-hrm-leave-requests-and-approval.md`](./design-hrm-leave-requests-and-approval.md) ("Approaches for approval", engine gaps 1-2). Owner approved both extensions 2026-11-25.

## Global Constraints

- CLAUDE.md rules 1-17. Layering Server Action -> service -> repository; repositories hold SQL only. JavaScript only, no classes, no new npm package.
- **Tests are written, never run** (CLAUDE.md "Tests: write them all, run none until approved"): every test step below is "write", with the command to report. Do not run `npm test`, `test:integration` or `test:e2e`. No browser / Playwright.
- **The migration is created but NOT applied** (`npm run db:migrate` is not run): the owner sees it first (CLAUDE.md "changing the DB schema").
- The existing three kinds (`EMPLOYEE_PROFILE`, `PROBATION_CONFIRMATION`, `CONTRACT_RENEWAL`) must behave exactly as before; their code paths and tests are not edited except to pass the new column through.
- Published workflow versions never change (rule 7/9); the new flag is part of a stage in a version and defaults to `0`, so every existing version keeps its behaviour.
- Final gates: `npm run lint` and `NODE_ENV=production npm run build` (plain build fails in this shell), `Version.MD` entry (Keep a Changelog, under `## [Unreleased]`), phase checklist line.

## Review Focus

- A skippable stage that is the **last** stage: it can never be skipped (a request must end at a real decision). Validation refuses publishing it; `openStage` holds it instead of skipping if it is reached anyway. Pinned in Tasks 2 and 3.
- **Two skippable stages in a row**, or a skip followed by a stage that is itself held: the request must keep moving to the next opened stage and never end APPROVED with nobody having approved. Pinned in Task 3.
- A stage with a skip flag whose approvers exist (head set, applicant is not the head): **must not skip**. Pinned in Task 3.
- A stage skipped because the only approver is the applicant: the **timeline shows why** (reason text), and the audit row records it. Pinned in Task 3.
- A module-sent kind submitted through the employee-style `submit()` (bypassing the module's own check): refused. Pinned in Task 4.
- Two leave-like requests for the same employee at once: allowed because the subject is the application id (the `open_key` already includes `subject_id`). Pinned in Task 4.

---

### Task 1: Migration 0079 — the stage flag and the SKIPPED status

**Files:**
- Create: `database/migrations/0079_approval_stage_skip.sql`
- Modify: `src/features/approval/integration/approval-schema.test.js`

**Interfaces:**
- Produces: column `approval_workflow_stages.skip_if_no_approver TINYINT(1) NOT NULL DEFAULT 0`; column `approval_request_stages.skip_if_no_approver TINYINT(1) NOT NULL DEFAULT 0`; `approval_request_stages.status` ENUM gains `'SKIPPED'` (the reason is stored in the existing `held_reason` column).

- [ ] **Step 1: Write the migration** following the header style of `0063` (file name, what / why, tables touched) with three `ALTER TABLE` statements: add the two columns (`AFTER due_days`), and `MODIFY status ENUM('WAITING','ACTIVE','DONE','HELD','SKIPPED') NOT NULL DEFAULT 'WAITING'`. Header must say: reason of a skipped stage is kept in `held_reason`; existing rows keep `0`; not applied until the owner has seen it.
- [ ] **Step 2: Write the integration test** in `approval-schema.test.js` (a new `it`, same style as the file's existing column checks): both columns exist with default `0`, and `approval_request_stages.status` accepts `'SKIPPED'` (insert a stage row inside the test's transaction pattern the file already uses, or read `INFORMATION_SCHEMA.COLUMNS.COLUMN_TYPE` and assert it contains `'SKIPPED'`).
- [ ] **Step 3: Do not apply or run.** Note the command for the owner: `npm run db:migrate` then `npx vitest run --config vitest.integration.config.mjs src/features/approval/integration/approval-schema.test.js` (use the integration command from `package.json`).

---

### Task 2: Definition side — the "skip when nobody can act" flag on a workflow stage

**Files:**
- Modify: `src/features/approval/validation/workflow-validation.js` (`stageSchema`, `checkStages`)
- Modify: `src/features/approval/repositories/workflowRepository.js` (`insertStage`, `listStages`)
- Modify: `src/features/approval/services/workflowService.js` (`loadVersion` stage mapping; the draft copy path that duplicates stages, if it maps fields explicitly)
- Modify: `src/features/approval/components/workflow-manage-editors.jsx` (`stagesFromVersion`, `stagesToPayload`, the existing "Mandatory step" checkbox label at ~line 277)
- Test: `src/features/approval/test/workflow-validation.test.js`, `src/features/approval/test/workflow-service.test.js`

**Interfaces:**
- Consumes: migration 0079 (Task 1).
- Produces: stage objects everywhere in the definition side carry `skipIfNoApprover: boolean` (zod default `false`); `workflowRepository.listStages` rows carry `skip_if_no_approver`; `loadVersion().stages[i].skipIfNoApprover` (boolean) — Task 3 and `approvalService.submit` read it from `workflowService.loadVersionById`.

- [ ] **Step 1: Write failing tests (not run).** In `workflow-validation.test.js`: `stageSchema` defaults `skipIfNoApprover` to `false`; accepts `true`; `checkStages` returns `{ stageNo: 2, message: "Stage 2 is the last stage, so it cannot be skipped. Tick \"Mandatory step\" on it." }` when the **last** stage has `skipIfNoApprover: true`; returns no issue when only a non-last stage has it. In `workflow-service.test.js`: a saved draft round-trips `skipIfNoApprover` (repo mock `insertStage` receives it; `loadVersion` maps `skip_if_no_approver: 1` to `true`).
- [ ] **Step 2: Implement** `skipIfNoApprover: z.boolean().default(false)` in `stageSchema`; in `checkStages` add the last-stage issue (message text exactly: `Stage N is the last stage, so it cannot be skipped. Tick "Mandatory step" on it.`). Pass the value as `s.skipIfNoApprover ? 1 : 0` in `workflowRepository.insertStage` (add the column to the INSERT) and select it in `listStages`; map `skipIfNoApprover: Number(s.skip_if_no_approver) === 1` in `loadVersion`.
- [ ] **Step 3: Editor.** Reuse the existing design-only **"Mandatory step (not active yet)"** checkbox (state key `mandatory`, default `true`): make it active — label `Mandatory step`, help text `Untick to skip this step when nobody can act on it (for example the person applying is the head of the department). The last step is always mandatory.`; `stagesFromVersion` sets `mandatory: !s.skipIfNoApprover`; `stagesToPayload` sends `skipIfNoApprover: step.mandatory === false`; the checkbox is disabled on the last stage (and forced `true` there). Strict shadcn: keep `Checkbox` + `FieldLabel`.
- [ ] **Step 4: Verify** `npm run lint` passes. Report the test command: `npx vitest run src/features/approval/test/workflow-validation.test.js src/features/approval/test/workflow-service.test.js`.

---

### Task 3: Runtime side — copy the flag, skip a stage, show why

**Files:**
- Modify: `src/features/approval/repositories/requestRepository.js` (`insertStage`, `listStages`, `getStageForUpdate`; new `skipStage`)
- Modify: `src/features/approval/services/approvalService.js` (`submit` stage copy loop; `openStage`)
- Modify: `src/features/approval/components/request-timeline.jsx` (`STAGE_STATUS` map, reason line)
- Test: `src/features/approval/test/approval-service.test.js`, `src/features/approval/integration/probation-approval.test.js` (or a new `src/features/approval/integration/stage-skip.test.js`)

**Interfaces:**
- Consumes: Task 1 columns; Task 2's `version.stages[i].skipIfNoApprover`.
- Produces: `requestRepository.skipStage(stageId: number, reason: string, conn): Promise<void>` — sets `status = 'SKIPPED'`, `held_reason = reason (max 255)`, `opened_at` / `closed_at` to now; `insertStage(requestId, { ..., skipIfNoApprover })` stores the flag; `listStages` / `getStageForUpdate` rows carry `skip_if_no_approver`; `openStage` returns `{ held: boolean, skipped?: boolean }`.

- [ ] **Step 1: Write failing unit tests (not run)** in `approval-service.test.js` (existing mocking style; add `skipStage` to the `requestRepository` mock). Cases: (a) stage 1 `skip_if_no_approver: 1`, its only approver source is `DEPT_HEAD`, the head's user id equals the employee's `user_id` (500) -> `repo.skipStage` called with a reason containing `the HoD of the employee's department`, stage 2 opened (`activateStage` for stage 2), `holdStage` not called, an audit row mentions the skip; (b) same stage but the head is another user (31) -> **not** skipped, activated normally; (c) stage 1 and stage 2 both skippable, stage 3 normal -> both skipped, stage 3 opened; (d) the **last** stage has the flag and nobody is found -> held (`holdStage`), never skipped, request not APPROVED; (e) a stage without the flag and nobody found -> held, as before (existing behaviour unchanged).
- [ ] **Step 2: Implement** `requestRepository.insertStage` (add `skip_if_no_approver` column and value `stage.skipIfNoApprover ? 1 : 0`), select the column in `listStages` and `getStageForUpdate`, add `skipStage`. In `approvalService.submit`'s stage-copy loop pass `skipIfNoApprover: stage.skipIfNoApprover`. In `openStage`, after `resolveApprovers`: if `userIds.length === 0` **and** `Number(stage.skip_if_no_approver) === 1` **and** a later `WAITING` stage exists (`repo.listStages`) -> `repo.skipStage(stage.id, \`Skipped: nobody could act (${missing.join("; ")}).\`, conn)`, set the request's `currentStageNo` to the next stage via the existing `advance(conn, request, stage.stage_no)` path, write one audit row (`UPDATE`, summary `Approval request N: stage K skipped (reason)`), return `{ held: false, skipped: true }`. Otherwise unchanged. Keep `advance` as the only place a request becomes APPROVED.
- [ ] **Step 3: Timeline.** Add `SKIPPED: { label: "Skipped", className: "border-transparent bg-muted text-muted-foreground" }` to `STAGE_STATUS` and show `stage.heldReason` as a muted line for `SKIPPED` (as it already does in destructive style for `HELD`). `approvalService.get` already returns `heldReason` and `status`; no change there.
- [ ] **Step 4: Write the integration test (not run)** `stage-skip.test.js` in the style of `probation-approval.test.js`: a two-stage workflow (stage 1 `DEPT_HEAD` skippable, stage 2 `ROLE` HR) where the head is the employee's own login -> after `submit`, stage 1 is `SKIPPED` with a reason, stage 2 is `ACTIVE` with the HR assignments, request `PENDING`; approving stage 2 ends the request `APPROVED` with one execution row.
- [ ] **Step 5: Verify** `npm run lint`. Report the commands for the unit and integration files.

---

### Task 4: A request about something that is not an employee, started by a module

**Files:**
- Create: `src/features/approval/services/subjectLoaders.js`
- Modify: `src/features/approval/services/approvalService.js` (`loadSubject`, split `submit`, new `start`)
- Modify: `src/features/approval/constants/document-kinds.js` (header comment for the new `moduleSubmits` field only; no new kind)
- Test: `src/features/approval/test/approval-service.test.js`, `src/features/approval/test/document-kinds.test.js`

**Interfaces:**
- Produces: `subjectLoaders: Record<string, (subjectId: number, conn) => Promise<Subject | null>>` where `Subject = { employeeId, campusId, userId, departmentId, organizationId, employmentCategoryId, summary }` (the shape `loadSubject` returns today); the entry `employee` is today's logic moved from `loadSubject`. A later module adds its own entry (leave adds `leave_application` in plan LR1).
- Produces: document-kind field `moduleSubmits: true` — the kind has no `submitPermission`; only its owning module starts it, after its own authorization.
- Produces: `approvalService.start(conn, actor, { documentType: string, subjectId: number, payload?: object }): Promise<{ requestId: number, requestNo: number }>` — runs **inside the caller's transaction** (no `withTransaction` of its own, no `requireScope`); refuses a kind without `moduleSubmits`; refuses with `errors.validation("No workflow created for <label>. Create one under Settings → Approval workflows.")` when no workflow matches (a module-sent kind is never "direct"); refuses a subject outside the actor's campus with `errors.notFound`; refuses a duplicate open request for the same `subjectId` with `errors.conflict`. `approvalService.submit` refuses a `moduleSubmits` kind with `errors.validation("This request is sent from its own screen.")`.

- [ ] **Step 1: Write failing unit tests (not run).** In `approval-service.test.js`, `vi.mock` the document-kinds module's lookup so a test kind `{ code: "TEST_MODULE_KIND", label: "Test", subjectType: "test_subject", moduleSubmits: true }` exists, and set `subjectLoaders.test_subject = vi.fn(async () => ({ employeeId: 55, campusId: 1, userId: 500, departmentId: 10, organizationId: 1, employmentCategoryId: 7, summary: "LV-2027-000001" }))`. Cases: `start` creates the request with `subject_type: "test_subject"` and `subjectId` as given, copies the stages, opens stage 1 and returns `{ requestId, requestNo }`; `start` with no matching workflow throws the "No workflow created" validation; `start` for a kind without `moduleSubmits` throws; `start` with a subject in another campus throws not-found; `submit` on the module kind throws "sent from its own screen"; **two** `start` calls with different `subjectId` for the same employee both succeed (`findOpenForSubject` mock returns `null` for each), a second with the same id throws conflict. In `document-kinds.test.js`: the three existing kinds have no `moduleSubmits` and still have a `submitPermission`.
- [ ] **Step 2: Implement** `subjectLoaders.js` exporting the `employee` loader (move the body of today's `loadSubject` there unchanged; it imports `subjectRepository`). `loadSubject(kind, subjectId, conn)` becomes: `const load = subjectLoaders[kind.subjectType]; if (!load) throw new Error(\`No subject loader for ${kind.subjectType}\`); return load(subjectId, conn);`. Extract the request-creation body of `submit` (version load, request number, `insertRequest`, stage copy, `SUBMITTED` action, audit, `openStage` of stage 1) into one internal `createRequest(conn, actor, kind, data, subject, match)` used by both `submit` and `start`; `submit`'s behaviour for the existing kinds must stay byte-for-byte (switch, "No workflow created", direct result, scope check, duplicate handling including `isDuplicateEntryError`). `start` does the module path described above; wrap its insert so a duplicate-key error becomes the same conflict message.
- [ ] **Step 3: Document the field** in the `document-kinds.js` header comment: `moduleSubmits: true` = no `submitPermission`, started only through `approvalService.start()` by the owning module.
- [ ] **Step 4: Verify** `npm run lint`. Report: `npx vitest run src/features/approval/test/approval-service.test.js src/features/approval/test/document-kinds.test.js`.

---

### Task 5: Wrap-up — documents, changelog, gates

**Files:**
- Modify: `doc/plan/design-hrm-leave-requests-and-approval.md`, `doc/plan/phase-1-platform-foundation.md`, `Version.MD`

**Interfaces:** none.

- [ ] **Step 1: Correct the design doc.** In "Approval, debit, cancellation": the debit runs in the kind's **execution handler** (its own retriable transaction after the final approval commits, `executionService.run`), not in the decision's transaction; a failed debit (for example the balance no longer covers) shows on the existing "Approval failures" screen and the application stays PENDING until it succeeds. Also state in "What exists" that the engine extensions are built (this plan) and that the request's `subject_employee_id` / `subject_department_id` carry the employee and department while `subject_id` is the application.
- [ ] **Step 2: Phase checklist and changelog.** Add one line under the leave items in `phase-1-platform-foundation.md` pointing to this plan (`[x]` when Tasks 1-4 are done, migration `0079` noted as **not applied**); add under `## [Unreleased]` in `Version.MD`: `- feat(approval): workflow stages can be skipped when nobody can act ("Mandatory step" unticked); approval requests can be about a record other than an employee (used by leave next)`.
- [ ] **Step 3: Gates.** Run `npm run lint` and `NODE_ENV=production npm run build`; both must pass. Final report to the owner lists: files changed, migration `0079` **not applied** (command), tests written and **not run** with the exact commands: `npx vitest run src/features/approval/test` and the integration command from `package.json` for `src/features/approval/integration`.
