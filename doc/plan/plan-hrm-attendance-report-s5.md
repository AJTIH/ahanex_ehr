# Attendance report (slice 5) — HR sees any organization, department or child department

> Repo rules (CLAUDE.md) override any skill default: the user commits manually; tests are written, none run until the user approves; **migration `0078` is shown and never applied by the agent**; lint + `NODE_ENV=production npm run build` are the only checks run.

**Request (2026-11-25):** "For HR teams need to see all departments, child departments and organization-wise selection, for the two types of reports — My attendance and Team attendance. Maybe create another screen." My attendance and Team attendance stay as they are (a separate screen each); this is **another screen** for HR.

**What it is:** HRM → Attendance → **Attendance report** (`/hr/attendance-report`). Choose an **organization** → a **department** → switch **child departments** on/off → month → search. The two report types are the two views HR already knows: the **team list** (a month at a glance per person: present, late within grace, late counted, early going, missed punch, absent, grace used, half-day deductions) and, one click on **Open**, the person's **month day by day** on the My attendance sheet (`/hr/attendance-report/[employmentId]`).

**Authorization (the part that needs your eye)**
- New rights, migration `0078`: `HR.ATTENDREPORT.ACCESS` (opens the menu, campus-wide like every menu right) and `HR.ATTENDREPORT.VIEW` (the data right). Given to SUPER_ADMIN, ADMIN, HR_MANAGER, HR_STAFF; HR can give them to other roles in the role editor.
- **The data right carries a data scope** through the role assignment (the existing mechanism, `src/lib/auth/scope.js`): campus-wide = every organization and department; ORGANIZATION = that organization's departments; DEPARTMENT = that department and every one below it. Because a menu right is checked campus-wide, a scoped HR user holds two assignments: a role with ACCESS (campus) and a role with VIEW (for their organization / department).
- Everything is limited **in SQL** to employments assigned during the month to a department in the scope; an organization, department or employment id from the URL outside the scope answers "not found"; no VIEW anywhere = 403, audited. Read-only; no pay, medical or identity data; people by Emp No only.

**Build** (no new tables)
- `teamAttendanceCore.js`: the list and employee logic shared with Team attendance (heads of department); the two services only decide which departments are visible. `attendanceReportService` (`getReport`, `getEmployee`); `teamAttendanceRepository.listScopedDepartments`.
- `attendance-team-views.js`: the two shared page views (list, employee) configured per page; the toolbar gets the organization picker; the table gets a `basePath`.
- Menu item `Attendance report` (`HR.ATTENDREPORT.ACCESS`); catalogue rights and menu label.

**Also in this slice — HR's attendance codes** (list given by HR 2026-11-25). The sheet shows HR's letters: P, LC, EGHD, A, WOFF, NOFF, H, HP, NJ, RD today, and its legend carries HR's full list with their words. Mapping: late within grace = **P** (the amber LIN figure shows the grace used); late beyond it = **LC**; early going = **EGHD**; a missed punch = **A** (an absence unless regularised; **MP** only when the rule merely flags it); week off / night off / holiday = WOFF / NOFF / H; work on a holiday = HP; days before joining / after leaving inside a month = **NJ / RD** (new rows). Codes for leave, on duty, requests and half-day LOP (LWP, ESI, HD, CHD, SL, HSL, CL, HCL, EL, OHP, ODP, MPP, ML, OBS, HDCL, HDSL, DOFF, COFF) are listed in the legend data but are produced only when those modules exist: **until then a day of approved leave reads A**.

**Assumptions to confirm** (also in open-questions.md): HR_STAFF gets the report as well as HR_MANAGER; the list shows people ASSIGNED to the chosen departments in the month; "All departments" with child departments off means the top-level departments; two codes of our own remain for what HR's list lacks (NR not rostered, IP in progress, `-` upcoming, MP flagged only).

> Slice 6 adds the month grid (Sheet view) with Excel / PDF / Print: [`plan-hrm-attendance-sheet-s6.md`](./plan-hrm-attendance-sheet-s6.md).
