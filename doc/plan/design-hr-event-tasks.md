# Design — HR event tasks on a shared task engine (slice 1)

Status: **draft for approval** · 2026-11-22 · Nothing is built until this is approved.
Approach chosen by the product owner on 2026-11-22: **A — a real, generic task engine with rules stored as data**, built in slices.
Builds on: the HR automation worker (`design-hr-automation.md`, applied 2026-11-22), seniority levels (`design-seniority-levels.md`, applied).
The planned M4 task engine (`doc/plan/phase-1-platform-foundation.md` §M4) is the home of the tables; this slice builds the part of it that HR events need.

## Intent and why

HR must act on dates that matter (a probation ends, a contract ends) before they pass, and nothing today reminds anyone: a probation
that is not reviewed is only found after the fact. The owner's example: *Anu's probation ends on 25-11-2026; ten days before, the
system turns it into a task that the HR department's senior people can see and take; it reminds every day until it is done; a senior
assigns it to an employee or does it themselves; doing the work (recording the final review, confirming, or extending) closes the
task by itself; finishing before the end date is recorded as "done before time" on that employee's card.* An extension moves the end
date, so a new task appears ten days before the new end. The same rule serves contract (term) end. A mobile app follows later, so
everything is a service with no logic in screens.

## Goals

1. A generic task engine: tasks, assignees, status history, and a link back to the record that caused the task (rule 8: a polymorphic
   link, no foreign key, validated by the service).
2. **Rules as data:** a table of event rules; two seeded now — **probation end** and **contract (term) end**, each "10 days before",
   editable later without a release.
3. The daily worker (existing) creates tasks from the rules, **never twice for the same record and end date**.
4. **Automatic closing by the real action:** recording the final review, confirming or extending a probation, or approving the next
   term / marking the employee as left for a contract end, closes the matching task **in the same transaction** as that action; a daily
   sweep is the safety net. "Done before time" is the exact timestamp compared with the end date.
5. Reminders until complete: **one in-app reminder per day** per responsible person (the assignee; while nobody has taken the task,
   the department's senior people), through a notification engine whose first channel is the existing bell. Later channels (e-mail, push
   for the mobile app) plug into the same service.
6. Who sees what is decided on the server, per record (rule 3). A senior person of the department assigns or takes a task; the
   assignee works it; a task never changes hands without a history row.

## Non-goals / anti-goals

- **Not in this slice:** the employee-card record of on-time work and the HR head's scorecard (slice 2, designed on top of the
  `completed_at` / `due_on` / outcome this slice stores), appraisals and rankings, the mobile app, other event rules (documents,
  trainee end, ...), subtasks/checklists/dependencies/SLA/escalation/recurring generators of the full M4, the Task module's existing
  design screens (they stay on sample data until their own slice).
- **No automatic judgement of people.** Slice 1 only stores facts (who held the task, when it was done, whether before the end date).
- A task must never be closed because a date passed; it closes only through the real action (or an explicit manual close with a reason).
- No new npm package; no mobile code; no push/e-mail sending in this slice.

## Constraints

CLAUDE.md rules 1 (a user is not an employee), 2 (one owner service per engine), 3 (server-side per-record authorization with data
scope), 5-8 (one transaction, audit in it, append-only history, polymorphic links validated), 16 (paginated lists); schema changes
need approval and the migration is shown before applying; tests are written, **not run**, until approved; the worker's per-row
transactions and System actor (`{ id: null }`) pattern is reused; the module hook (`worker/register.mjs`) lets worker code import services.

## Approaches considered (owner picked A)

- **A. Generic task engine + rules as data — chosen.** One engine for every later module; rules editable; closing is exact.
- B. An HR-only list of work items: quicker, duplicates the engine we must build anyway, and is thrown away. Rejected.
- C. Create tasks when a page is opened, no worker: cannot remind anyone. Rejected.
- Closing: by the action in the same transaction (**chosen**) vs only a daily sweep (a task could stay open a day and "done before time"
  would be wrong); the sweep stays as a safety net.

## Design

### Data (new; each migration shown to the owner before applying)
- `tasks(id, campus_id, department_id, title, status ENUM('OPEN','DONE','CANCELLED'), due_on DATE, source_module, source_id, source_key,
  opened_at, completed_at, completed_by, outcome, created_by, ...)` — `UNIQUE(source_module, source_id, source_key)` is the idempotency
  key (`source_key` = the end date, so an extended probation gets a NEW task and the same date never gets two).
- `task_assignees(id, task_id, employee_id, role ENUM('OWNER'), assigned_at, assigned_by, ended_at)` — history, never updated in place
  (one active OWNER per task).
- `task_status_history(id, task_id, from_status, to_status, changed_at, changed_by, reason)` — append-only.
- `task_rules(id, campus_id, code, event_type ENUM('PROBATION_END','TERM_END'), lead_days, department_id, is_active, ...)` — seeded
  per organization (see "Open" below).
- Notification engine (M3b, minimal): `notifications(id, user_id, title, body, href, created_at, read_at, source_module, source_id)`;
  the bell's `notificationService.getSummary` reads it. A reminder is one row per person per day (`UNIQUE(user_id, source, day)`).
- **User ↔ person link** (rule 1, needed so a reminder reaches a login): `person_user_links(person_id, user_id)` unique both ways, set by
  an administrator on the user screen, audited.
- Rights: `TASK.EVENT.VIEW|ASSIGN|COMPLETE`-style codes added to the catalogue (names fixed in the plan), campus/department scoped like
  `HR.RENEWAL.*`; the Task module access `TASK.ACCESS` already exists.

