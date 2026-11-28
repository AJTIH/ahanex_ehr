# Leave Credits and Balances Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo rules override the skill defaults (CLAUDE.md):** the user commits manually — **no `git add` / `git commit` steps**; **write every test, run none** (`npm test`, `test:integration`, `test:e2e` only when the user approves) — so a test step is "write", and the only commands run are `npm run lint` and `npm run build` at the end of a task group; never open a browser.

**Goal:** Credit leave to employees by their employment category's rules into an append-only ledger (HR-run preview-then-post), let HR set the category rules and the lapse / category-change policy, and show every employee their balance on the dashboard and in the profile.

**Architecture:** One new table `leave_balance_entries` (append-only; balance = sum of rows). Pure rule modules (`rules/`) turn an employment's terms + category rules + policy + existing ledger into the rows that are due; services call them inside `withTransaction()` with audit rows. Existing leave-type entitlement data and the leave-type service stay the single writer of the category rules; the new "Leave by category" screen is a category-centred view over them.

**Tech Stack:** Next.js 16 App Router (JS), MySQL 8 via `mysql2/promise` (repository layer), zod, React Hook Form, shadcn/ui, Vitest (unit / component / integration on `chams_test`), Playwright (written, not run).

**Spec:** `doc/plan/design-hrm-leave-credits-and-balances.md` (approved 2026-11-25). Read it first; this plan only adds the decisions it leaves to the builder.

## Global Constraints

