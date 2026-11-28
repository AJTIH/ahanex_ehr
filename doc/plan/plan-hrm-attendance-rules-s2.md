# Attendance Rules Master with Examples (slice 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (the repo's `executing-plans-lite` fits). Steps use checkbox (`- [ ]`) syntax.
> **Repo rules override the skill defaults (CLAUDE.md):** the user commits manually — **no `git add` / `git commit` steps**; **write every test, run none** until the user approves; never open a browser unasked; **show migration `0076` to the user before it is applied and never run `db:migrate` yourself**; the shell has `NODE_ENV=development`, so verify the build with `NODE_ENV=production npm run build`. "Verify" here means `npm run lint` and that build only.

**Goal:** A Settings → HRM → **Attendance rules** master (the late-coming / early-going policy as data) whose form shows **worked examples that recompute live** and a **"Try your own"** calculator, driven by a pure rule engine that the My attendance screen (slice 3) will reuse unchanged.

**Architecture:** One new table `attendance_rules` (master, one active rule set per organization plus one default for everyone). A pure engine in `src/features/attendance/rules/` turns (planned duty, punches, rules, grace used so far this month) into a day status and an English sentence; the examples and the calculator call the same engine as the employee screen will. The master follows `master-crud-pattern` (list / add / edit / info dialog). The two grace numbers move from the HR policy page to the master.

**Tech Stack:** Next.js 16 (JS), `mysql2`, zod, React Hook Form, shadcn/ui, Vitest, Playwright (written, not run).

**Spec:** `doc/plan/design-hrm-attendance-punches.md` (approved 2026-11-25; decisions P6 grace moves, P7 early tolerance 0, P8 employees see grace used; the "Attendance rules master" and "Rule engine" sections and the double-tap examples). Read it first; this plan adds only what it leaves to the builder.

## Global Constraints

- CLAUDE.md rules 1-17; Controller → Service → Repository; one `withTransaction()` per write with `auditService.record()` inside; **no policy number in code** except as the seeded default of the master (30 / 90 / 0 / 5 / 120 / 240 / 2, from the policy document); no new npm package.
- The engine is **pure** (no I/O, no clock except the `nowMs` argument); every instant is a UTC epoch in milliseconds; a duty day's shift times are India local time (UTC+05:30, no daylight saving).
- **Policy semantics (from the document):** late > the day limit **or** (grace used earlier this month + this late) > the month limit ⇒ *Late without valid reason* (a half-day deduction per instance when the rule says so; it does **not** use up grace, A4); otherwise the late minutes *are* used from the month's grace. Exactly the limit is still within grace. Early going: any early minutes beyond the tolerance (0) is *Early going*, a half-day deduction per instance. One punch only ⇒ *Missed punch* (unauthorised absence unless regularised). Punches within the double-tap gap (5 min) form **one cluster**; IN = earliest of the first cluster, OUT = latest of the last cluster; a day is paired **by time, never by `punch_state`**.
- A rule set applies per organization; an active rule for an organization wins over the default (organization NULL). Exactly one **active default** must always exist.
- Employees are shown by Emp No only. Master UI per `master-crud-pattern` and `doc/development/ui-standard.md`: shadcn only, `Field` / `FieldLabel` / `FieldError`, theme tokens, light / dark / mobile.
- Tests are written with each task and not run; each task names its test files.

## Review Focus

1. **Grace boundaries:** late exactly equal to the day limit (30) is within grace, 31 is not; grace used 60 + late 30 = 90 is within the month limit, 61 + 30 is not; a late without valid reason leaves the grace unchanged — tested in Task 2.
2. **Night shift across midnight** (18:00-08:00): the out punch is on the next calendar day; a punch at 07:55 next morning is an early going of 5 minutes, not a missed day — Task 2.
3. **A double tap never causes a false late, false early or false "worked 2 minutes"**; two taps and nothing else is a *Missed punch* — Task 2.
4. **Setting numbers to extremes** (grace 0, day limit equal to the month limit, double-tap gap 0, tolerance 240): the examples still render sensible sentences and never throw — Task 3.
5. **The default rule cannot be lost:** deactivating the active default, giving it an organization, or creating a second active rule for one organization is refused with a message — Task 4.

## File Structure

New in `src/features/attendance/`:

