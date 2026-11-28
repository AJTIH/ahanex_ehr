# Design — Missed-punch regularisation and one-hour permission requests (release AR1)

Status: **approved 2026-11-25 (owner: "go with yours" to C1-C5); BUILT 2026-11-26** · Migration `0083` applied; nothing is committed (the owner commits). A head of department's own one-hour request is the separate kind `ONE_HOUR_HEAD` (added after the review: one kind could not send it to the Head of HR). Source of the rules: **HR Policy - TMC Draft 2**
(`design_templates/hr_Policy/`): "One hour permission" (p. 34), "Attendance punching" (missed punch and the regularisation approval matrix), "Attendance locking"
(pp. 37-38). A **draft**: every number is read from a setting, never written in code. Integliqo is a reference only.
Builds on: the approval engine (document kinds, skippable stages, close / execution handlers), the leave module (`plan-hrm-leave-requests-lr1.md`: the pattern of an
application that starts an approval request inside its own transaction), the attendance day engine (`src/features/attendance/rules/`), UA and the "regularise within" days
(`plan-hrm-leave-attendance-codes-lr3.md`), the HR policy settings (`hr.one_hour_per_year` 6, `hr.one_hour_per_month` 1, `hr.regularize_level1_max` 3,
`hr.regularize_level2_max` 6, `hr.attendance_lock_day` / `_time`), and HR's attendance codes **MPP** ("Miss punch request present") and **OHP** ("One hour request present"),
which are already in the code list but are produced by nothing yet.

## Intent and why

Today a forgotten punch can only end as **A** and then **UA**, and an employee cannot ask to leave an hour early inside the system. The policy gives both a formal route:
a missed punch is "treated as an unauthorised absence unless regularised within prescribed limits", and a one-hour permission needs "prior approval from the immediate
supervisor". This release adds the **two request forms**, sends each through the approval engine, and makes an approved request show on the attendance sheets with HR's
codes (MPP, OHP). A request still waiting never turns the day into UA.

## Goals

1. **Missed-punch request** (employee, for their own day): pick the day, say which punch was missed (in, out or both), the time they came / left, and why. The screen shows
   before sending: how the day reads now, the **last day it can be asked for**, which request this is in their employee year (for example "2 of 6"), and **who will approve it**.
