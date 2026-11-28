# Design: leave and attendance masters (leave types, entitlement rules, shifts, holidays)

Approved by the owner 2026-11-22 (scope in chat: "start with leave and attendance masters", then "build the entitlement rules now"). Source of the rules: HR Policy - TMC Draft 2
pp. 30-39 (`design_templates/hr_Policy/`), a **draft**: every seeded value is an editable default, not a hard-coded rule. Legacy data comes later through the usual import tooling
(masters carry `legacy_id`); `medi_hrm` holds 12 leave types, 106 shifts, 106 yearly holidays, 174 department-shift rows, 6 request types.

## Intent and why
HR needs the reference data that leave balances, shift rosters, attendance and payroll will be built on: which leave types exist, who is entitled to how much of each, which shifts
exist (and which a department may use), and the holiday calendar. Entitlements are **data per leave type and employment category**, so a policy change is an edit, not a release.

## Goals
- Four managed lists under Settings -> HRM settings: **Leave types** (with their entitlement rules), **Shifts** (with the approved department matrix), **Holidays**, and the **attendance and leave rule values** on the existing Policy settings page.
- Policy Draft 2 values seeded as defaults; everything editable and audited; deactivate, never delete.
- Ready for the later legacy import (`legacy_id` on leave types, shifts, holidays) with no schema change then.

## Non-goals / anti-goals
- No leave application, balance, accrual run, approval, roster, punch or payroll logic (later slices; they read these masters).
- No guessing beyond the pages read and the owner's answers: **maternity leave (180 days, females only)** and **conference leave (doctors only, 7 days a year)** come from the owner (2026-11-22), not from pp. 30-39; their category coverage is my default (see Seed) and editable.
- Anti-goals: a rule hard-coded in services; a master row deleted; an entitlement that applies to a category by name instead of by id.

## Constraints
CLAUDE.md rules 1-17; master-crud-pattern for every list screen (shadcn, `useActionState` not allowed, Field/FieldLabel/FieldError, Server Action -> service -> repository, audit in the same transaction,
paginated and bounded lists). Rights `HR.<AREA>.ACCESS|VIEW|ADD|EDIT`, scoped campus-wide. New migration `0052` (shown to the owner before applying). No new npm package.

## Approaches
- **A (chosen):** dedicated features for the three lists that have more than a name (`leave-type` with an entitlement dialog, `shift` with a matrix dialog, `holiday`), the same shape as `employment-category` / `seniority-level`; rule values on the existing HR policy settings page.
- B: add all three to the config-driven `hr-master` feature. Rejected: that feature fits name + optional parent + one extra text; entitlements, times and a matrix do not.
- C: store the entitlements as JSON on the leave type. Rejected: not queryable by category, no foreign key to `employment_categories`, no per-row audit.