| File | Responsibility |
| --- | --- |
| `constants/attendance-rule-constants.js` | statuses, labels, penalty / missed-punch enums, field bounds, the defaults, `SAMPLE_DATE` |
| `rules/day-status.js` | pure: `clockOn`, `shiftTimes`, `clusterPunches`, `deriveDay`, `deriveMonth` |
| `rules/day-explain.js` | pure: `explainDay(result, rules)` — the English sentence |
| `rules/rule-examples.js` | pure: `buildExamples(rules)`, `tryOwn(input, rules)` |
| `repositories/attendanceRuleRepository.js` | SQL for `attendance_rules` |
| `services/attendanceRuleService.js` | `list`, `get`, `create`, `update`, `resolveForOrganization` |
| `validations/attendance-rule-validation.js` | zod |
| `actions/attendance-rule-actions.js` | create / update actions |
| `components/attendance-rule-form.jsx`, `rule-examples.jsx`, `attendance-rules-table.jsx`, `attendance-rule-info-dialog.jsx` | UI |
| `pages/attendance-rules-page.js`, `create-attendance-rule-page.js`, `edit-attendance-rule-page.js` | pages |

Other: `database/migrations/0076_create_attendance_rules.sql`; routes under `src/app/(portal)/(settings)/settings/hrm/attendance-rules/` (`page.js`, `loading.js`, `new/`, `[id]/edit/`); `src/constants/permission-catalogue.js`, `src/constants/nav.js` (+ `"HR.ATTENDRULE."` in the Settings prefixes), `src/features/hr-policy/components/hr-policy-form.jsx` and its tests; `e2e/attendance-rules.spec.js`; `Version.MD`, `doc/plan/phase-1-platform-foundation.md`, `doc/plan/open-questions.md`, the design status line.

Reuse, do not copy: the shift master (`src/features/shift/`) is the closest template for list, form, info dialog, pages, loading files, `requireCampusWide`, the stale-save token and the duplicate-code message; `runAction` / `unwrapAction`, `notifySaved`, `SavingOverlay`, `MasterInfoDialog`, `DataTable`.

---

### Task 1: Migration 0076, rights, menu

**Files:**
- Create: `database/migrations/0076_create_attendance_rules.sql`, `src/features/attendance/constants/attendance-rule-constants.js`, `src/features/attendance/integration/attendance-rules-schema.test.js`
- Modify: `src/constants/permission-catalogue.js`, `src/constants/nav.js`, `src/constants/test/permission-catalogue.test.js`, `src/constants/test/hr-attendance-rules-menu.test.js` (new)

**Interfaces — produces:** table `attendance_rules`; rights `HR.ATTENDRULE.ACCESS | VIEW | ADD | EDIT`; nav item "Attendance rules" `/settings/hrm/attendance-rules`; the constants file: `RULE_BOUNDS = { graceDay: [0, 240], graceMonth: [0, 2400], earlyTolerance: [0, 240], doubleTap: [0, 30], windowBefore: [0, 720], windowAfter: [0, 720], regularizeDays: [0, 31] }`, `PENALTY = { NONE, HALF_DAY }`, `MISSED_TREATMENT = { UNAUTHORIZED_ABSENCE, FLAG_ONLY }`, `DAY_STATUS = { PRESENT, PRESENT_LATE_GRACE, LATE_NO_REASON, EARLY_GOING, LATE_AND_EARLY, MISSED_PUNCH, ABSENT, IN_PROGRESS, WEEK_OFF, OTHER_OFF, WORKED_ON_OFF, HOLIDAY, NOT_ROSTERED, FUTURE }`, `STATUS_LABEL` (display text per status), `DEFAULT_RULE_VALUES = { lateGraceDayMinutes: 30, lateGraceMonthMinutes: 90, latePenalty: 'HALF_DAY', earlyToleranceMinutes: 0, earlyPenalty: 'HALF_DAY', missedPunchTreatment: 'UNAUTHORIZED_ABSENCE', regularizeWithinDays: 2, doubleTapMinutes: 5, windowBeforeMinutes: 120, windowAfterMinutes: 240 }`, `SAMPLE_DATE = '2027-03-03'` (a Wednesday used by the examples).

