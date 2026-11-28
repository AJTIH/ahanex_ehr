# Design — Payroll by department (HRM)

Status: **BUILT 2026-11-26 (unit and integration tests run 2026-11-26 and passing; e2e written, not run; migration `0085` is applied: `schema_migrations` records it at 2026-11-25 23:51 UTC, and the real database has no payroll rows).** Approved by the owner on 2026-11-26 after brainstorming with the owner the same day; plan: `plan-hr-payroll-by-department.md`. Questions raised while building are in `open-questions.md` ("Payroll by department"). This changes one decision of
`design-hr-payroll-generation.md` (section 3, "Lock scope: per organization"): the lock, the run and the Finalise move from the organization to the
**department**. Everything else in that design (pre-check, freeze, guard, calculation, no statutory amounts yet) stays as written there.

## 1. Intent and why

The owner asked for "the HRM Process department wise", and chose **Payroll generation** (not Process credits, which already has a Department filter). The
three reasons, in the owner's choice:

1. **One department must not hold up the rest.** Today one pending leave in Housekeeping blocks the October payroll of the whole Hospital.
2. **Different people run different departments.** One HR officer runs Nursing, another runs Administration; each sees and runs only their own.
3. **Departments are paid on different days.** Nursing can be finalised on the 3rd and Administration on the 7th.

So the department becomes the unit of payroll: its own month lock, pre-check, run, review and Finalise.

## 2. Goals, non-goals, anti-goals

Goals
- A **month lock per department**: one record per department and month, still checked by the one guard function every write path already calls.
- A pre-check, Start run, review, Finalise and Cancel **per department**, with a department's problems blocking only that department.
- **Data scope by department**: a user sees, runs and finalises only the departments their role assignment covers (CAMPUS, ORGANIZATION or DEPARTMENT scope).
- A **"Start all clean departments"** action for an organization (or a department with its children), so HR does not click 199 times.
- A person who changes department (or organization) in a month gets **one payslip for the month**, in the run of the department that pays them (4.3).

Non-goals (each a later, separate decision)
- Payroll groups of departments (option C below), a department-level approval workflow, per-department statutory settings, re-opening a Finalised month.
- Statutory calculation (PF, ESI, PT, LWF, TDS): unchanged, still slices 2-3 of the payroll design.

Anti-goals (would make this a failure even if it technically works)
- A write path that can still change a Locked or Finalised department month because it was missed or still looks only at the organization.
- A person counted twice, or not at all, across departments in one month.
- Someone seeing or running a department's payroll outside their scope.
- A department left half-locked after a failure (each department's start is one short transaction).

## 3. Approaches considered (decided with the owner)

A. **The department is the unit of payroll (chosen).** Lock, pre-check, run, review and Finalise per department and month. Meets all three reasons.
   Cost: a new migration and a guard that looks at the department as well as the organization; the 12 write paths that call the guard are not edited.
B. **Keep one organization lock and process departments one by one inside it.** Smaller, but the whole organization is still locked and finalised together,
   so a department can still hold up the others and everyone is paid on the same day. Fails reasons 1 and 3. Rejected.
C. **Payroll groups** (HR defines groups of departments, each group runs separately). Most flexible; needs a new master screen and rules; departments already
   form a hierarchy. Rejected as more than needed; can be added later on top of A.

## 4. The design

### 4.1 Unit and states
`payroll_periods` has one row per (`department_id`, `period_month`), status `LOCKED` or `FINALISED`; **no row = Open** (as today). `organization_id` stays on the
row (the department's organization, for grouping and the existing organization screens). The unique key becomes (`department_id`, `period_month`), which still
stops a second start of the same department and month.

### 4.2 When a department can run
The month has ended; the department's **previous month is Finalised, or the department had no employees then** (the first-ever-run month is still the setting from
the payroll design); only one Locked month per department at a time. Another department's state never matters.

### 4.3 Who is in a department's run: one payslip, paid by the last department (owner's answer)
For one month a person has **one payslip line**, in the run of their **paying department**: the department of their effective-dated assignment on the **last day
they are employed in that month** (the last day of the month, or the leaving day when they leave in it). Every assignment has a department today, so there is
always one. Example: Rani moves from Nursing to ICU on 12 October. Her whole October (all 31 days, the 11 Nursing days counted inside it) is in **ICU's** October
run, she is paid once on ICU's day, and Nursing's run does not include her. PF, ESI and Professional Tax can later be worked out on her whole-month wage.
- **Pre-check:** a department's run covers its paying people, so their pending items from days spent in an earlier department (a leave, an attendance request,
  the roster period of the department they were in) block the **paying** department, not the old one. The pre-check therefore reads by person, not by the
  department on each day.
- **Lock:** a person's data on any day of a month is protected by the lock of that month's paying department. Moving a person changes the paying department of
  every month from the move to today, so a department change is refused if the old or the new paying department of any of those months is Locked or Finalised
  (4.6).
