# Team attendance (slice 4) — heads of department see their team

> Repo rules (CLAUDE.md) override any skill default: the user commits manually; tests are written, none run until the user approves; no migration is needed (no schema change); lint + `NODE_ENV=production npm run build` are the only checks run.

**Owner decision (2026-11-25):** a head of department (HOD) is recognised **automatically from the head records**, with no new right: the same source approvals use — a live `department_approvers` HEAD row naming the user, or, when a department has no live HEAD row, `departments.head_user_id`; a HEAD row that points at "the HEAD of another department" is followed one hop. A HOD sees **the departments they head and every child department below them** (`departments.parent_department_id`, active only, same campus). Rights in the role tables are not involved, so `departments.head_user_id` "giving nothing" for the roster (rosterAccess.js) stays true for the roster; this is a separate, read-only attendance view.

**Screens**
1. `/hr/team-attendance` — HRM → Attendance → **Team attendance**. Toolbar: department (the headed departments with their children indented; default "All my departments"), **Include child departments** switch (on), month, search (Emp No or name). Table, paged (20): Emp No, Name, Department, Present, Late within grace, Late (counted), Early going, Missed punch, Absent, Grace used "x of 90", Half-day deductions, **Open** link.
2. `/hr/team-attendance/[employmentId]?month=` — one employee's month on the same sheet as My attendance (summary tiles + day sheet + legend), with a back link that keeps the filters.

**Authorization (the part that needs your eye)**
- Server only, per record: the service finds the departments the actor heads today (SQL), expands the children (recursive CTE), and every list and every detail is limited to employments **assigned during the month to one of those departments**. A department id or employment id from the URL that is outside that set answers "not found" (no probing). A user who heads nothing gets 403.
- The menu item is shown only to heads: `nav.js` items with `access: "HEAD_OF_DEPARTMENT"` (a virtual key, not a catalogue right) are added to the user's menu URLs by the portal layout when the head check passes. The HRM **module** still opens only through a role right under `HR.*` (e.g. `HR.MYATTEND.ACCESS`), so a head's role needs that right.
- Read-only; no audit row for reads (same as the roster views); no sensitive fields are shown (no pay, no medical, no IDs); employees are identified by Emp No only.

**Build**
- `repositories/teamAttendanceRepository.js` (headed department ids, department tree CTE, people of departments paged + count, employment-in-departments check); batch reads `rosterRepository.listPublishedDaysForMany`, `myAttendanceRepository.listPunchesForMany` (one query each for the whole page, no per-employee queries).
- `services/attendanceMonthReader.js`: the one place that turns reads into a month (used by My attendance, the team list and the employee view) — `resolveMonth`, `readEmployeeMonth`, `readTeamSummaries`.
- `services/teamAttendanceService.js`: `isHead`, `listDepartments`, `getTeam`, `getEmployee`.
- Pages, `team-attendance-toolbar.jsx`, `team-attendance-table.jsx`; `MyAttendanceToolbar` gets `extraParams`; portal layout adds the head menu URLs.
- Tests written (not run): reader, service (authorization cases: not a head, wrong department, wrong employee, child included, pointer one hop), repository integration, components, nav.

**Assumptions to confirm** (also in open-questions.md): a head sees employees **assigned to** their departments during the month (a transferred employee shows for the part of the month before/after only through the roster of the department they were in — the day sheet itself is the employee's whole month); no HOD export or print yet; HR and directors have no all-campus view yet (a later right).