- CLAUDE.md rules 1-17; layering Server Action -> service -> repository; one `withTransaction()` per write with `auditService.record(..., conn)` inside it; rule 7 (ledger rows never updated or deleted); rule 16 (every list paginated / bounded).
- Days are `DECIMAL(5,1)` (strings from the pool: use the repo's decimal helpers, never float arithmetic on stored sums — compute in tenths as integers); dates are `DATE` and travel as `'YYYY-MM-DD'` strings; timestamps UTC `DATETIME(3)`; the campus day is Asia/Kolkata.
- Employees are shown by **Emp No** (`employees.employee_no`) only, never `emp_id`.
- The ESI flag (`person_statutory.esi_status`) is read only inside the posting service; never returned, rendered, logged or put in an audit row.
- Strict shadcn (generate a component only if its dependencies are installed; ask before any npm install), `Field`/`FieldLabel`/`FieldError`, theme tokens only, light/dark and mobile width. Navigation only in `src/constants/nav.js`.
- **Schema change = owner approval:** show migration `0073` to the owner before it is applied; do not run `db:migrate` yourself.
- No new npm package. No new business rule beyond the spec; a gap goes to `doc/plan/open-questions.md`, not into code.
- Accrual start default `2027-01-01`; common year end default `12-31`; S2 default `RESTART`; S3 default `HR_DECIDES`; S4 default `JOINING_DAY`.

## Review Focus

1. **Joined on the 29th-31st:** credit dates are `addMonths(anchor, j)` computed from the anchor each time (31 Jan + 1 month = 28/29 Feb, 31 Mar stays the 31st), so the day never drifts and `credit_key` never changes — tested in Task 3.
2. **Contract renewal / same-category term:** a new term with the *same* category must not restart the year or lapse anything — tested in Task 3.
3. **Two HR users press Post together:** the unique key makes the second run post nothing and show "already credited", not an error — tested in Task 7 (integration).
4. **Ended employment, future as-of, as-of before joining or before accrual start:** no rows, no crash — tested in Task 3 and Task 7.
5. **Carry-forward above the new category's `max_balance`, or into a type the new category does not allow:** capped / uncapped as decided in Task 3; a negative adjustment never creates a lapse row — tested in Tasks 3 and 6.

## File Structure

New feature `src/features/leave-balance/`:

| File | Responsibility |
| --- | --- |
| `constants/leave-balance-constants.js` | enums, policy keys, defaults, skip-reason codes |
| `rules/dates.js` | pure ISO-date helpers |
| `rules/cycles.js` | pure: segments (category restarts) and cycles (year basis) |
| `rules/accrual.js` | pure: `planPosting` (rows due, skipped reasons, awaiting-HR cycles) |
| `repositories/leaveLedgerRepository.js` | SQL for `leave_balance_entries` |
| `repositories/leaveCreditRepository.js` | SQL: employments in scope, terms, rules, ESI / gender, balances |
| `services/leaveCreditPolicyService.js` | read / save S1a, S2, S3, S4, accrual start |
| `services/leaveLedgerService.js` | reads, opening / adjust, carry-forward / lapse, awaiting list |
| `services/leaveCreditService.js` | `preview`, `post` |
| `services/leaveBalanceReadService.js` | own / in-scope balance cards for dashboard + profile |
| `validations/*.js`, `actions/*.js`, `pages/*.js`, `components/*.jsx`, `test/`, `integration/` | per task |

Modified: `database/migrations/0073_*.sql` (new), `src/constants/permission-catalogue.js`, `src/constants/nav.js`, `src/constants/test/permission-catalogue.test.js`, `src/features/leave-type/{repositories,services,validations,components}`, `src/features/dashboard/pages/dashboard-page.js`, `src/features/profile/{components/profile-nav.jsx,pages/profile-page.js}`, new route files under `src/app/(portal)/(settings)/settings/hrm/` and `src/app/(portal)/(hr)/hr/leave/`, `Version.MD`, `doc/plan/phase-1-platform-foundation.md`.

---

### Task 1: Migration 0073, rights and catalogue

**Files:**
- Create: `database/migrations/0073_create_leave_balance_ledger.sql`
- Modify: `src/constants/permission-catalogue.js` (add 4 codes after `HR.LEAVETYPE.*`, and `{code: "HR.LEAVE", label: "Leave balances"}` in the group list near line 232), `src/constants/test/permission-catalogue.test.js`
- Test: `src/features/leave-balance/integration/leave-balance-schema.test.js`

**Interfaces:**
- Produces: table `leave_balance_entries`; column `leave_types.year_basis`; settings keys (`hr.leave_accrual_start_date`, `hr.leave_common_year_end`, `hr.leave_category_change_year`, `hr.leave_category_change_balance`, `hr.leave_first_credit`); rights `HR.LEAVE.ACCESS|VIEW|PROCESS|ADJUST`.

- [ ] **Step 1: Write the migration** (header comment in the style of `0071`; mirror how `0052` inserts `app_settings` rows and rights — read it first):
  - `leave_balance_entries(id BIGINT UNSIGNED PK AI, campus_id, employment_id, leave_type_id, cycle_start DATE NULL, entry_kind ENUM('OPENING','CREDIT','DEBIT','REVERSAL','LAPSE','CARRY_FORWARD','ADJUSTMENT'), days DECIMAL(5,1) NOT NULL, effective_on DATE NOT NULL, credit_key VARCHAR(40) NULL, reverses_entry_id BIGINT UNSIGNED NULL, leave_application_id BIGINT UNSIGNED NULL, note VARCHAR(200) NULL, created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3), created_by BIGINT UNSIGNED NULL)`; FKs to `campuses`, `employments`, `leave_types`, self FK on `reverses_entry_id`; `CHECK (days <> 0)`; `CHECK (entry_kind NOT IN ('OPENING','ADJUSTMENT') OR note IS NOT NULL)`; `UNIQUE uk_leave_entries_key (employment_id, leave_type_id, entry_kind, credit_key)`; `INDEX idx_leave_entries_balance (employment_id, leave_type_id, effective_on)`. **No `updated_at`** (append-only).
  - `ALTER TABLE leave_types ADD COLUMN year_basis ENUM('COMMON_DATE','SERVICE_YEAR') NOT NULL DEFAULT 'COMMON_DATE' AFTER doctors_only;` then `UPDATE leave_types SET year_basis = 'SERVICE_YEAR' WHERE code = 'AL';`
  - `INSERT IGNORE` settings: accrual start `2027-01-01`, common year end `12-31`, change-year `RESTART`, change-balance `HR_DECIDES`, first credit `JOINING_DAY`.
  - `INSERT IGNORE` the four rights; grant to `SUPER_ADMIN` and `ADMIN` like `0052` does.
- [ ] **Step 2: Catalogue + test.** Add the four codes (descriptions: "Open the Leave balances menu", "View leave balances and the ledger in scope", "Run leave credit processing", "Post opening balances, adjustments, carry-forward and lapse"). Extend the catalogue test the way `HR.LEAVETYPE` is covered.
- [ ] **Step 3: Write the schema test** (integration, `chams_test`): inserting two `CREDIT` rows with the same `(employment, type, kind, credit_key)` fails with `ER_DUP_ENTRY`; two `ADJUSTMENT` rows with `credit_key NULL` both insert; `days = 0` is rejected; an `OPENING` row without a note is rejected; `leave_types.year_basis` of the seeded `AL` is `SERVICE_YEAR` and of `CL` is `COMMON_DATE`.
- [ ] **Step 4: Show the SQL to the owner and wait for the go-ahead before anything applies it.**

---

### Task 2: Constants and date / cycle rules (pure)

**Files:**
- Create: `src/features/leave-balance/constants/leave-balance-constants.js`, `rules/dates.js`, `rules/cycles.js`
- Test: `src/features/leave-balance/test/dates.test.js`, `cycles.test.js`

**Interfaces — Produces:**
```js
// constants
export const YEAR_BASIS = { COMMON_DATE: "COMMON_DATE", SERVICE_YEAR: "SERVICE_YEAR" };
export const CATEGORY_CHANGE_YEAR = ["RESTART", "CONTINUE"];
export const CATEGORY_CHANGE_BALANCE = ["HR_DECIDES", "CARRY_ALL", "LAPSE_ALL"];
export const FIRST_CREDIT = ["JOINING_DAY", "AFTER_FIRST_MONTH"];
export const POLICY_KEYS = { accrualStartDate, commonYearEnd, categoryChangeYear, categoryChangeBalance, firstCredit }; // -> the hr.leave_* strings of Task 1
export const POLICY_DEFAULTS = { accrualStartDate: "2027-01-01", commonYearEnd: "12-31", categoryChangeYear: "RESTART", categoryChangeBalance: "HR_DECIDES", firstCredit: "JOINING_DAY" };
export const SKIP_REASONS = ["CATEGORY_NOT_ALLOWED","NOT_A_CREDIT_MODE","BEFORE_ACCRUAL_START","BELOW_MIN_SERVICE","AT_MAX_BALANCE","ESI_EXCLUDED","GENDER","DOCTORS_ONLY","INACTIVE_TYPE","ALREADY_CREDITED"];
// dates.js (all take/return 'YYYY-MM-DD')
export function addDays(iso, n): string
export function addMonths(anchorIso, n): string          // from the anchor, clamped to month end: ("2027-01-31", 1) -> "2027-02-28"
export function compareIso(a, b): -1 | 0 | 1
export function completedMonths(fromIso, toIso): number  // whole months between, anniversary-day aware
export function commonYearEndOn(iso, mmdd): string       // the first common year-end on or after iso; "02-28" means the last day of February
// cycles.js
export function buildSegments({ startedOn, endedOn, terms, categoryChangeYear }): Segment[]
//   terms: [{ startOn, categoryId }] ascending; Segment = { start, end|null, categoryId, anchor, endedBy: "CATEGORY_CHANGE"|"EMPLOYMENT_END"|null }
export function cyclesOfSegment(segment, { basis, commonYearEnd, upTo }): Cycle[]   // Cycle = { start, end, closedBy: "YEAR_END"|"CATEGORY_CHANGE"|"EMPLOYMENT_END" }  // why the cycle ends, independent of upTo; lapse due when cycle.end < asOf
export function cycleOn(segments, date, { basis, commonYearEnd }): Cycle | null
```
Decisions: with `RESTART` a new segment starts only when a term's `categoryId` **differs** from the previous term's (a renewal into the same category does not split); `anchor` = the segment's start (employment `startedOn` for the first segment, else the term start); with `CONTINUE` there is one segment and `anchor = startedOn`. SERVICE_YEAR cycles are `anchor + 12n months`; COMMON_DATE cycles end on each common year-end and start the day after; every cycle is cut at its segment end.

- [ ] **Step 1: Write the tests** (names + the assertions that pin the values):
  - `addMonths("2027-01-31", 1) === "2027-02-28"`, `addMonths("2027-01-31", 2) === "2027-03-31"`, `addMonths("2028-01-31", 1) === "2028-02-29"`.
  - `completedMonths("2027-03-20","2028-03-19") === 11`, `("2027-03-20","2028-03-20") === 12`.
  - `commonYearEndOn("2027-10-20","12-31") === "2027-12-31"`; with `"03-31"` → `"2028-03-31"`; `"02-28"` on `"2028-02-10"` → `"2028-02-29"`.
  - `buildSegments` with two terms of the **same** category → one segment; two terms of different categories (Permanent from `2027-09-01`) and `RESTART` → two segments, the first `end "2027-08-31"`, `endedBy "CATEGORY_CHANGE"`, second `anchor "2027-09-01"`; with `CONTINUE` → one segment.
  - `cyclesOfSegment` SERVICE_YEAR for anchor `2027-03-20` → first cycle `2027-03-20..2028-03-19`; COMMON_DATE for the same segment → first cycle `2027-03-20..2027-12-31`, second `2028-01-01..2028-12-31`; a segment that ended `2027-08-31` cuts its last cycle there with `closedBy "CATEGORY_CHANGE"`.
- [ ] **Step 2: Implement** the three files to those signatures (integer month arithmetic from the anchor; no `Date` local-time use — build with `Date.UTC`).

---

### Task 3: Accrual planning (pure)

**Files:**
- Create: `src/features/leave-balance/rules/accrual.js`
- Test: `src/features/leave-balance/test/accrual.test.js`

**Interfaces — Consumes:** Task 2. **Produces:**
```js
export function roundToHalf(x: number): number                    // Math.round(x * 2) / 2
export function monthlyIncrement(daysPerYear: number, k: number): number   // roundToHalf(d*k/12) - roundToHalf(d*(k-1)/12)
export function planPosting(input): { entries: PlannedEntry[], skipped: Skipped[], awaiting: AwaitingCycle[] }
// input = {
//   employment: { id, startedOn, endedOn },
//   terms: [{ startOn, categoryId }],
//   rules: Map<categoryId, Map<leaveTypeId, { daysPerYear, creditMode, minServiceMonths, maxBalance, lapsesAtYearEnd, excludesEsi }>>,
//   leaveTypes: Map<leaveTypeId, { code, isActive, yearBasis, genderRestriction, doctorsOnly }>,
//   person: { gender: "FEMALE"|"MALE"|"OTHER"|null, isEsi: boolean },
//   policy: { accrualStartDate, commonYearEnd, categoryChangeYear, categoryChangeBalance, firstCredit },
//   ledger: [{ leaveTypeId, entryKind, creditKey, days /*tenths integer*/, effectiveOn, cycleStart }],
//   asOf: "YYYY-MM-DD" }
// PlannedEntry = { leaveTypeId, entryKind: "CREDIT"|"LAPSE"|"CARRY_FORWARD", days /*tenths, signed*/, effectiveOn, cycleStart, creditKey, note|null }
// Skipped = { leaveTypeId, reason /*SKIP_REASONS*/, onDate|null }
// AwaitingCycle = { leaveTypeId, cycleStart, cycleEnd, remainingTenths }   // old cycles closed by a category change under HR_DECIDES, balance > 0, no L:/C:out: row yet
```
Rules to implement (spec "Credit rules"; days always integer tenths internally):
- **Credit dates:** `addMonths(anchor, j)` per segment, `j >= 0` for `JOINING_DAY`, `j >= 1` for `AFTER_FIRST_MONTH`; a date belongs to the cycle containing it; `k` = its 1-based ordinal among the credit dates inside that cycle; only dates `>= accrualStartDate`, `<= min(asOf, endedOn)`, and inside the segment. `credit_key` = `M:<cycleStart>:<k>`.
- **Per mode** (rule = the category of the segment on that date): `MONTHLY` → `monthlyIncrement(days, k)`; `ON_COMPLETION` → `days` on each `addMonths(startedOn, 12n)` (n ≥ 1) with `completedMonths(startedOn, date) >= minServiceMonths`, key `Y:<date>`; `YEARLY` → `days` in full on each cycle start (also a part-year first cycle), key `Y:<cycleStart>`; `PER_OCCASION` / `NONE` → skipped `NOT_A_CREDIT_MODE`.
- **Gates (skip with reason, no row):** type inactive; no rule for the segment's category (`CATEGORY_NOT_ALLOWED`); `minServiceMonths` not met since `startedOn` (`BELOW_MIN_SERVICE`, not reset by a category change); `excludesEsi && person.isEsi` (`ESI_EXCLUDED`); `genderRestriction` not matched (`GENDER`); `doctorsOnly` (`DOCTORS_ONLY`, always skipped — no doctor flag exists yet); keys already in `ledger` (`ALREADY_CREDITED`).
- **Cap:** a credit is cut to `maxBalance - currentBalance` (ledger sum + earlier planned rows of the same type), floor 0; when cut, the row's `note` = `capped at N`; fully cut → skipped `AT_MAX_BALANCE`.
- **Lapse:** for a cycle that ended on `end` with `closedBy "YEAR_END"`, once `asOf > end` and the type's rule has `lapsesAtYearEnd`: one `LAPSE` row `-(sum of that type's rows whose cycleStart = the cycle start)` if positive, key `L:<cycleStart>`, `effectiveOn = end`. Never a lapse for a non-positive remainder.
- **Category change (`closedBy "CATEGORY_CHANGE"`, `lapsesAtYearEnd` of the old rule):** `HR_DECIDES` → no row, report in `awaiting`; `LAPSE_ALL` → `LAPSE` as above; `CARRY_ALL` → pair of `CARRY_FORWARD` rows: `-n` in the old cycle (key `C:out:<oldCycleStart>`) and `+n` in the new cycle (key `C:in:<oldCycleStart>`), `n` = remaining, cut to the new category's `maxBalance` headroom when it has a rule for the type, uncapped when it has none; the cut-off remainder lapses (`L:<oldCycleStart>`). A type with `lapsesAtYearEnd = 0` is untouched.
- **OPENING / ADJUSTMENT** rows in `ledger` count toward the balance and the cap, never toward `k`.
- Nothing is planned for dates before the accrual start, after `asOf`, after `endedOn`, or for an `asOf` before the joining date.

- [ ] **Step 1: Write the tests**, with these exact expectations (policy defaults unless stated; start `2027-01-01`):
  - `monthlyIncrement(12,1)=1`, `(6,1)=0.5`, `(18,2)=1.5`, `(10,1)=1`, `(10,2)=0.5`, `(10,3)=1`; the 12 increments of 10/yr sum to `10`.
  - Permanent, CL `MONTHLY 12`, `COMMON_DATE`, joined `2026-03-20`, `asOf 2027-03-25`: credits dated `2027-01-20`, `02-20`, `03-20` with keys `M:2027-01-01:1..3`, 1.0 each, **nothing in 2026**.
  - Same employee, AL `SERVICE_YEAR`, `MONTHLY 12`, joined `2026-03-20`: first credit `2027-01-20` has key `M:2026-03-20:11` (month 11 of a running cycle) and credits `monthlyIncrement(12,11)`.
  - Joined `2027-10-20`, CL common date: credits `2027-10-20`, `11-20`, `12-20` keys `M:2027-10-20:1..3`; then `2028-01-20` key `M:2028-01-01:1`; a `LAPSE` `L:2027-10-20` of `-3.0` effective `2027-12-31` once `asOf 2028-01-01`.
  - `AFTER_FIRST_MONTH`, joined `2027-03-20`: no credit on `03-20`; first on `04-20` with `k=1`.
  - **Day 31 (Review Focus 1):** joined `2027-01-31`: credit dates `01-31`, `02-28`, `03-31`, `04-30`; planning twice, and planning after the first two are in `ledger`, yields the same keys / no duplicates.
  - **Renewal (Review Focus 2):** two terms, both Contract; `RESTART` → no segment split, no lapse, keys unchanged.
  - **Category change, the spec example:** NATS (CL 6/yr) from `2027-03-01`, Permanent (CL 12/yr) from `2027-09-01`, common date, `RESTART`: old cycle closes `2027-08-31`; under `HR_DECIDES` → `awaiting` contains the CL cycle with the right remaining and no LAPSE / CARRY row; new credits start `2027-09-01` key `M:2027-09-01:1` at `monthlyIncrement(12,1)`; `LAPSE_ALL` → `LAPSE` row; `CARRY_ALL` → `C:out` / `C:in` rows of equal and opposite days; with the new `maxBalance` 2 and 3.0 remaining → carries 2.0 and lapses 1.0 (Review Focus 5); a new category with no CL rule → carries all, uncapped.
  - `CONTINUE` → one segment, no awaiting, rate changes from `2027-09-01` only.
  - `YEARLY 7` (CNFL) joined mid-year → full 7.0 on the first part-year cycle start; `ON_COMPLETION` with `minServiceMonths 12` credits on the first anniversary only.
  - Gates: `PER_OCCASION` → skipped `NOT_A_CREDIT_MODE`; `excludesEsi` with `isEsi` → skipped `ESI_EXCLUDED` and the returned object contains no `isEsi` field; female-only type with gender `MALE` → `GENDER`; doctors-only → `DOCTORS_ONLY`; cap 24 with balance 23.5 → credit 0.5 with note `capped at 24`.
  - **Bounds (Review Focus 4):** `asOf` before joining → empty; `endedOn 2027-05-10` → no credit after it; `asOf` in 2026 → empty; a category with no rules → every type skipped `CATEGORY_NOT_ALLOWED`, no throw; negative ADJUSTMENT rows in the ledger never produce a LAPSE.
- [ ] **Step 2: Implement** `accrual.js` to the signatures and rules above.

---

### Task 4: Repositories

**Files:**
- Create: `src/features/leave-balance/repositories/leaveLedgerRepository.js`, `leaveCreditRepository.js`
- Test: `src/features/leave-balance/integration/leave-ledger-repository.test.js`

**Interfaces — Produces** (every function takes `conn = db` last, SQL only, no rules):
```js
// leaveLedgerRepository
export async function insertEntry(entry, conn): Promise<number>        // plain INSERT; a duplicate key throws ER_DUP_ENTRY
export async function insertEntryIgnoreDuplicate(entry, conn): Promise<boolean>   // INSERT IGNORE; true when a row was written
export async function listForEmployment(employmentId, { leaveTypeId = null, limit = 200, offset = 0 }, conn): Promise<Row[]>   // newest first
export async function countForEmployment(employmentId, { leaveTypeId = null }, conn): Promise<number>
export async function sumsByType(employmentIds: number[], conn): Promise<Map<`${employmentId}:${leaveTypeId}`, tenths>>
export async function listAllForEmployment(employmentId, conn): Promise<Row[]>   // for planPosting; one employment only
// leaveCreditRepository
export async function lockEmployment(employmentId, conn): Promise<{ id, campus_id, person_id, started_on, ended_on } | null>   // SELECT ... FOR UPDATE
export async function listEmploymentsForRun(campusId, { scope, user, filters, limit }, conn): Promise<Array<{ employmentId, personId, empNo, fullName, organizationId, departmentId }>>   // scopeSql with { organization: "e.organization_id", department: "a.department_id" }; employments live on / after accrual start; ordered by employee_no; LIMIT
export async function listTerms(employmentId, conn): Promise<Array<{ startOn, categoryId }>>        // employees rows of the employment, ascending term_start
export async function loadRules(campusId, conn): Promise<{ rules: Map, leaveTypes: Map }>            // leave_entitlements + leave_types (incl. year_basis)
export async function getPersonFlags(personId, conn): Promise<{ gender, isEsi }>                     // person_profiles.gender, person_statutory.esi_status (server-side only)
export async function listCategoryChangeEmployments(campusId, { scope, user, limit }, conn): Promise<number[]>
```
Money / days: the `days` column is read as a decimal string; the repository converts to **integer tenths** (`Math.round(Number(s) * 10)`) and writes `(tenths / 10).toFixed(1)`.

- [ ] **Step 1: Write the integration test:** insert an entry and read it back in tenths; `insertEntryIgnoreDuplicate` twice → `true` then `false`; `sumsByType` sums credits and a negative adjustment across two employments; `listEmploymentsForRun` honours a department scope and excludes an employment that ended before the accrual start; `listTerms` returns terms ascending.
- [ ] **Step 2: Implement** both files (follow `leaveTypeRepository.js` style: explicit column lists, `conn.execute`, bounded `LIMIT`).

---

### Task 5: Leave credit policy service

**Files:**
- Create: `validations/leave-credit-policy-validation.js`, `services/leaveCreditPolicyService.js`, `actions/leave-credit-policy-actions.js`
- Test: `test/leave-credit-policy-validation.test.js`, `test/leave-credit-policy-service.test.js`

**Interfaces:**
- Consumes: `appSettingsRepository.getSetting/upsertSetting` (`src/features/auth/repositories/appSettingsRepository.js`), `requireScope`, `withTransaction`, `auditService`; `hrPolicyService.save` as the audit / campus-wide pattern (`eventType`/entity naming exactly as it does).
- Produces:
```js
export const leaveCreditPolicySchema // zod: accrualStartDate (valid ISO date, 2000-01-01..2100-12-31), commonYearEnd ("MM-DD" valid in a non-leap year), categoryChangeYear, categoryChangeBalance, firstCredit (enums from Task 2)
export const leaveCreditPolicyService = {
  async getPolicy(): Promise<Policy>                 // no actor; reads app_settings; a missing / invalid value falls back to POLICY_DEFAULTS
  async get(actor): Promise<Policy>                  // HR.POLICY.VIEW, campus-wide
  async save(actor, input): Promise<Policy>          // HR.POLICY.EDIT, campus-wide; one transaction; audit old/new values of the changed keys
}
```
- [ ] **Step 1: Write the tests:** schema rejects `"02-30"`, `"13-01"`, `"2027-02-30"`, an unknown enum; accepts `"02-28"`, `"12-31"`; `getPolicy` falls back to defaults on missing / garbage rows; `save` refuses a user without `HR.POLICY.EDIT` campus-wide (`FORBIDDEN`), writes only changed keys, and records one audit row naming the changed keys and old/new values.
- [ ] **Step 2: Implement** validation, service, and a Server Action `saveLeaveCreditPolicyAction` following the `hr-policy-actions.js` shape.

---

### Task 6: Ledger service (reads, opening, adjust, carry-forward, awaiting)

**Files:**
- Create: `services/leaveLedgerService.js`, `validations/leave-ledger-validation.js`, `actions/leave-ledger-actions.js`
- Test: `test/leave-ledger-service.test.js`, `integration/leave-ledger-service.test.js`

**Interfaces:**
- Consumes: Tasks 2-5. Authorization: `HR.LEAVE.VIEW` via `requireScope` + `scopeAllows`/`scopeSql` for reads; `HR.LEAVE.ADJUST` **campus-wide only** for writes.
- Produces:
```js
export const leaveLedgerService = {
  async listBalances(actor, { page, pageSize, organizationId, departmentId, categoryId, search }): Promise<{ items: Array<{ employmentId, empNo, fullName, balances: Array<{ leaveTypeId, code, balance /*decimal string*/ }> }>, total, page, pageSize }>   // pageSize clamped 1..100
  async getEmployee(actor, employmentId): Promise<{ header, allowed: Array<{ leaveTypeId, code, name, creditMode, daysPerYear, credited, used, balance }>, ledger: { items, total } }>  // `used` = 0 until requests exist; an own record (actor.personId === person) is allowed without HR.LEAVE.VIEW
  async openingBalance(actor, employmentId, { leaveTypeId, days, effectiveOn, note }): Promise<void>   // one OPENING per employment+type (credit_key "OPENING"), days > 0, note required
  async adjust(actor, employmentId, { leaveTypeId, days, effectiveOn, note }): Promise<void>          // signed, non-zero, note required
  async listAwaiting(actor, { page, pageSize }): Promise<{ items: Array<{ employmentId, empNo, fullName, leaveTypeId, code, cycleStart, cycleEnd, remaining }>, total }>   // derived with planPosting().awaiting over listCategoryChangeEmployments; bounded 500 employments
  async carryForward(actor, employmentId, { leaveTypeId, cycleStart, days, note }): Promise<void>      // days <= remaining; writes the C:out / C:in pair for `days` (cut to the new category's max_balance headroom like CARRY_ALL) and lapses the rest of that cycle (L:<cycleStart>) in the same transaction; refused when that cycle is not awaiting
  async lapseAwaiting(actor, employmentId, { leaveTypeId, cycleStart, note }): Promise<void>          // writes L:<cycleStart>
}
```
Each write: `withTransaction` → `lockEmployment` → re-derive state under the lock → rows via `insertEntry` → one `auditService.record` (`LEAVE_BALANCE_ADJUSTED`, `LEAVE_CARRIED_FORWARD`, `LEAVE_LAPSED`; ids, days, type — no ESI, no note text beyond "note present"). OPENING/ADJUSTMENT `cycle_start` = `cycleOn(max(effectiveOn, accrualStartDate))` start for that type's basis. Emp No only in every returned shape.

- [ ] **Step 1: Write the unit tests:** a user holding `HR.LEAVE.ADJUST` only department-scoped is refused (`FORBIDDEN`); `adjust` without a note → validation error; a second `openingBalance` for the same employment+type → refused with a clear message; `getEmployee` for the actor's own `personId` works without any `HR.LEAVE.*` right and for another person without `VIEW` → `FORBIDDEN`; returned objects have no `emp_id` and no ESI field.
- [ ] **Step 2: Write the integration test:** concurrent `carryForward` twice for the same cycle → second refused, ledger has one `C:out` / `C:in` pair; carry above the new category's headroom is capped and the rest lapses; a negative adjustment leaves no lapse; balance after = sum of rows.
- [ ] **Step 3: Implement** the service, validation (zod: `days` tenths-precision decimal, `|days| <= 999.9`, note 3..200 chars) and thin Server Actions (`runAction` pattern as the other features).

---

### Task 7: Credit service (preview / post)

**Files:**
- Create: `services/leaveCreditService.js`, `validations/leave-credit-validation.js`, `actions/leave-credit-actions.js`
- Test: `test/leave-credit-service.test.js`, `integration/leave-credit-service.test.js`

**Interfaces:**
- Consumes: Tasks 2-6; `HR.LEAVE.PROCESS` with `requireScope` + `listEmploymentsForRun` (scope in SQL).
- Produces:
```js
const RUN_LIMIT = 500;   // employments per run (rule 16); more than that -> validation error "Narrow the scope"
export const leaveCreditService = {
  async preview(actor, { organizationId, departmentId, employmentCategoryId, employmentId, asOf }): Promise<{ asOf, employees: Array<{ employmentId, empNo, fullName, rows: Array<{ leaveTypeId, code, days, entryKind, effectiveOn }>, skipped: Array<{ code, reason }> }>, totals: { employees, rows, days } }>
  async post(actor, sameInput): Promise<{ employees: number, rows: number, alreadyCredited: number, failed: Array<{ empNo, message }> }>
}
```
`asOf` defaults to today (Asia/Kolkata), must be `<= today`, else validation error. `preview` calls `planPosting` per employment without writing. `post`: for each employment, **one `withTransaction`**: `lockEmployment` → `listAllForEmployment` → `planPosting` (fresh, under the lock) → `insertEntryIgnoreDuplicate` per planned entry → one audit row `LEAVE_CREDITS_POSTED` (counts and days only, entity = the employment) → a failure of one employment is collected in `failed` and the run continues. Posting never writes an `ESI_EXCLUDED` / `GENDER` skip as a row. `getPersonFlags` is called inside this service only.

- [ ] **Step 1: Write the unit tests** (mock repositories): a user without `HR.LEAVE.PROCESS` → `FORBIDDEN`; future `asOf` → validation error; more than 500 employments → "Narrow the scope"; `preview` writes nothing (no `insertEntry*` call); the result contains no ESI field.
- [ ] **Step 2: Write the integration test (Review Focus 3, 4):** `post` twice → second returns `rows: 0`; two concurrent `post` calls → total ledger rows equal one run's rows, neither throws; `asOf` before the accrual start → `rows: 0`; an employment that ended mid-year is credited only up to `ended_on`; a category-change employee under `HR_DECIDES` gets no LAPSE / CARRY rows and appears in `listAwaiting`; audit rows exist and hold no days of another employee.
- [ ] **Step 3: Implement** the service, schema and Server Actions (`previewLeaveCreditsAction`, `postLeaveCreditsAction`).

---

### Task 8: Year basis on the leave type

**Files:**
- Modify: `src/features/leave-type/repositories/leaveTypeRepository.js` (`COLUMNS`, `insertRow`, `updateRow`), `services/leaveTypeService.js` (create / update audit field lists), `validations/*` (add `yearBasis: z.enum(["COMMON_DATE","SERVICE_YEAR"])`, default `COMMON_DATE`), `components/leave-type-form.jsx`, `components/leave-type-info-dialog.jsx`
- Test: extend `test/leave-type-validation.test.js`, `test/leave-type-form.test.jsx`, `integration/leave-type-repository.test.js`

**Interfaces:** the leave-type row and form value gain `year_basis` / `yearBasis`.

- [ ] **Step 1: Write the tests:** validation accepts both values and defaults to `COMMON_DATE`; the form renders a "Year basis" radio group with the two choices, each showing its plain-English explanation and example from the spec (S1 text, verbatim), and submits the chosen value; the repository round-trips `year_basis`; the audit row of an update names `yearBasis` when it changed.
- [ ] **Step 2: Implement.** The explanation text lives in one constant (`leave-balance-constants.js` or a leave-type constants file) so the policy page (Task 9) and this form share it.

---

### Task 9: Leave credit policy page (LC1b)

**Files:**
- Create: `src/features/leave-balance/pages/leave-credit-policy-page.js`, `components/leave-credit-policy-form.jsx`, `constants/policy-choices.js`, route `src/app/(portal)/(settings)/settings/hrm/leave-policy/page.js`
- Modify: `src/constants/nav.js` (Settings -> HRM: `{title: "Leave credit policy", url: "/settings/hrm/leave-policy", icon: ..., access: "HR.POLICY.ACCESS"}` after "Policy settings"; add `"/settings/hrm/leave-policy"` handling wherever settings sections are resolved if needed)
- Test: `test/leave-credit-policy-form.test.jsx`

**Interfaces:** `policy-choices.js` exports, for each of S1a, S2, S3, S4, a list of `{ value, label, description, example }` using the **exact wording** of the spec section "Leave credit policy settings" (plain English, example in italics there; render the example as a separate line). The form is React Hook Form + zod resolver on `leaveCreditPolicySchema`, shadcn `RadioGroup` per setting with the description + example under each choice, a day/month picker for S1a, a date field for the accrual start, saved through `saveLeaveCreditPolicyAction`.

- [ ] **Step 1: Write the component test:** every choice of S2, S3, S4 renders its label, description and example text; changing S3 to `CARRY_ALL` and saving calls the action with `categoryChangeBalance: "CARRY_ALL"`; an invalid common year end shows the `FieldError`; a user without `HR.POLICY.EDIT` sees it read-only.
- [ ] **Step 2: Implement** page, form, choices, route, nav entry; follow `hr-policy-page.js` for the permission checks.

---

### Task 10: Leave by category screen (LC2)

**Files:**
- Create: `src/features/leave-balance/pages/leave-by-category-page.js`, `components/leave-by-category-table.jsx`, route `src/app/(portal)/(settings)/settings/hrm/leave-by-category/page.js`
- Modify: `src/constants/nav.js` (Settings -> HRM: `"Leave by category"`, access `HR.LEAVETYPE.ACCESS`), `src/features/leave-type/services/leaveTypeService.js` (add the read below), `repositories/leaveTypeRepository.js`
- Test: `test/leave-by-category-table.test.jsx`, `src/features/leave-type/test/leave-type-service.test.js` (extend)

**Interfaces:**
- Produces: `leaveTypeService.getCategoryMatrix(actor, employmentCategoryId): Promise<{ category: { id, name }, rows: Array<{ leaveTypeId, code, name, isActive, entitlement: EntitlementShape | null }> }>` (`HR.LEAVETYPE.VIEW`, campus-wide; entitlement shape = the existing `entitlementShape`).
- **Writes reuse `leaveTypeService.saveEntitlements(actor, leaveTypeId, input)`** unchanged (one call per changed leave type, each with that type's `expectedUpdatedAt` token from `getEntitlements`) — no second writer.

- [ ] **Step 1: Write the tests:** the service returns one row per active leave type with `entitlement: null` for a type the category lacks; the table shows an "Allowed" switch per type, the rule fields (days per year, credit mode, min service, max balance, lapses, excludes ESI, note) enabled only when allowed, "Allowed" off + saved removes the rule (existing "empty row = removed" behaviour), a stale token shows the existing stale message; rows with `NONE` / `PER_OCCASION` show helper text "Allowed, no monthly credit".
- [ ] **Step 2: Implement** `getCategoryMatrix`, the page (category `Select` as a query param), the table (shadcn, master-crud pattern), route and nav.

---

### Task 11: Process credits screen (LC3)

**Files:**
- Create: `pages/process-credits-page.js`, `components/process-credits-panel.jsx`, route `src/app/(portal)/(hr)/hr/leave/process/page.js`
- Modify: `src/constants/nav.js` (HRM module: new group `{label: "Leave", icon: CalendarDays, items: [Balances, Process credits, Awaiting HR]}`; "Attendance & Leave" stays under `soon`)
- Test: `test/process-credits-panel.test.jsx`

**Interfaces:** Consumes `previewLeaveCreditsAction` / `postLeaveCreditsAction` (Task 7). UI: scope filters (organization, department, category, one employee by Emp No), as-of date (default today, max today), "Preview" button, result table (Emp No, name, leave type, days or the plain-English reason — a map from each `SKIP_REASONS` code to a sentence, e.g. `BEFORE_ACCRUAL_START` → "Crediting starts on {date}"), a summary line, "Post credits" enabled only after a preview of the same inputs, then the post summary (employees, rows, already credited, failed list).

- [ ] **Step 1: Write the component test:** Post is disabled before a preview and after changing a filter; each skip reason renders its sentence; a `failed` entry is listed with its Emp No; no ESI wording anywhere (`ESI_EXCLUDED` renders as "Not eligible for this leave type").
- [ ] **Step 2: Implement** page, panel, route, nav group (rights: `HR.LEAVE.PROCESS` for the item, the Leave group visible with any `HR.LEAVE.*` access).

---

### Task 12: Balances, employee page, Awaiting HR (LC4)

**Files:**
- Create: `pages/leave-balances-page.js`, `pages/leave-employee-page.js`, `pages/awaiting-hr-page.js`, `components/leave-balances-table.jsx`, `components/leave-employee-view.jsx`, `components/opening-adjust-dialog.jsx`, `components/awaiting-hr-table.jsx`, `components/carry-forward-dialog.jsx`, routes `hr/leave/balances/page.js`, `hr/leave/balances/[employmentId]/page.js`, `hr/leave/awaiting/page.js`
- Test: `test/leave-balances-table.test.jsx`, `test/opening-adjust-dialog.test.jsx`, `test/carry-forward-dialog.test.jsx`, `test/awaiting-hr-table.test.jsx`

**Interfaces:** Consumes `leaveLedgerService` (Task 6) and its actions. Balances list: filters + paginated table (Emp No, name, one column per leave type that appears, page size 25). Employee view: "Allowed leaves" table (type, how credited in words, credited, used, balance), ledger table (paginated, 50), Opening and Adjust dialogs (days, date, required reason) shown only with `HR.LEAVE.ADJUST`. Awaiting HR: table with Carry forward (days input, max = remaining, reason) and Lapse (reason) per row.

- [ ] **Step 1: Write the component tests:** list shows Emp No and never an Emp ID column; dialogs block submit without a reason; Carry forward cannot exceed remaining; the Adjust / Opening buttons are absent without `HR.LEAVE.ADJUST`; an empty awaiting list shows "Nothing waiting for HR".
- [ ] **Step 2: Implement** pages, components, routes (page-level `requirePagePermission(actor, "HR.LEAVE.ACCESS")` + service scope checks).

---

### Task 13: Dashboard card and profile section (LC5)

**Files:**
- Create: `services/leaveBalanceReadService.js`, `components/my-leave-balance-card.jsx`, `components/section-leave.jsx` (the profile section lives with the profile feature's sections: place at `src/features/profile/components/section-leave.jsx` importing the leave-balance read service)
- Modify: `src/features/dashboard/pages/dashboard-page.js` (render the card above the preview banner for a user with `actor.personId`), `src/features/profile/components/profile-nav.jsx` (`{ id: "leave", label: "Leave" }` after `documents`), `src/features/profile/pages/profile-page.js` (add `SectionLeave`)
- Test: `test/leave-balance-read-service.test.js`, `test/my-leave-balance-card.test.jsx`, `src/features/profile/test/section-leave.test.jsx`

**Interfaces:**
```js
export const leaveBalanceReadService = {
  async getMyBalances(actor): Promise<null | { employmentId, empNo, cards: Array<{ leaveTypeId, code, name, balance, credited, used, note|null }> }>   // null when actor.personId is null or no live employment; no right needed
  async getForEmployee(actor, employmentId): Promise<same | null>   // own person, or HR.LEAVE.VIEW in scope; otherwise FORBIDDEN
}
```
Cards show allowed types with a balance; types with no quota (`NONE` / `PER_OCCASION`) show "Allowed" and no number; a category with no rules shows "No leave is set up for your category". The dashboard card sits above the existing static preview, which stays unchanged.

- [ ] **Step 1: Write the tests:** a user with `personId: null` gets `null` and the card renders nothing; own balance needs no `HR.LEAVE.*`; another person's needs `HR.LEAVE.VIEW` in scope; cards for CL balance `3.5`, ML "Allowed", empty category message; the profile section renders the same cards and the "Leave" nav anchor exists.
- [ ] **Step 2: Implement** service, card, section, and the three edits.

---

### Task 14: End-to-end spec, docs and gates

**Files:**
- Create: `e2e/leave-credits.spec.js` (written, **not run**)
- Modify: `Version.MD`, `doc/plan/phase-1-platform-foundation.md` (checklist), `doc/plan/open-questions.md` (assumptions L-A1..L-A9 plus: opening rows' cycle rule, carry into a type the new category lacks is uncapped, the 500-employment run cap, awaiting-list derivation)

- [ ] **Step 1: Write the e2e spec** following `e2e/` conventions: admin sets Permanent rule CL monthly 12 on the Leave by category screen -> opens Process credits with an as-of date -> previews a row -> posts -> opens the employee's balance and sees the days; a linked employee signs in and sees the card on the dashboard.
- [ ] **Step 2: Docs:** `Version.MD` entry (Keep a Changelog, new heading in the existing `## [x.y.z] ... (build N)` format, next patch/minor per the file's convention), tick the plan checklist, add the open-questions entries.
- [ ] **Step 3: Gates:** run `npm run lint` and `npm run build`; both must finish without errors. Report to the user the migration awaiting approval and the commands to run the tests (`npm test`, `npm run test:integration`, `npm run test:e2e`) — do not run them.

---

## Self-review notes

- **Spec coverage:** C1-C8 and goals 1-7 map to Tasks 9, 10, 3-7, 12, 13, 8, 12; settings S1-S4 -> Tasks 1, 5, 8, 9; rights -> Task 1; slices LC1 -> 1-8, LC1b -> 9, LC2 -> 10, LC3 -> 11, LC4 -> 12, LC5 -> 13.
- **Deviation from the spec text, for the user to confirm:** the spec said S2-S4 are read through `hrPolicyService`; the plan uses a separate `leaveCreditPolicyService` because `hrPolicyService` is numeric / switch-only and its single form validates every key at once. Same table, same rights, same audit pattern.
- **Decisions made in this plan (not in the spec):** `AFTER_FIRST_MONTH` skips the `j = 0` credit date, so a first service year has 11 credits; credit dates are anchored at the segment start (so a category change with `RESTART` credits on the new term's day-of-month); one `OPENING` per employment and type; OPENING / ADJUSTMENT rows belong to the cycle containing `max(effectiveOn, accrual start)`; carry-forward into a type the new category lacks is uncapped; at most 500 employments per processing run; the awaiting-HR list is derived (no extra table).