- **Calculation (`payrollCalcService`, another session's file):** the counted days are all the days of the person's term and employment in the month, not only
  the days inside this department's assignments; fixed pay is prorated by paid days as today; variable earnings and deductions go on that one line.
- **The calendar is per organization (owner's answer, 2026-11-26).** The line is one, but each day is read with the holidays and the attendance rules of the
  organization the person was in **on that day**, not the paying organization's for the whole month. Example: Rani is in the Hospital until 11 October and in the
  College's ICU from 12 October, and ICU pays her whole October. 5 October is the Hospital's holiday, so it is a paid holiday for her; 20 October follows the
  College's rules. Built as: the attendance month view is read once per organization the person was in (first to last day in it), and each counted day takes its
  row from the read of the organization that owns the day (the assignment in force that day; when two overlap, the one that started last, then the higher id, as the
  paying assignment is chosen). The monthly late-grace allowance of an organization's rule therefore covers that organization's days only. A person who goes back to
  an organization later (Hospital, College, Hospital) is read once per organization over its first to last day and keeps only the days it owns, so the monthly
  late-grace count of the first organization can include lateness on the days in between (rare, left as it is).
- **Because of that, a holiday of one organization is also refused while a department of another organization that pays someone who was in it is Locked or
  Finalised** (the guard's organization form, 4.6): the Hospital's holiday on 5 October changes Rani's College line, so it is refused while the College's ICU October
  is Locked; it stays allowed when the Locked College department pays nobody who was in the Hospital on a day of the holiday.
- This **replaces** the rule in `design-hr-payroll-generation.md` section 8 ("an employee appears in each organization's run for the days they belonged to it")
  for moves between organizations too, since the organization is just the department's parent.
- Child departments are separate units: people directly in Nursing are paid by Nursing, people in ICU (a child of Nursing) by ICU. The screen's **Include
  child departments** switch (as on Team attendance and Process credits) starts one run per department of the subtree.

### 4.4 Pre-check
Read-only, per department: the existing blockers, computed for the department's **paying people** (4.3) over the whole month (pending leave and attendance
requests, an unpublished roster in any department those people were in that month, missing wage lines as a warning). It lists exactly what blocks that
department, with the same links as today.

### 4.5 Start run
- **One department:** as today. In one transaction: re-run the pre-check, lock the department's month, write the audit row. The calculation job is queued.
- **Start all clean departments** (for an organization, or a department with children): the pre-check runs for each; every clean department is started (one short
  transaction each) and every blocked one is listed with its reason and skipped. This is deliberate (reason 1): a blocked department does not stop the rest.
  Departments with no employees in the month are skipped without a row.
- **Cancel** and **Finalise** act on one department's period. The audit rows and `payroll_period_events` rows name the department.

### 4.6 The guard (the lock check)
Still one place, `payrollLockGuard`, called inside each feeding write's transaction with the date of the data. The per-employee forms
(`assertMonthOpenForEmployee`, `assertRangeOpenForEmployee`, `assertRangeOpenForEmployment`) already work out the employee's organization on each day of the
range; they now work out, for **each month** the range touches, the **paying department** of that month (4.3) and check that department's row. A change that
would move a person's paying department checks the old and the new one.
Most callers (leave, attendance requests, the leave ledger, wages, the roster) pass an employee and do not change. **Three spots in the employee module do
change** (found by the builder check, which read the code):
- `employeeService.assertPayrollOpenForUpdate` checks only an organization change and a moved joining date today; its comment says department changes "do not
  feed pay". Under this design a department change decides which run a person is in, so a **department change is checked too**, from its date to today.
- Its two `assertRangeOpen(conn, organizationId, ...)` calls (the organization a person joins; the term's organization for a moved joining date) and
  `employmentService` line 130 (a new term starting in an organization) check a whole organization. They are pointed at the **target department** (the department
  the person joins or is assigned to), not at "any department of the organization". A backdated hire into Housekeeping must not be refused because Nursing is locked.
So building this edits services of the **employee** module as well as payroll; approving this design approves those edits.
Data that truly belongs to a whole organization (a holiday limited to one organization) or the campus (a holiday with no limit) is refused if **any** department of
that organization (or the campus) is Locked or Finalised in that range, because the change would alter that department's pay. The roster of one department is
checked against that department. The builder finds the exact list of callers by searching the code (as in the payroll design, 4.4 and 7).

### 4.7 Rights and data scope
No new right: `HR.PAYROLL.ACCESS`, `PAYROLL.RUN`, `PAYROLL.FINALISE`, and `PAYROLL.VIEW` for amounts. What changes is the **data scope check** in the payroll
services, from "this organization" to "this department": allowed if the actor's assignment covers the department (CAMPUS, the department's ORGANIZATION, or a
DEPARTMENT scope on it or on an ancestor). `scopeAllows` matches only the exact department id, so the subtree rule is the one Team attendance already uses
(`subtreeIds` in `teamAttendanceCore.js`), reused here; lists are scoped in SQL with `scopeSql`. The rights stay with SUPER_ADMIN and ADMIN until HR assigns
them to a role on the Roles screen (a role assigned with a Department scope gives reason 2). A list, a review and a download show only the departments in scope.

### 4.8 Screens
**Payroll generation** keeps the Organization and Month pickers. Below them, a **department list** (paged, searchable, filter by status; the Hospital alone has
199 active departments): department, employees in the month, status (Open / Blocked with a count / Running / Ready to review / Finalised), net total once
calculated. Per row: **Start run**, or **Open** to its review table (the existing review table, Emp No only). Above the list: **Start all clean departments** and
the **Include child departments** switch. The past-runs list gains a Department column. A user sees only the departments in scope.

### 4.9 Data
New migration (`0085` if free when the builder starts; **needs the owner's approval before it is applied**):
- `payroll_periods`: add `department_id` (NOT NULL, FK to `departments`), replace the unique key with (`department_id`, `period_month`), add an index on
  (`organization_id`, `period_month`).
- `payroll_period_events`: add `department_id` (NOT NULL, FK) and an index; the history names the department.
- `payroll_run_lines`, `payroll_run_line_items`: unchanged (the period gives the department; the line's `assignment_id` is the assignment of that day).
- **No data to carry over:** the real database has no payroll period, line or event yet (checked 2026-11-26). The migration refuses with a plain message if it
  finds any row, so nothing is ever deleted or guessed.

### 4.10 Background job
Unchanged in mechanics: one job per department period (Queued / Running / Done / Failed, progress per employee, honours Cancel at the next chunk). "Start all"
queues one job per started department; the existing worker takes them in order and the screen shows each department's progress.

### 4.11 System jobs
Leave credits, opening balances and similar jobs already defer an item when the guard refuses it (`isMonthLockedError`). They now defer **per employee's
department and month**, so a locked Nursing does not stop Housekeeping's credits.

## 5. Delivery slices
Each gets its own plan file before it is built; migrations need approval before applying.
1. **Data and guard by department:** migration, repositories, the guard keyed by organization and department, the "any department" rule for organization- and
   campus-wide data, the roster check. Integration tests on real MySQL. Useful alone: nothing changes for users until the screen moves.
2. **Start, Cancel, Finalise per department, data scope by department,** and "Start all clean departments".
3. **The screen:** department list, status, review per department, Department column in past runs.

## 6. Constraints
- `src/features/payroll/` and migration `0084` are the work of another session (untracked, applied 2026-11-25), and the employee services named in 4.6 are shared
  with others. Building this means editing those files, so the builder checks their current state first and coordinates; this design edits no code.
- Layering Controller -> Service -> Repository; audit in the same transaction; money is `DECIMAL`; employees by **Emp No only**; lists paginated and bounded.
- The guard remains the only place that decides "month closed"; no module keeps its own copy of the rule.

## 7. Calls I made (owner to review) and what is left to the builder
- **"Start all" skips blocked departments** and lists them, instead of refusing the whole start. Follows from reason 1.
- **Each department is its own unit;** child departments are included only through the switch. A different grouping is option C, later.
- **Each department starts in its own short transaction,** so one failure never undoes the others.
- **A holiday (or other organization-wide change) is refused while any department of that organization is Locked or Finalised** in the month. Safe and simple;
  the alternative (applying it only to departments not yet locked) would make two departments' pay disagree about the same holiday. Since the calendar became per
  organization (4.3, 2026-11-26) it is also refused while a department of another organization that pays someone who was in that organization on the holiday's day
  is Locked or Finalised. A campus-wide holiday is refused while any department of the campus is.
- **A transfer dated inside a month whose old or new paying department is Locked or Finalised is refused:** HR makes the transfer before the run, or dates it in
  the next month. For organizations this is today's behaviour; for departments it is new (4.6), because today a department change is not checked at all.
- **The three employee-module spots in 4.6 are edited,** and the calculation service changes for 4.3. Approving the design approves both.
- The builder confirms: the exact list of guard callers and whether each passes an employee, a department or an organization; the pre-check blocker list per
  department against the real tables; the status text per department on the list; the migration number.

## 8. Owner's answers (2026-11-26)
- Which process: **Payroll generation** (Process credits already has a Department filter).
- Why (all three): one department must not hold up the rest; different people run different departments; departments are paid on different days.
- Approach: **A, the department is the unit of payroll.**
- A person who changes department mid-month: **one payslip, paid by the last department** (not two pieces). This also replaces the earlier two-pieces rule for a
  move between organizations.

## 9. Builder check (2026-11-26)
A fresh reader asked two things. (1) Two pieces or one payslip for a mid-month move: answered by the owner (4.3). (2) Whether the employee-module callers can be
edited and whether "any department locked" applies to hiring and joining dates: answered in 4.6 (three spots are edited and point at the target department; "any
department" is only for data that truly belongs to a whole organization or the campus). It also corrected 4.7: `scopeAllows` matches the exact department only, so
the subtree rule is reused from Team attendance.