2. **One-hour request** (employee, for their own day): pick a working day, say why. The screen shows the permitted hour (the last hour of that day's shift), how many
   this year (for example "2 of 6") and this month, and who will approve it.
3. **Rules enforced on the server**, each number from a setting (see "Rules").
4. **Approval** through the existing engine, kinds chosen by the matrix; an approved request changes how the sheets read the day; rejected / returned / withdrawn frees it.
5. **Attendance link:** MPP and OHP appear on My attendance, Team attendance and the Attendance report; a waiting request keeps the day as A with a note and never lets it be UA.
6. Everything audited, every list paginated and date-bounded.

## Non-goals (later releases)

HR / HOD **apply on behalf** for either request, the HR / HOD lists and the monthly consolidated report to management (2nd of the month), the on-duty request (ODP) and the
"HOD marks on duty" flow, a management exception after the attendance lock (done outside the system for now), payroll effects of A / UA, the 11:00 reminders.
**Anti-goals:** a policy number written in code; a request without the server checking the employee is the signed-in person's own; a second approval inbox; a stored
attendance value (the sheets stay derived; a request is a record, not a copy of a day).

## Rules (HR Policy -> system)

**Missed punch**
| Policy text | What the system does |
| --- | --- |
| A missing biometric or ID-card punch is a missed punch, treated as unauthorised absence unless regularised | The day reads A / UA (already built); an approved request makes it **MPP**, a waiting one keeps A with a note |
| Submit in the HRMS within **two days** of the shift date, or by the 1st of the next month, whichever is earlier | The same deadline the sheets use for UA: `regulariseDeadline(date, hr rule's "regularise within" days)`; after it the form refuses with the last day shown |
| Needs justification | Reason, 3-500 characters; the time came / left is asked too |
| Approval matrix by the number of regularisations **per employee year**: up to 3 = HOD, HR; 3 to 6 = HOD, HR, IT, SMO; more than 6 = HOD, HR, IT, SMO, Management | Approval kinds `MISSED_PUNCH` (HOD, HR), `MISSED_PUNCH_L2` (+ IT, SMO), `MISSED_PUNCH_L3` (+ Management); the two limits are `hr.regularize_level1_max` (3) and `hr.regularize_level2_max` (6) |
| **More than one in a month** also needs management, whatever the level | Kind `MISSED_PUNCH_MONTH` (HOD, HR, Management) when it would otherwise be level 1; for a higher level the Management step of `_L3` is used. The "one" is the setting `hr.regularize_month_max` (new, default 1) |
| A **head of department's own** regularisations: joint approval of the Head of HR, IT and SMO up to 6 a year, Management beyond | The head's own request uses `MISSED_PUNCH_L2` (up to 6) or `_L3` (more), whose first stage "HOD" is **skippable** (the head cannot approve their own), so HR, IT, SMO decide |
| A **head of department's own one-hour permission** goes to the Head of HR (C4) | The kind `ONE_HOUR_HEAD` is chosen when the person asking heads a department; HR builds its workflow (the Head of HR); everyone else uses `ONE_HOUR` (the incharge, or the HoD when there is none) |
| Approvers decide within 3 days or by the 1st of the next month | The engine's stage due dates; the leave Overdue rule is for leave only (a list for these requests is a later release) |
| Attendance locked 6:00 PM on the 1st of the next month; no more requests after | A request for a locked month is refused (same lock rule as leave) |

The count of "regularisations this year" is the employee's requests **approved or still waiting** in the employee year, plus this one. An employee year is the 12 months
from the joining date of the employment (owner question C1).

**One-hour permission**
| Policy text | What the system does |
| --- | --- |
| Up to **6** one-hour permissions in every 12 months of continuous service | Count of approved + waiting requests in the employee year must stay within `hr.one_hour_per_year` (6) |
| Only **one** in a calendar month | Within `hr.one_hour_per_month` (1), checked on approved + waiting |
| Leave one hour **earlier** than scheduled, on a **working day**; prior approval from the immediate supervisor | The day must have a published work shift; the permitted hour is the last hour of the shift; today is allowed until that hour starts, past days are refused |
| Only **after reporting for duty**, never before | The request can be made ahead, but the sheet honours it **only when the employee punched in** that day; no punch in = the permission does nothing |
| Not an entitlement; may be refused; frequent use may be reviewed | Approvers decide; the Applications-style list for HR is a later release |
| Approver: "incharge, if not HOD" (owner, Q6) | One approval kind `ONE_HOUR`; see owner question C4 for how "incharge, or the HOD when there is none" is built |

## What an approved request does to the sheet (pure day engine, derived, nothing stored)

- **Missed punch approved** -> the day reads **MPP**: counts as present for the whole shift, with **no late / early / half-day deduction** (the approvers' decision stands in
  for the missing punch). The time the employee gave is shown to the approvers and in the day's details. (Owner question C2.)
- **Missed punch waiting** -> the day stays **A** with the note "Regularisation waiting for approval"; it never becomes UA while waiting (as for a waiting leave).
- **One-hour permission approved** -> if the employee punched in, the day's end is the shift end **minus one hour**: leaving in the last hour is not early going; the day reads
  **OHP** (present) when they left in the permitted hour, and **P** when they stayed the full shift (the permission was not used). Leaving even earlier than the permitted hour is
  early going for the difference. With no punch in the permission is ignored.
- **One-hour waiting** -> no change to the day (the note only).
- Rejected / returned / withdrawn / cancelled requests are not read.

## Data (one migration, `0083`, created but **not applied** until you say so)

- `attendance_regularizations`: one row per request (campus, request number `MP-<year>-<6 digits>`, employment, employee term, organization and department snapshot, shift
  date, what was missed (IN / OUT / BOTH), the time came / left, reason, status PENDING / APPROVED / REJECTED / RETURNED / WITHDRAWN / CANCELLED, the approval kind and
  request, the "Nth this year" and "Nth this month" it was when sent, who sent it). The database refuses two live requests for one employment and day.
- `one_hour_permissions`: the same shape for a permission (date, the planned shift end, the permitted hour as times, reason). One live request per employment and day; the
  per-month and per-year limits are settings, so they are checked by the service under the employment lock, not by a key.
- `app_settings`: `hr.regularize_month_max` (1). Document numbers use `document_sequences` (types `REGULARIZATION`, `ONE_HOUR`). **No new right and no new role**: employees
  use the existing My attendance menu right; approvers need no right (being the stage's approver is what counts).
- Approval kinds are code (the registry), not tables: `MISSED_PUNCH`, `MISSED_PUNCH_L2`, `MISSED_PUNCH_L3`, `MISSED_PUNCH_MONTH`, `ONE_HOUR`. HR builds a workflow for each under
  Settings -> Approval workflows (stage names and approvers are HR's: the IT head, the SMO and Management are named people or roles).

## Screens

- **My requests** (`/hr/attendance/requests`, HRM -> Attendance, the My attendance right): two buttons, "Missed-punch request" and "One-hour request", each opening a sheet
  with the live preview (like the leave sheet); below them the employee's requests (paginated, newest first, by year) with status, who it waits for, and Withdraw / Cancel.
- **My attendance**: a day that reads A / UA / missed punch and can still be put right gets a "Request regularisation" button (opens the sheet for that day); a future or
  today working day gets "Request one-hour permission". The days that have a request show its status.
- Approving happens in the existing **approvals inbox**; the request page shows the day, what was missed, the time given and the reason.

## Decisions taken in this design (owner may overrule)

- **D1** One release, two forms, because they share the day engine inputs, the request-number and approval wiring, the lists and the screens.
- **D2** The approval chain is chosen by the **kind**, never by data in a row (the same as LEAVE / LEAVE_DIRECTOR): HR owns who sits in each stage.
- **D3** The sheets read requests through one small read service (like the leave day read): one call per page of people, never per person.
- **D4** A request is for the employee's **own** employment only in this release (found from the login's person, never from the request).
- **D5** The day engine stays pure: it gets the regularisation / permission of the day as an input; the clock is `nowMs`.
- **D6** After the deadline or the lock the form refuses and says the last day; an exception by management is done outside the system for now.

## Owner questions (each with a simple example; recorded in `open-questions.md`)

- **C1 Which "year" counts the 6 regularisations and the 6 one-hour permissions?** Example: Anil joined on 15 August 2025. On 10 November 2027 the **calendar year** counts
  from 1 January 2027; the **employee year** counts from his last joining anniversary, 15 August 2027. The policy says "employee year" and "twelve months of continuous
  service". *Suggestion: the employee year (from the joining date of his employment).*
- **C2 What does an approved missed punch do to the day?** Example: Anil forgot to punch out; his shift is 9 to 5 and he says he left at 5. Approved, the day shows **MPP** and
  counts as a full present day. And if he says he came at 9:40 (late) and forgot to punch in? *Suggestion: MPP either way, no deduction; the approvers see the time he
  gave and judge it. (A late arrival you want to count as late is a different rule: say so.)*
- **C3 More than one regularisation in a month.** Example: Anil's 2nd request of the year (normally HOD and HR) is also his 2nd in March. The policy adds management.
  *Suggestion: that case goes HOD, HR, then Management (a fourth workflow); a 4th request of the year in the same month goes the longer chain that already ends with Management.*
- **C4 Who approves a one-hour permission, exactly?** Example: Nurse Anil's ward has an incharge, Sr. Mary, and a head, Dr. Mathew. Owner: "incharge, if not HOD". Today a
  stage can name both and **either** may decide. *Suggestion: add one approver source, "the incharge, or the HoD when the department has no incharge", so Dr. Mathew
  decides only on a ward with no incharge (a small, tested change to the approval engine). And when the **head** asks for an hour himself, who decides? Suggestion: the
  Head of HR.*
- **C5 One-hour permission for today.** Example: Anil punches in at 9; at 11 his child is unwell and he asks for the 4 to 5 pm permission for today. *Suggestion: allowed as
  long as he asks before the permitted hour begins (before 4 pm for a 5 pm shift); past days are refused.*

## Tests and gates

Written with the plan, **run only when you approve**: unit (employee year, the two checks, kind selection, the engine inputs and sentences, services, components),
integration on `chams_test` (migration `0083`, a request through its approval to MPP / OHP, the limits, withdraw frees the day), e2e (the forms, the preview, the sheet
codes). `npm run lint` and `NODE_ENV=production npm run build` must pass.
