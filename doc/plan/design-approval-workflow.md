# Design — Approval workflow (fresh build)

Status: **DRAFT, waiting for owner approval** (2026-11-24). Nothing is built. Replaces the removed engine (2026-11-23); that engine is not reused.
Reference for look and feel only: the Indo Africa Steel ERP (`D:\00_indo_aftric_steel`, `src/features/approval`, six screens under Settings).

## Why
The owner wants to create each approval workflow by hand and assign its stages, per kind of document. Documents appear in the workflow
screen by themselves; several workflows can exist for one document kind. First three kinds: **Employee profile**, **Probation
confirmation**, **Contract renewal**. Example: Probation confirmation = stage 1 "HoD or incharge of the employee's department", stage 2
"HR approval — confirm". A department's head can sit in another department (Billing's HoD is in Accounts), so approvers come from an
explicit HoD / incharge / acting-incharge list per department, not from where the person works.

## Goals
- A workflow builder: pick document kind, name, stages in order; per stage pick who approves (sources below), any-one or all, optional due days.
- Several workflows per kind, chosen by scope (organization / department / employment category; most specific wins, one default).
- Approvers decide from an inbox; every decision is audited and append-only; approved documents then run their own action.
- Six admin screens modelled on the source project: workflows, signatures, dashboard, approvals needing an approver, approval failures, delegations.
- A page to mark each department's HoD, incharge and acting incharge.

## Non-goals
- No general "any module" engine, no worker, no queue, no escalation or reminders (later, if asked). No parallel stages, no stage branching by conditions.
- The old engine's code, tables, permissions, settings stay removed. No ERP document kinds (purchase, GRN, scrap).

## Approach (chosen by owner: option 2)
Fresh small engine; UI shapes copied from the source (builder, stage editor, signature board, delegation form). A **registry of document kinds**
(one file): code, label, how to read its facts, who the subject employee/department is, and the "on approved" action. Adding a kind = one
registry entry. Rejected: porting the 90-file ERP engine (procurement-coupled), and workflows-only without an inbox (nothing could run).

## Stage approver sources (my call; the list is data in one constants file)
1. HoD of the subject employee's department   2. Incharge / acting incharge of that department
3. HoD or incharge of a **named department** (the Billing-in-Accounts case)   4. A role (e.g. HR_MANAGER)   5. A named person.
Resolved when the stage opens, from `department_approvers` (dated HEAD / INCHARGE rows, person or "head of another department", already built;
HEAD, INCHARGE and an acting incharge = INCHARGE row with a note and dates). An approver is never the subject employee. Nobody found → the request is
held in **needs an approver** and an admin names one.

**Stage type (owner, 2026-11-24)** — each stage is one of:
- **Approval** — approve / reject / return. Reject ends the request.
- **Review** — the reviewer reads and records "reviewed" with a comment, or returns it for correction. No reject (my call); a review stage never ends the request.
- **Acknowledgement** — the person only confirms they have seen it ("acknowledged"). Cannot reject or return (my call). Normally used for "inform HR / the HoD".

**Who completes a stage when it has several approvers (owner, 2026-11-24):** per stage, one of
- **Any one** (default) · **All of them** · **A set number** (N of M, N chosen on the stage; N may not exceed the people found — if fewer are found than N the stage is held in *needs an approver*).
Once enough people have acted the stage closes; the others' pending assignments are cancelled (recorded, not deleted). For Approval stages one reject by anyone ends the request (my call).

## Data (new migrations, numbers after 0061; owner applies `0061` first — it drops the old tables)
`approval_workflows` (document_type, name, scope ids, is_active, current_version) · `approval_workflow_versions` + `approval_workflow_stages` (stage_type APPROVAL/REVIEW/ACKNOWLEDGEMENT, completion_rule ANY/ALL/COUNT, required_count)
(append-only: every edit is a new version; running requests keep theirs) · `approval_requests` (document_type, subject_type/id — no FK, validated by
the service —, workflow version, status, requested_by) · `approval_request_stages` · `approval_assignments` · `approval_actions` (append-only) ·
`approval_delegations` (dated) · `approval_executions` (result of the "on approved" action: DONE / FAILED, attempts) · `approval_signatures`
(file via the shared file engine). Reuses `department_approvers`, `notifications`, `audit_events`. Exact DDL goes in the plan.

## Behaviour
- **Submit:** the three existing screens ("Confirm profile", "Confirm probation", "Approve and issue next term") become "Send for approval" when an
  active workflow matches; **with no active workflow they keep acting directly as today** (my call — nothing breaks before workflows exist).
- **Decide:** per stage type (above); comment required on reject and return; the last stage completing opens the execution.
- **Execution:** after the final approval commits, the kind's action runs (calls the existing `probationService.confirm`, the renewal "issue next term" service, the
  employee confirm) in its own transaction and is logged in `approval_executions`; a failure shows on **Approval failures** with a retry button. No worker.
- **Delegation:** a dated hand-over; assignments of the delegator also reach the delegate; both recorded in the audit.
- **Dashboard:** waiting, overdue (from stage due days), average time per workflow; bounded by date, paginated lists.
- **Authorization:** per record on the server: permission + data scope. Rights `APPROVAL_WORKFLOW.*`, `APPROVAL_SIGNATURE.*`, `APPROVAL_DASHBOARD.ACCESS`,
  `APPROVAL_REASSIGN.*`, `APPROVAL_EXECUTION.*`, `APPROVAL_DELEGATION.*`, `APPROVAL_INBOX.ACCESS`, `DEPARTMENT_APPROVER.MANAGE`; seeded to the admin roles, HR sees inbox + HoD page. **Touches authorization — needs your OK.**

## Screens (under Settings; inbox top level) — my call on paths
`/settings/approval-workflows` (+ new / edit / versions) · `/settings/approval-signatures` · `/settings/approval-dashboard` ·
`/settings/approval-reassignments` · `/settings/approval-executions` · `/settings/approval-delegations` · `/settings/department-approvers`
(new HoD / incharge page) · `/approvals` (inbox + request detail, **added by me**: approvers need somewhere to decide). Strict shadcn, theme tokens, light/dark, mobile.
The user asked for the source's exact URLs (`/approval-workflows` …); Ahanex puts settings screens under `/settings/…` — say if you want the short URLs instead.

## Assumptions to confirm (also go to `open-questions.md`)
- "Employee profile approval" = a new employee's completed profile is approved before the employee is confirmed (the gate removed on 2026-11-23, now back as a workflow). **Confirmed by owner 2026-11-24.**
- Signature = a scanned image per approver, stored through the file engine; shown on the approval record (not yet printed on documents).
- Workflow edits never change a running request.

## Build order (plan file to follow once this is approved)
S1 HoD page + engine core (tables, registry, workflow builder, versions) → S2 submit / inbox / decide / audit / notifications + the three kinds hooked in → S3 delegations,
reassignments, executions, signatures, dashboard. Tests written for each slice, **not run** until you approve. Lint + build before each hand-over; `Version.MD` entry.
Also on approval: update CLAUDE.md rule 9 and the stale "removed" notes in the phase plan / memory.