- [ ] **Step 1: Write the schema test** (integration, style of `attendance-schema.test.js`): the table exists; `UNIQUE (campus_id, code)`; a second **active** rule for the same organization (and a second active default) is refused (`ER_DUP_ENTRY`), while an inactive duplicate is allowed; each numeric column outside its bound is refused (`ER_CHECK_CONSTRAINT_VIOLATED`); the seeded **Default** row exists once per campus, active, organization NULL, with 30 / 90 / HALF_DAY / 0 / HALF_DAY / UNAUTHORIZED_ABSENCE / 2 / 5 / 120 / 240 — **or** with the values the old settings `hr.grace_day_max_minutes` / `hr.grace_month_minutes` held (assert against the settings table); the four rights exist, `SUPER_ADMIN` / `ADMIN` / `HR_MANAGER` hold all four.
- [ ] **Step 2: Write the migration** (header comment like `0075`). Columns: `id, campus_id, code VARCHAR(20), name VARCHAR(100), organization_id NULL (FK organizations), late_grace_day_minutes SMALLINT UNSIGNED, late_grace_month_minutes SMALLINT UNSIGNED, late_penalty ENUM('NONE','HALF_DAY'), early_tolerance_minutes SMALLINT UNSIGNED, early_penalty ENUM('NONE','HALF_DAY'), missed_punch_treatment ENUM('UNAUTHORIZED_ABSENCE','FLAG_ONLY'), regularize_within_days TINYINT UNSIGNED, double_tap_minutes SMALLINT UNSIGNED, window_before_minutes SMALLINT UNSIGNED, window_after_minutes SMALLINT UNSIGNED, is_active TINYINT(1) DEFAULT 1, created_at, updated_at (the stale-save token), created_by, updated_by`; `active_scope_key BIGINT UNSIGNED GENERATED ALWAYS AS (IF(is_active = 1, IFNULL(organization_id, 0), NULL)) VIRTUAL` with `UNIQUE (campus_id, active_scope_key)`; `UNIQUE (campus_id, code)`; CHECKs for every bound in `RULE_BOUNDS` and `late_grace_day_minutes <= late_grace_month_minutes`. Seed one **Default** (`code 'DEFAULT'`, name "Default (all organizations)") per campus: `INSERT IGNORE ... SELECT` taking `late_grace_day_minutes` / `late_grace_month_minutes` from `app_settings` (`hr.grace_day_max_minutes`, `hr.grace_month_minutes`) when they hold a valid whole number in range, else 30 / 90. Rights as listed; `HR.ATTENDRULE.ACCESS` "Open the Attendance rules menu", `.VIEW` "View the late and early attendance rules", `.ADD` "Create attendance rules", `.EDIT` "Change and switch off attendance rules" (**no description may contain the words "code" or "name"**, which breaks the role form's labels). **Show the migration to the user; do not run it.**
- [ ] **Step 3: Catalogue and nav.** Four codes, menu label `{code: "HR.ATTENDRULE", label: "Attendance rules"}`, nav item (icon `Hourglass`-like from lucide: `TimerReset` or any existing) in the "HRM settings" group after "Punch sync", `"HR.ATTENDRULE."` in the Settings `permissionPrefixes`; tests for the codes, the label, the item and the "no code / name word" rule.
- [ ] **Step 4: Verify:** `npm run lint`.

---

### Task 2: The day-status engine

**Files:**
- Create: `src/features/attendance/rules/day-status.js`
- Test: `src/features/attendance/test/day-status.test.js`

**Interfaces (pure):** all times are UTC epoch ms; `rules` is `{ lateGraceDayMinutes, lateGraceMonthMinutes, latePenalty, earlyToleranceMinutes, earlyPenalty, missedPunchTreatment, doubleTapMinutes, windowBeforeMinutes, windowAfterMinutes }`.
- `clockOn(date, 'HH:MM', dayOffset = 0) -> ms`: the India-local clock time on `date` ('YYYY-MM-DD') plus `dayOffset` days.
- `shiftTimes(date, shift) -> { startMs, endMs }` with `shift = { startTime, endTime, crossesMidnight? }`; `endMs` is on the next day when the shift crosses midnight (or `endTime <= startTime`).
- `clusterPunches(punchMs[], gapMinutes) -> [{ firstMs, lastMs, count }]`: sorted ascending; a punch joins the previous cluster when it is at most `gapMinutes` after the previous **punch** (not after the cluster's start); `gapMinutes = 0` joins only identical instants.
- `deriveDay({ date, plan, punches, rules, graceUsedBefore, nowMs }) -> { status, inMs, outMs, workedMinutes, lateMinutes, earlyMinutes, graceUsed, lateWithoutReason, earlyGoing, deductionDays, punchCount, clusterCount }`:
  - `plan`: `{ kind: 'WORK', startTime, endTime, crossesMidnight?, inWindowStart?, inWindowEnd?, outWindowStart?, outWindowEnd? } | { kind: 'WEEKLY_OFF' } | { kind: 'OTHER_OFF' } | { kind: 'HOLIDAY', name? } | { kind: 'NONE' }`; `punches` = the employee's punch instants (the caller already dropped devices that do not count and bad clocks).
  - **WORK:** search window = `[inWindowStart (the latest such clock at or before the start) else start − windowBeforeMinutes, outWindowEnd (the earliest such clock at or after the end) else end + windowAfterMinutes]`; candidate punches inside it (inclusive) are clustered; **0 clusters:** `nowMs < startMs` ⇒ `FUTURE`; `nowMs <= search end` ⇒ `IN_PROGRESS`; else `ABSENT`; **1 cluster:** `nowMs <= search end` ⇒ `IN_PROGRESS` (late minutes already known), else `MISSED_PUNCH`; **2+ clusters:** `inMs` = first cluster's `firstMs`, `outMs` = last cluster's `lastMs`, `workedMinutes = floor((out - in) / 60000)`; `lateMinutes = floor((in - start)/60000)` if positive; late classification as in Global Constraints (`lateWithoutReason`, `graceUsed = late` only when within grace); `earlyMinutes = floor((end - out)/60000)` if positive; `earlyGoing = earlyMinutes > earlyToleranceMinutes`; status: `LATE_AND_EARLY` (both), `LATE_NO_REASON`, `EARLY_GOING`, `PRESENT_LATE_GRACE`, `PRESENT`; `deductionDays = 0.5 * ((lateWithoutReason && latePenalty === 'HALF_DAY') + (earlyGoing && earlyPenalty === 'HALF_DAY'))`. A `MISSED_PUNCH` has `deductionDays` 0 (the rule `missedPunchTreatment` says how it is treated; the engine reports the status).
  - **WEEKLY_OFF / OTHER_OFF:** no punch ⇒ `WEEK_OFF` / `OTHER_OFF`; with punches (the calendar day, India time) ⇒ `WORKED_ON_OFF`. **HOLIDAY:** same with `HOLIDAY`. **NONE:** `NOT_ROSTERED`, with `inMs` / `outMs` = earliest / latest punch of the India calendar day when there are any.
  - A `date` after today (`nowMs` before the day starts in India) is `FUTURE` whatever the plan.
- `deriveMonth({ days: [{ date, plan, punches }], rules, nowMs }) -> { days: [deriveDay result + date], summary: { present, lateWithinGrace, lateWithoutReason, earlyGoing, missedPunch, absent, workedOnOff, graceUsed, deductionDays } }`: evaluates in date order, passing the grace used so far (only `graceUsed` of earlier days) into the next day; `present` counts `PRESENT`, `PRESENT_LATE_GRACE`, `LATE_NO_REASON`, `EARLY_GOING`, `LATE_AND_EARLY` (the employee came to work); `deductionDays` is the sum.

- [ ] **Step 1: Write the table tests** (shift 09:00-17:00 on `2027-03-03`, defaults 30 / 90 / 0 / 5 / 120 / 240, `nowMs` the next day unless stated; a helper `at('09:10')` = `clockOn('2027-03-03','09:10')`): in 08:55 out 17:00 ⇒ PRESENT; in 09:10 out 17:05 ⇒ PRESENT_LATE_GRACE, `lateMinutes 10`, `graceUsed 10`; **in 09:30 (exactly 30) ⇒ within grace; in 09:31 ⇒ LATE_NO_REASON, `graceUsed 0`, `deductionDays 0.5`**; `graceUsedBefore 60` with late 30 ⇒ within grace, `graceUsedBefore 61` with late 30 ⇒ LATE_NO_REASON; late 10 with `graceUsedBefore 85` ⇒ LATE_NO_REASON; `latePenalty NONE` ⇒ LATE_NO_REASON with `deductionDays 0`; in 09:00 out 16:40 ⇒ EARLY_GOING 20, `deductionDays 0.5`; out 16:59:30 ⇒ early 0 (whole minutes: 30 s early is not an early going); `earlyToleranceMinutes 10` with out 16:55 ⇒ PRESENT, with 16:45 ⇒ EARLY_GOING; late without reason and early ⇒ LATE_AND_EARLY, `deductionDays 1`; the **four double-tap examples of the design** (08:58:10 + 09:00:40 + 17:02 ⇒ IN 08:58:10, PRESENT; 08:58 + 09:02 only ⇒ MISSED_PUNCH; 16:58 + 17:01 + 17:03 with an 08:55 in ⇒ OUT 17:03, no early; 09:00 + 09:07 ⇒ two clusters, `workedMinutes 7`, EARLY_GOING); a punch exactly 5 minutes after the previous joins it, 5 min 1 s does not (cluster boundary); `doubleTapMinutes 0`; three punches (lunch) ⇒ IN earliest, OUT latest; **night shift 18:00-08:00 (crossesMidnight)**: in 18:05 on the 3rd, out 07:55 on the 4th ⇒ EARLY_GOING 5; out 08:10 on the 4th ⇒ PRESENT; a punch at 02:00 on the 4th alone ⇒ MISSED_PUNCH; no punch ⇒ ABSENT; one punch, `nowMs` inside the window ⇒ IN_PROGRESS, after the window ⇒ MISSED_PUNCH; no punch, `nowMs` before the shift ⇒ FUTURE, inside the window ⇒ IN_PROGRESS, after ⇒ ABSENT; punches outside the search window (07:00 when the window starts 07:00 minus 1 s) are ignored; the shift's own `inWindowStart` / `outWindowEnd` replace the default window; WEEKLY_OFF with no punch ⇒ WEEK_OFF, with a punch ⇒ WORKED_ON_OFF; OTHER_OFF; HOLIDAY with / without punches; NONE ⇒ NOT_ROSTERED and shows the day's earliest and latest punch; a future date ⇒ FUTURE; **deriveMonth:** grace is carried day to day in date order (days 1-3 with 25 min late each: days 1-3 within grace (25, 50, 75), day 4 with 25 more ⇒ 100 > 90 ⇒ LATE_NO_REASON; and day 4's lateness does **not** raise the total), the summary counts and `graceUsed`, `deductionDays` sums.
- [ ] **Step 2: Implement** `day-status.js` to those signatures (UTC maths with `Date.UTC`; India offset `330 * 60_000`; no `Intl`, no `new Date()` without an argument).
- [ ] **Step 3: Verify:** `npm run lint`.

---

### Task 3: Explanations, worked examples and "Try your own"

**Files:**
- Create: `src/features/attendance/rules/day-explain.js`, `rules/rule-examples.js`
- Test: `src/features/attendance/test/day-explain.test.js`, `rule-examples.test.js`

**Interfaces (pure):**
- `explainDay(result, rules, { graceUsedBefore = 0 } = {}) -> string`: one sentence per status, with the real numbers, e.g. PRESENT_LATE_GRACE "Present. Late 10 min, within grace (grace used 70 of 90 this month)."; LATE_NO_REASON "Late without valid reason: 35 min is over the 30-minute daily limit. Half-day deduction." (or "...would take the month's grace to 105 of 90." when the **month** limit is what is exceeded; both reasons when both); EARLY_GOING "Early going 20 min. Half-day deduction."; LATE_AND_EARLY both clauses and "Two half-day deductions."; MISSED_PUNCH "Missed punch: only one punch was recorded. Unauthorised absence unless regularised within 2 days." (wording follows `missedPunchTreatment`: `FLAG_ONLY` ⇒ "Missed punch: only one punch was recorded."); ABSENT "Absent: a duty day with no punch."; WEEK_OFF "Week off."; OTHER_OFF "Day off."; HOLIDAY; NOT_ROSTERED "Not rostered: no published duty plan for this day."; IN_PROGRESS; FUTURE; WORKED_ON_OFF "Punches on an off day." Penalty `NONE` omits the deduction sentence.
- `buildExamples(rules) -> [{ key, title, shiftText, inText, outText, graceBefore, result, text }]` for a 09:00-17:00 shift on `SAMPLE_DATE`, recomputed from `rules` (so the numbers follow the form): `within-grace` (late = min(10, dayLimit)); `over-day-limit` (late = dayLimit + 5); `over-month-limit` (grace used = monthLimit − 5, late = min(10, dayLimit)); `early-going` (early = tolerance + 20); `double-tap` (two taps `max(0, gap − 2)` minutes apart at the start, then the out punch); `missed-punch` (in only); `absent`; `week-off`. `graceBefore` is 60 for the first two, the month example sets its own; each `text` is `explainDay` of the engine's result (the engine runs for every example: **no text is typed per example**).
- `tryOwn({ startTime, endTime, inTime, outTime, graceUsedBefore }, rules) -> { result, text } | { error }`: `HH:MM` inputs (`outTime` / `inTime` may be blank = no punch); `error` is a short sentence for an invalid time or a shift where start equals end; a shift whose end is earlier than its start is a night shift crossing midnight, an out time earlier than the in time on a night shift is read on the next day.

- [ ] **Step 1: Write the tests:** with the default rules `buildExamples` returns the eight examples whose statuses are PRESENT_LATE_GRACE, LATE_NO_REASON, LATE_NO_REASON (month), EARLY_GOING, PRESENT (the double tap), MISSED_PUNCH, ABSENT, WEEK_OFF, and whose texts equal the design's sentences (late 10 min within grace with "grace used 70 of 90"; "35 min is over the 30-minute daily limit"; "would take the month's grace to ..."); **changing the rules changes the examples** (day limit 45 ⇒ the "over the day limit" example uses 50 minutes; month limit 120; tolerance 10 ⇒ the early example uses 30 minutes; penalty NONE ⇒ no "deduction" sentence; double-tap gap 0 ⇒ the double-tap example degrades to two separate punches and still renders); extremes (grace 0, day = month, tolerance 240, gap 30) render eight sentences without throwing; `explainDay` for each status incl. both reasons at once and `FLAG_ONLY`; `tryOwn`: valid input, blank out time ⇒ MISSED_PUNCH, blank in and out ⇒ ABSENT, `25:00` ⇒ error, start equal to end ⇒ error, a night shift 18:00-08:00 with in 18:05, out 07:55 ⇒ EARLY_GOING 5.
- [ ] **Step 2: Implement** both modules (they use only `day-status.js`, the constants and the passed `rules`).
- [ ] **Step 3: Verify:** `npm run lint`.

---

### Task 4: Repository, validation, service

**Files:**
- Create: `src/features/attendance/repositories/attendanceRuleRepository.js`, `validations/attendance-rule-validation.js`, `services/attendanceRuleService.js`
- Test: `src/features/attendance/test/attendance-rule-validation.test.js`, `attendance-rule-service.test.js`, `src/features/attendance/integration/attendance-rule-repository.test.js`

**Interfaces:**
- Repository (SQL only, `conn = db` last; named columns, bounded lists): `listRows(campusId, { limit, offset })`, `countRows`, `getRow(id)`, `getRowForUpdate(id, conn)`, `findByCode(campusId, code)`, `findActiveForScope(campusId, organizationId | null)`, `insertRow(data, conn) -> id`, `updateRow(id, data, userId, conn)`, `countActiveDefaults(campusId, conn)`. Rows include `updated_token` (`CONCAT(DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%s.'), LPAD(FLOOR(MICROSECOND(updated_at)/1000), 3, '0'), 'Z')`, as the shift master).
- Validation: `attendanceRuleSchema` — `code` (trim, upper-case, 1-20, letters / digits / `_` / `-`), `name` (trim, 1-100), `organizationId` (int or null), the ten numeric fields within `RULE_BOUNDS` (whole numbers; blank is an error, never 0), `latePenalty` / `earlyPenalty` / `missedPunchTreatment` enums, `isActive` boolean; refinement `lateGraceDayMinutes <= lateGraceMonthMinutes` ("The daily grace cannot be more than the monthly grace."); `updateAttendanceRuleSchema` = the same plus `expectedUpdatedAt`.
- Service (`HR.ATTENDRULE.VIEW / ADD / EDIT`, campus-wide via `requireCampusWide`): `list(actor, { page, pageSize })`; `get(actor, id)` (→ `ATTENDANCE_RULE_NOT_FOUND` 404 for a missing or another campus's rule); `create(actor, input)`; `update(actor, id, input)` — stale token ⇒ conflict "This rule was changed by someone else. Reload and try again."; duplicate code ⇒ conflict "A rule with this code already exists."; a second **active** rule for the same organization ⇒ conflict "An active rule already exists for this organization."; the **default** (organization NULL) cannot be given an organization, cannot be switched off while it is the only active default, and cannot be created a second time active; the organization must belong to the campus; audit `ATTENDANCE_RULE_CREATED` / `ATTENDANCE_RULE_UPDATED` (old and new values, no secrets) in the same transaction; `resolveForOrganization(campusId, organizationId) -> rules` (the active rule of that organization, else the active default; shaped as the engine's `rules` object; no actor: used by slice 3).

- [ ] **Step 1: Write the tests.** Validation: each bound (min and max accepted, one beyond refused), blank refused (not 0), day > month refused, code upper-cased and trimmed, bad characters refused. Service unit (mocked repository, `makeActor`): authorization cases for list / create / update (no session, no right, right at another campus, a scoped right does not count); create audits inside the transaction; duplicate code, second active rule for an organization, an organization of another campus, the default cannot get an organization / be switched off / be duplicated, stale token ⇒ conflict, update writes only on a changed value, `resolveForOrganization` prefers the organization's rule, falls back to the default, and returns the engine's field names. Integration (`chams_test`): create two organizations' rules and one default; the unique active-scope key refuses a second; deactivating then creating another active one for that organization works; the seeded Default is returned by `resolveForOrganization` for an organization without a rule.
- [ ] **Step 2: Implement** repository, validation and service.
- [ ] **Step 3: Verify:** `npm run lint`.

---

### Task 5: The screens (list, form with live examples, info dialog)

**Files:**
- Create: `actions/attendance-rule-actions.js`, `components/attendance-rule-form.jsx`, `components/rule-examples.jsx`, `components/attendance-rules-table.jsx`, `components/attendance-rule-info-dialog.jsx`, `pages/attendance-rules-page.js`, `pages/create-attendance-rule-page.js`, `pages/edit-attendance-rule-page.js`, the route files under `src/app/(portal)/(settings)/settings/hrm/attendance-rules/` (`page.js`, `loading.js`, `new/page.js`, `new/loading.js`, `[id]/edit/page.js`, `[id]/edit/loading.js`)
- Test: `test/attendance-rule-form.test.jsx`, `rule-examples.test.jsx`, `attendance-rules-table.test.jsx`, `attendance-rule-actions.test.js`

**Interfaces:**
- Actions: `createAttendanceRuleAction(data)`, `updateAttendanceRuleAction(id, data)` (`runAction`, `revalidatePath("/settings/hrm/attendance-rules")`).
- `RuleExamples({ rules })` (client, no state of its own except "Try your own"): renders `buildExamples(rules)` as a table (columns In, Out, "What the employee gets", with the status as a coloured `Badge` — theme tokens: success for Present, warning for the late / early statuses, destructive for Missed punch and Absent, muted for off days) under the heading "Worked examples — 09:00 to 17:00 shift", and a **Try your own** area (shadcn `Field`s: shift start, shift end, in, out, grace used earlier this month; the result sentence below, `role="status"`, an error line for an invalid time). `rules` come from the form's live values: invalid or blank numbers fall back to the last valid ones so the panel never breaks while typing.
- `AttendanceRuleForm({ rule?, organizations, isEdit, readOnly })` (RHF + `zodResolver`, the Add-user layout of the master pattern): card "Rule set" (code, name, organization select "All organizations (default)" + the organizations, Active checkbox on edit), card "Late coming" (grace per day, grace per month, "A late beyond the grace costs": half day / nothing), card "Early going" (tolerance minutes, "An early going costs"), card "Punches" (missed punch treated as: Unauthorised absence unless regularised / Only flagged; regularise within days; punches closer than N minutes count as one; look for the IN punch from N minutes before the shift; look for the OUT punch until N minutes after it), then **`RuleExamples` fed by `useWatch`** at the bottom (and on the right on wide screens). Save = create / update action; stale or duplicate errors keep the values and show the message; offline disables Save.
- `AttendanceRulesTable({ items, canManage })`: code, name, organization ("All organizations" for the default), the two grace numbers, penalties, Active badge, row actions Edit (`HR.ATTENDRULE.EDIT`) and **Examples** (a dialog with `RuleExamples` for that row). `AttendanceRuleInfoDialog`: what it is / what it is for / an example sentence ("A nurse who reaches the ward at 09:20 for a 09:00 shift is 20 minutes late...").
- Pages: list (`HR.ATTENDRULE.ACCESS`, add button with `.ADD`), create, edit (`ATTENDANCE_RULE_NOT_FOUND` ⇒ `notFound()`); the organizations list from the existing organization service / repository (names only).

- [ ] **Step 1: Write the tests:** form — fields show the values; changing "Grace minutes per day" to 45 **changes the worked examples at once** (the "over the day limit" example now reads 50 minutes); day > month shows the field message and no save; blank number shows an error (not 0); Save calls the action once with numbers (not text); a conflict message is shown and values kept; read-only without EDIT; offline disables Save; the default rule's organization select is disabled with "The default rule applies to every organization"; examples — eight rows, badges, `role="status"` result in Try your own, an invalid time shows the error, a night shift works; table — rows, "All organizations", the Examples dialog opens, Edit only with the right; actions — `runAction` and `revalidatePath`.
- [ ] **Step 2: Implement** everything above.
- [ ] **Step 3: Verify:** `npm run lint` and `NODE_ENV=production npm run build`.

---

### Task 6: The grace settings move out of the HR policy page

**Files:**
- Modify: `src/features/hr-policy/components/hr-policy-form.jsx`, `src/features/hr-policy/test/hr-policy-form.test.jsx`
- (No change to `hrPolicyService`, the schema or the `app_settings` keys: they stay and nothing reads the two grace keys any more; the migration copied their values into the Default rule.)

- [ ] **Step 1: Update the form:** remove the two inputs `graceMonthMinutes` and `graceDayMaxMinutes` from the form's field list and show, in their place, a note "Late-coming grace is now set in **Attendance rules**" with a link to `/settings/hrm/attendance-rules`. The two values stay in the form's default values, so saving the page still sends them unchanged and validation passes. Update the existing form test: those two inputs are gone, the note and the link exist, the save payload still contains the two (unchanged) values.
- [ ] **Step 2: Verify:** `npm run lint`.

---

### Task 7: E2E (written, not run), docs

**Files:** Create `e2e/attendance-rules.spec.js`; modify `Version.MD`, `doc/plan/phase-1-platform-foundation.md`, `doc/plan/open-questions.md`, `doc/plan/design-hrm-attendance-punches.md` (status line).

- [ ] **Step 1: Write `e2e/attendance-rules.spec.js`** (style of `e2e/punch-sync.spec.js`): as the Super Administrator open Settings → HRM → Attendance rules; the seeded Default is listed (30 / 90 / half day); **Add rule** for an organization: changing the daily grace in the form changes the example text ("over the 45-minute daily limit"), "Try your own" with in 09:10 shows "Late 10 min, within grace"; save, the rule is listed and audited (`ATTENDANCE_RULE_CREATED`); a second active rule for the same organization is refused with the message; the default cannot be switched off; the HR policy page no longer has the grace inputs and links to the new screen.
- [ ] **Step 2: Docs:** `Version.MD` (what the master and the examples are, the engine, grace moves, migration `0076` not applied, tests written not run); tick S2 in the phase checklist; `open-questions.md` ("Attendance punches": A1-A4 now built as assumptions, to confirm); status line in the design.
- [ ] **Step 3: Final verify:** `npm run lint` and `NODE_ENV=production npm run build`; report the files, the migration awaiting approval, the test commands.

---

## Self-review

- **Spec coverage:** the master with every field of the design table (Task 1, 4, 5); worked examples that recompute live and "Try your own" (Tasks 3, 5); the engine with clusters, grace, early, missed, off days, night shift, today (Task 2); grace moves (Tasks 1 and 6); rights and nav (Task 1). Not in S2: the My attendance screen and its roster / punch / holiday reads (S3).
- **Names consistent:** `deriveDay`, `deriveMonth`, `clusterPunches`, `clockOn`, `shiftTimes`, `explainDay`, `buildExamples`, `tryOwn`, `resolveForOrganization`, `DEFAULT_RULE_VALUES` are used identically across tasks; the engine's `rules` field names equal the repository's camelCase.
- **Open risk for the builder:** the examples must never be typed text: every sentence comes from `explainDay` over an engine result, so a later change of the policy wording happens in one place.
