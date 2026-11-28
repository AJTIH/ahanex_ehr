# My Attendance (slice 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (the repo's `executing-plans-lite` fits). Steps use checkbox (`- [ ]`) syntax.
> **Repo rules override the skill defaults (CLAUDE.md):** the user commits manually — **no `git add` / `git commit` steps**; **write every test, run none** until the user approves; never open a browser unasked; **show migration `0077` to the user before it is applied and never run `db:migrate` yourself**; verify the build with `NODE_ENV=production npm run build`. "Verify" here means `npm run lint` and that build only.

**Goal:** An employee opens HRM → Attendance → **My attendance**, picks a month, and sees each day's duty plan, their in and out punches, the worked time and the status (Present, Late within grace, Late without valid reason, Early going, Missed punch, Absent, Week off, Holiday, Not rostered ...) with the sentence that explains it, plus a month summary including **grace used so far (x of 90)**.

**Architecture:** One read service (`myAttendanceService.getMonth`) reads the signed-in person's own employment, the **published** roster days, the holidays, the punches (matched, from devices that count for attendance) and the active rule set, and hands them to the slice 2 engine (`deriveMonth`, `explainDay`) unchanged. Nothing is stored: statuses are computed when the screen opens. A thin new roster read (`rosterReadService`, read-only, published entries only) is the only way this feature reads the roster.

**Tech Stack:** Next.js 16 (JS), `mysql2`, shadcn/ui, Vitest, Playwright (written, not run). No new package.

**Spec:** `doc/plan/design-hrm-attendance-punches.md` ("My attendance", "Rights", P8 employees see grace used) and `plan-hrm-attendance-rules-s2.md` (the engine). Read both.

## Global Constraints

- CLAUDE.md rules 1-17; Controller → Service → Repository; own record only: the employment comes from `actor.personId` (`users.person_id`); **no employment id, Emp No or person id is ever taken from the URL or the request**; a login with no linked person gets a plain explanation, never an error page.
- A **draft roster is never read**: only `roster_periods.status = 'PUBLISHED'`; an entry whose department no longer matches the employee's assignment on that date (a transfer) reads as no roster.
- Punches: `match_status = 'MATCHED'` only (never BAD_TIME or UNMATCHED), from terminals that **count for attendance** (a punch with no known terminal counts); pairing is by time (the engine), never by `punch_state`.
- Employees are shown by Emp No only; times are India time; the month is a calendar month, never before 2020-01 and never after the current month.
- The engine is not changed in meaning: one fix is added to `deriveMonth` — a punch **already used** by an earlier day (an out punch of last night's shift) is not offered to the next day (Task 2).
- The right `HR.MYATTEND.ACCESS` opens the menu only; it grants no view of anyone else's data. No description may contain the words "code" or "name".
- Tests are written with each task and not run.

## Review Focus

1. **Night shift into the next morning:** the 07:55 out punch of last night's 18:00-08:00 shift must not become the "in" of today's 09:00 shift — Task 2.
2. **Someone else's data is unreachable:** the service takes no id; a login without a person, and a person with no employment, get an explanation; a draft roster, an unmatched punch, a bad-clock punch and a switched-off device never appear — Task 4.
3. **Month edges:** 1st and last day, a month with 28 / 31 days, the current month (future days upcoming, today in progress), a month before the employee joined or after they left — Task 4.
4. **A transfer mid-month:** a roster entry left from the old department does not show — Task 3.
5. **Mobile:** the table becomes cards without losing the status sentence — Task 5.

## File Structure

New: `database/migrations/0077_my_attendance_right.sql`; `src/features/roster/services/rosterReadService.js` (+ one function in `rosterRepository.js`); in `src/features/attendance/`: `repositories/myAttendanceRepository.js`, `services/myAttendanceService.js`, `rules/month-view.js` (pure shaping of engine results into rows), `components/my-attendance-toolbar.jsx`, `my-attendance-summary.jsx`, `my-attendance-days.jsx`, `pages/my-attendance-page.js`; `src/app/(portal)/(hr)/hr/attendance/page.js` + `loading.js`; `e2e/my-attendance.spec.js`. Modified: `rules/day-status.js` (deriveMonth), `src/constants/permission-catalogue.js`, `src/constants/nav.js`, `Version.MD`, the phase checklist, `open-questions.md`, the design status.

---

### Task 1: Right, menu, migration 0077

- [ ] Migration `0077_my_attendance_right.sql` (header like `0076`): permission `HR.MYATTEND.ACCESS` "Open My attendance, your own punches and attendance" granted to `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER`, `HR_STAFF` (HR adds it to employee roles in the role editor; there is no employee role yet). **Show it; do not run it.**
- [ ] Catalogue code + menu label `{code: "HR.MYATTEND", label: "My attendance"}`; nav item `{title: "My attendance", url: "/hr/attendance", icon: ..., access: "HR.MYATTEND.ACCESS"}` first in the HRM "Attendance" group. Tests: catalogue (code, label, no "code"/"name" word), menu test (the Attendance group now lists My attendance before Duty roster; update `hr-roster-menu.test.js`), integration schema test of the grants.
- [ ] Verify: `npm run lint`.

### Task 2: `deriveMonth` offers each day only the punches not yet used

- [ ] In `deriveMonth`: keep `consumedUntil` (ms, starts `-Infinity`); each day is derived with the punches **after** `consumedUntil`; after a day, `consumedUntil = max(consumedUntil, result.inMs ?? -Infinity, result.outMs ?? -Infinity)`; each day's result also carries `graceUsedBefore` (the grace used on earlier days). Tests added to `day-status.test.js`: night shift 18:00-08:00 on the 3rd (in 18:05, out 07:55 on the 4th) followed by a 09:00-17:00 day shift on the 4th with in 09:00, out 17:00 ⇒ both PRESENT-type days (the 07:55 punch is not the day shift's in); without the fix the day shift would pair 07:55 as in; a missed-punch day consumes its lone punch; an off day with punches consumes them; each result has `graceUsedBefore` 0, 25, 50 for three 25-minute lates.
- [ ] Verify: `npm run lint`.