## Design
**`leave_types`:** `id, campus_id, code (unique per campus, upper-case, <= 10), name (unique per campus), is_paid, half_day_allowed, counts_for_weekly_off (a paid or ESI day that counts toward the "five days of work"), gender_restriction ENUM('ANY','FEMALE','MALE') DEFAULT 'ANY', doctors_only TINYINT DEFAULT 0, is_active, legacy_id UNIQUE NULL`, audit columns. The two eligibility columns are stored now and enforced later, when leave applications exist (gender comes from `person_profiles.gender`; **how a person is recognised as a doctor is an open question**: CHAMS has no doctor flag on employees yet, only the Doctor types master).
**`leave_entitlements`:** `id, leave_type_id FK, employment_category_id FK, days_per_year DECIMAL(5,1), credit_mode ENUM('MONTHLY','ON_COMPLETION','YEARLY','PER_OCCASION','NONE') (PER_OCCASION: `days_per_year` is the maximum for one occasion, e.g. maternity, with no yearly accrual), min_service_months SMALLINT, max_balance DECIMAL(5,1) NULL (NULL = no cap), lapses_at_year_end TINYINT, excludes_esi TINYINT, note VARCHAR(200) NULL`, UNIQUE (leave_type_id, employment_category_id), audit columns. The "year" is the employee's service year (policy: "every 12 months of continuous service").
**`shifts`:** `id, campus_id, code (unique), name, kind ENUM('WORK','WEEKLY_OFF','OTHER_OFF'), start_time TIME NULL, end_time TIME NULL, crosses_midnight, break_start TIME NULL, break_end TIME NULL, in_window_start/in_window_end/out_window_start/out_window_end TIME NULL (punch windows), is_night_shift, is_active, legacy_id UNIQUE NULL`; a `WORK` shift needs start and end time.
**`department_shifts`:** `department_id FK, shift_id FK`, PK (department_id, shift_id): the **approved shift matrix** (the policy: HODs may map only approved shifts).
**`holidays`:** `id, campus_id, holiday_date DATE, name, holiday_type ENUM('NATIONAL','FESTIVAL','SPECIAL'), is_active, legacy_id UNIQUE NULL`, UNIQUE (campus_id, holiday_date, name); list bounded by year.
**Request types** (leave, half-day leave, missed punch, one-hour permission, on duty, compensatory off) are a constant in code (`src/features/leave-type/constants/request-types.js`), not a table: they name approval flows that are built later.
**Policy settings** (existing `app_settings` + Policy settings page), new keys with Draft 2 defaults: `hr.grace_month_minutes` 90, `hr.grace_day_max_minutes` 30, `hr.one_hour_per_year` 6, `hr.one_hour_per_month` 1, `hr.regularize_level1_max` 3, `hr.regularize_level2_max` 6,
`hr.attendance_lock_day` 1, `hr.attendance_lock_time` 18:00, `hr.leave_max_consecutive_days` 5, `hr.leave_director_above_days` 4, `hr.leave_window_days` 30, `hr.leave_window_max_days` 4, `hr.comp_off_within_days` 60, `hr.hod_approval_days` 3.
**Seed (in migration 0052, `INSERT IGNORE`, per campus):** leave types Casual (CL), Annual (AL), Sick (SL), Leave without pay (LWP), Maternity (ML, gender FEMALE), Conference (CNFL, doctors only), Weekly off (WO), National and festival holiday (NFH), Night off (NO), One-hour permission (OHP), Special leave with pay (SLP), Special leave without pay (SLW), ESI leave (ESI), Compensatory off (CO).
Entitlements seeded only where the policy gives a number: **CL** 12/year, credited monthly, lapses at year end, all five categories; **AL** 12 after 12 months' service, max balance 24, Permanent and Contract only (the post-retirement row: 0 days, no cap, note "balance at retirement carries forward"); **SL** 12/year monthly, lapses, Permanent only, excludes ESI; **LWP** 12/year monthly, all five categories; **ML** (owner) 180 days per occasion (`PER_OCCASION`), paid, Permanent and Contract; **CNFL** (owner) 7 days a year (`YEARLY`), lapses at year end, paid, Permanent and Contract. The two category lists for ML and CNFL are **my default** (the owner gave days and eligibility, not categories) and are editable in the Entitlements dialog. Everything else has no entitlement rows (rule-based, not a quota).
**Rights:** `HR.LEAVETYPE.*`, `HR.SHIFT.*`, `HR.HOLIDAY.*` (ACCESS/VIEW/ADD/EDIT) to Super Administrator and Administrator; the rule values use the existing `HR.POLICY.*`.
**Screens:** `/settings/hrm/leave-types` (list, add/edit, "Entitlements" dialog: one row per employment category), `/settings/hrm/shifts` (list, add/edit, "Departments" dialog for the matrix), `/settings/hrm/holidays` (filter by year, add/edit), plus the new fields on the Policy settings form.

## Left to the builder
Column widths, dialog layout, exact validation messages, info-dialog wording (what it is / what it's for / example, as the other masters), test fixtures. A rule that needs a new column goes back to the owner.

## Tests and gates
Tests written, run only when the owner approves. Migration shown before it is applied. Lint and build before finishing.

## Addendum 2026-11-22: holidays per institution (owner: "for the holiday institution wise difference is there")
A holiday applies to **all institutions of the campus by default**; it can instead be limited to chosen institutions (CHAMS organizations). One holiday row can cover several institutions.
- **Migration `0053` (new; 0052 is already applied):** table `holiday_organizations (holiday_id FK -> holidays.id, organization_id FK -> organizations.id, PRIMARY KEY (holiday_id, organization_id), created_at, created_by)`. **No rows = all institutions.** Existing holidays keep no rows. No change to `holidays`.
- **Service:** `holidayService.getOrganizations(actor, id)` and `saveOrganizations(actor, id, { organizationIds, expectedUpdatedAt })` (same token + diff-under-FOR-UPDATE pattern as `shiftService.saveDepartments`; organizations of the actor's campus only; at most 50; audit with the added and removed ids only). `list` takes an optional `organizationId` filter: a holiday matches when it has no rows (all) OR has a row for that organization. The list rows carry the names of their institutions.
- **Duplicates:** the existing UNIQUE (campus, date, name) stays: two holidays with the same date and name are refused whatever their institutions (use one holiday and tick several institutions).
- **UI:** Institutions dialog per holiday (checkbox list of the campus's organizations, "Leave all unticked = every institution"); the table gets an Institutions column ("All institutions" or the names); the list gets an institution filter next to the year (shadcn select with an "All institutions" choice). Rights: the existing HR.HOLIDAY.* (VIEW to read, EDIT to save).
- **Not in this change:** applying the rule to attendance or leave (later modules read `holiday_organizations`); the legacy holiday import (the legacy list has no institution column, so imported holidays stay "all institutions").