### Services (one owner each)
- `taskService` (owner of tasks/assignees/history): `createFromSource`, `assign`, `take`, `completeForSource(conn, actor, source, outcome)`
  (called inside the probation and renewal/leave transactions), `listForActor`, `get`; every method authorizes and audits in its own transaction
  or the caller's.
- `taskRuleService` + the worker step `runTaskRules` (in `hrDailyJob`): for each active rule, find the events whose date minus
  `lead_days` is today or earlier and that have no task for that end date yet; create the task in the rule's department with the
  employee's name and end date in the title; log in `job_runs.summary`.
- `notificationService`: `remind(conn, ...)` writes the per-day reminder; the worker step `runTaskReminders` creates them for every open
  task (assignee, or the department's seniors while unassigned); the bell reads them; mark-as-read.
- Closing hooks: `probationService.recordReview(FINAL)/confirm/extend`, `employmentService.issueNextTerm/endEmployment` call
  `taskService.completeForSource` in their transaction; a daily sweep completes any open task whose source record no longer matches
  (end date moved, term gone) with outcome `SOURCE_CHANGED`.

### Who sees and does what (my proposal; see Open)
- An unassigned task is visible to the **senior people of its department** (designations with seniority rank >= 40 via the seniority
  levels); they may assign it to any employee of the department or take it. An assigned task is visible to its owner and to the seniors.
- The task's screen shows the employee, the end date, the days left, and a link to the probation / renewal action.

### Screens (slice 1)
My tasks (assigned to me) and a Pool list for seniors (unassigned) with "Take" and "Assign..."; the bell shows the reminders; the
existing probation card and Renewals page get a small "Task open: due in N days" chip. The Task module's design screens stay as is.

## Left to the builder
Table/index names beyond those above, the exact right codes, screen layout within the shadcn standard, test names, how the worker
step is chunked (bounded per run), and `Version.MD` / checklist updates.

## Open for the owner (need an answer before the plan)
1. **Who sees an unassigned task:** every employee of the HR department, or only its senior people (rank >= 40)? (Proposal: seniors
   only, since they assign; staff see tasks assigned to them.)
2. **Which department is "HR" for each organization?** The system needs one explicit department per organization that receives these
   tasks (proposal: a department chosen on each rule row, seeded for the organizations that have one).
3. **Reminders need a login:** an employee with no linked user cannot be reminded. Proposal: administrators link a user to a person on
   the user screen; until linked, the department's linked seniors are reminded instead.

## Answers from the builder check (2026-11-22) — my calls, please check
- **Rule per organization (check Q2).** `task_rules` gets `organization_id`; there is one rule row per (event, organization) with the receiving
  `department_id`. An organization with no rule row gets no tasks; the worker counts `skippedNoRule` in its run summary and the rules
  screen shows the organizations without a receiving department.
- **Who may act and who is recorded (Q4).** Anyone holding the existing HR right for the action may perform it and so close the task.
  `completed_by` is the actor. If the task was unassigned at that moment, the actor is recorded as OWNER in `task_assignees` at the
  moment of completion, so "who did it" is always a person; slice 2 reads the OWNER at completion as the person who held the task.
- **Source identity and outcomes (Q5).** PROBATION_END: `source_module = 'EMPLOYEE_PROBATION'`, `source_id` = the term's employee id,
  `source_key` = the probation end date. TERM_END: `source_module = 'EMPLOYEE_TERM'`, `source_id` = the term's employee id, `source_key`
  = `term_end`. Outcomes: `DONE_BEFORE_TIME` (completed on a day before the end date), `DONE_ON_TIME` (on the end date),
  `DONE_LATE` (after it), `SOURCE_CHANGED` (the daily sweep found the source gone or moved without an action, e.g. a data
  correction), `CANCELLED`. **A probation extension is a closing action:** the old task completes with the time-based outcome and the new
  end date creates a new task (the sweep never relabels it). A contract end closes by approving the next term or by marking the person
  as left. **No manual close in slice 1** (only these actions and the sweep).
- **Authorization of "senior" (Q3).** Both are required: the right (`TASK.EVENT.ASSIGN`) grants the capability and the person's current
  effective-dated department and designation rank (>= 40, from the seniority levels) decides which department's pool they see;
  a user holding the right campus-wide (an administrator) sees every pool. Rights are scoped like `HR.RENEWAL.*`.
- **Assignee scope (Q7).** A senior may assign only to an active employee of the task's own department who has a linked user (so the
  task can actually be seen and reminded); otherwise the assignment is refused with a clear message.
- **Reminders (Q8).** Once a task is assigned, only the OWNER is reminded; while unassigned, the department's seniors are. One reminder
  per person per day, every calendar day (no weekend/holiday calendar yet), no snooze in slice 1.
- **Unreachable people (Q6).** No automatic fallback person. The pool screen shows "N open tasks nobody can be reminded about (no linked
  user)" and the worker summary counts `unreminded`. `person_user_links` is new. Setting it is an administrator action on the user
  screen using the existing user-management rights; it does **not** change login, sessions or the authorization code, but it is a
  user-admin change and is therefore flagged here for your explicit approval (CLAUDE.md "touching auth").

## Backlog on first run (check Q1) — needs the owner's choice
On the live data today: 17 unconfirmed probations and 16 contracts are already past their end date; 38 and 28 fall due within the next
10 days. Proposal: the first run also creates tasks for the 33 past-due items, marked `backlog = 1` (shown as overdue "at go-live" in the
pool, **excluded from slice 2's performance counts** so nobody is marked late for a task they never had), so the existing backlog is
cleared once and then the engine only creates tasks from end dates inside the lead window.