### Task 3: Reads

- [ ] `rosterRepository.listPublishedDays(employmentId, from, to, conn)` → `[{ date, slotNo, shiftId, code, name, kind, startTime, endTime, crossesMidnight, inWindowStart, inWindowEnd, outWindowStart, outWindowEnd }]`: `roster_entries` ⋈ `roster_periods` (PUBLISHED only) ⋈ `shifts`, slot 1, in range, **and** `EXISTS` an assignment of that employment to the entry's department on the entry's date (a stale entry after a transfer reads as none); times as `HH:MM`. `rosterReadService.getPublishedDays(employmentId, from, to)` = that, range ≤ 62 days (`validation` otherwise), no rights check (the caller authorizes its own user).
- [ ] `myAttendanceRepository`: `getEmploymentHeader(employmentId)` → `{ employmentId, empNo (latest term's employee_no), fullName, organizationId (latest term), startedOn, endedOn }`; `listPunches(employmentId, fromUtc, toUtc)` → `[{ punchedAtMs, deviceAlias, deviceArea, verifyType }]` (matched, not BAD_TIME, terminal counts or unknown, ascending, ≤ 5,000).
- [ ] Tests: repository integration (a published and a draft period: only the published entry returns; a transferred employee's stale entry does not; punches: matched only, a switched-off device and an unmatched and a bad-time punch are left out, a punch with no known device is kept), roster read range limit.
- [ ] Verify: `npm run lint`.

### Task 4: The service and the pure month shaping

- [ ] `rules/month-view.js` (pure): `monthBounds(monthText) -> { first, last, days: ['YYYY-MM-DD', ...] }`; `planFor(date, rosterDay, holidayName) -> plan` (roster WORK / WEEKLY_OFF / OTHER_OFF; no roster day but a holiday ⇒ `HOLIDAY` with its name; neither ⇒ `NONE`); `planText(plan, rosterDay, holidayName)`; `buildRows({ days, plans, punches, rules, nowMs }) -> { rows, summary }` where a row is `{ date, weekday, planText, planKind, inText, outText, workedText ("7h 55m" or "—"), status, statusLabel, sentence, punches: [{ timeText, deviceText }], lateMinutes, earlyMinutes, deductionDays }` (an out on a later date reads "08:00 (next day)"; punches listed are those of that India calendar day; sentence = `explainDay(result, rules, { graceUsedBefore: result.graceUsedBefore })`).
- [ ] `myAttendanceService.getMonth(actor, monthText, { nowMs })`: `requirePermission(actor, "HR.MYATTEND.ACCESS")`; `monthText` default the current India month, validated `YYYY-MM`, not before 2020-01, not after the current month (else `validation`); no linked person ⇒ `{ state: 'NOT_LINKED' }`; no employment ⇒ `{ state: 'NO_EMPLOYMENT' }`; otherwise `{ state: 'OK', month, employee: { empNo, fullName }, rule: { code, name, graceDay, graceMonth }, rows (only days within the employment), summary (present, lateWithinGrace, lateWithoutReason, earlyGoing, missedPunch, absent, workedOnOff, graceUsed, graceMonthLimit, deductionDays), hasPunches, canGoBack, canGoForward }`; reads: header, `rosterReadService`, holidays (`rosterRepository.listHolidays` for the employee's organization), punches (month start - 12 h to month end + 36 h), `attendanceRuleService.resolveForOrganization`. **No id comes from the caller.**
- [ ] Tests: month-view pure tests (bounds incl. February 2028, plans, texts, "next day" out, worked text, summary mapping); service unit tests with mocked repositories: forbidden without the right (also when scoped), `NOT_LINKED`, `NO_EMPLOYMENT`, a normal month builds rows and the summary from the engine, days before joining / after leaving are left out, a future month and a month before 2020 are refused, the current month marks future days upcoming, the service never passes an id from the input (call it with extra fields: ignored), a holiday without a roster entry reads Holiday and with a WORK entry reads the work day, draft roster and bad punches never reach the engine (assert the repository calls).
- [ ] Verify: `npm run lint`.

### Task 5: The screen

- [ ] Page `/hr/attendance?month=YYYY-MM` (`requirePagePermission(actor, "HR.MYATTEND.ACCESS")`): header (title, Emp No, the rule set line "Default: 30 min grace a day, 90 a month"), `MyAttendanceToolbar` (previous / next month buttons and `Input type="month"`, navigation by URL, next disabled in the current month), `MyAttendanceSummary` (tiles: Present, Late within grace + "Grace used 45 of 90 min", Late without valid reason, Early going, Missed punch, Absent; a "Half-day deductions" tile only when > 0), `MyAttendanceDays` (desktop: a table Date / Duty plan / In / Out / Worked / Status with the sentence under the badge; mobile: cards with the same content; each In / Out cell has a **Tooltip** listing the day's exact punches with the device name; the status badge uses `STATUS_TONE_CLASS`; Sundays / second Saturdays / holidays shaded as on the duty roster), and plain explanations for `NOT_LINKED` ("Your login is not linked to an employee record yet. Ask HR.") and `NO_EMPLOYMENT`, and "No punches received for this month yet" when `hasPunches` is false.
- [ ] Tests: toolbar (navigation, next disabled in the current month), summary (numbers, grace used "45 of 90", deductions tile only when > 0), days (rows, status badges and sentences, "(next day)", tooltip lists the punches, card layout classes present, empty / not-linked states), page-level states.
- [ ] Verify: `npm run lint` and `NODE_ENV=production npm run build`.

### Task 6: E2E (written, not run), docs

- [ ] `e2e/my-attendance.spec.js`: an e2e user linked to a person (like the leave-credits spec's employee) with a published roster entry and punches written straight to the tables (one late-within-grace day, one missed punch, one week off) sees the rows, the badges and "Grace used"; a user not linked sees the explanation; another employee's data is never shown.
- [ ] `Version.MD`, phase checklist, `open-questions.md`, design status line; final `npm run lint` + `NODE_ENV=production npm run build`; report files, migration `0077` awaiting approval, test commands.
