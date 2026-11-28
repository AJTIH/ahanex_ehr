# Design — Leave credits and balances (category-wise setting, credit processing, employee balances)

Status: **design, owner choices of 2026-11-25 folded in; awaiting approval.** Nothing is migrated, built or committed until it is approved.
Builds on: leave and attendance masters (`design-hrm-leave-attendance-masters.md`, migrations `0052`/`0053`: `leave_types`, `leave_entitlements`),
employments and terms (`0044`), the user <-> person link (`0059`, `users.person_id`), person sensitive data (`0050`, `esi_status`),
HR policy settings (`hrPolicyService`), the HR worker (`worker/hr-worker.js`, `doc/plan/runbook-hr-worker.md`).
It takes the **ledger, accrual and start-date parts** of `design-hrm-leave-applications.md` (2026-11-22, owner decisions D12-D14) and builds them
**without** applications and approval — leave requests are the next stage and get their own design on top of this ledger.

## Owner choices (2026-11-25)

| # | Choice |
| --- | --- |
| C1 | Scope now = **credits and balances**. Leave requests / approval are the next stage, not in this one. |
| C2 | An employee gets leave **only through credit** by the rules of their **employment category** (Permanent, Contract, NATS, Trainee, ...). The employee is already mapped to a category; no new mapping. |
| C3 | Monthly credit lands on the employee's **service month from the joining date**, not on the calendar month. |
| C4 | Credit is **run by HR from a screen** (preview, then post), idempotent. Automatic running by the worker is a later switch, not built now (approach A). |
| C5 | **Crediting starts 2027-01-01.** Nothing is credited for a date before it; HR may enter opening balances before that. |
| C6 | **Category change:** the employee's leave year **restarts** on the day the new term starts, and **HR may carry forward** the old leave into the new year. |
| C7 | **Lapse date:** one **common date for everyone** (default 31 December); **exception: Earned / Annual leave, which follows each person's own service year**. |
| C8 | All of the above are **choices on a master settings page**, so the admin can set the hospital's policy; every choice shows a plain-English explanation with an example. |

## Intent and why

HR sets, per category, which leave types are allowed and how each is credited. Today that data exists (`leave_entitlements`) but is only
reachable one leave type at a time, and nothing ever credits it: no employee has a balance. This slice makes leave **exist for the employee**:
the category rules are turned into dated credits in a ledger, HR can see and correct every employee's balance, and each employee sees their own
allowed leaves, credited, used and balance on their dashboard and in their profile. Leave requests then only have to debit this ledger.

## Goals

1. **Category-wise leave setting screen** (Settings -> HRM): choose a category, see and edit every leave type it gets — allowed or not, days per
   year, credit mode, minimum service, maximum balance, lapse at year end, ESI exclusion, note. Same data and same rules as the Entitlements
   dialog on the leave type (one writer: the existing leave-type service); this is the category-centred view of it.
2. **Append-only ledger** `leave_balance_entries`: opening, credit, lapse, adjustment (and reversal / debit / carry-forward kinds reserved for
   the next stage). Balance = sum of rows. A correction is a new row; nothing is updated or deleted.
3. **Credit processing screen**: HR picks a scope (organization / department / category / one employee) and an "as of" date, sees a **preview** (who
   gets how many days of which type, and who gets nothing and why), then **posts**. Posting is idempotent (a second run posts nothing new) and
   audited.
4. **Employee-wise screen**: per employee — allowed leave types for their category, credited, used (zero until leave requests exist),
   balance, and the ledger rows; **HR can post an opening balance or an adjustment** (days +/-, reason required).
5. **Balance shown to the employee**: a real "My leave balance" card on the dashboard and a **Leave** section in the profile (own profile for the
   employee; HR sees it on an employee's profile in their scope).

6. **Leave credit policy settings page** (C8): the admin chooses how lapse dates, category changes, carry-forward and first credit work; every
   choice is explained in plain English with an example (see "Leave credit policy settings").
7. **Carry forward by HR** at a category change (C6): an "awaiting HR" list and a Carry forward / Lapse action per employee and type.

## Non-goals / anti-goals

- **Not in this slice:** applying for leave, approval, cancellation, debit rows from requests, day counting against holidays / rosters, the
  worker running the credits automatically, legacy balance import (own runbook, must load before 2027-01-01), one-hour permission, carry-forward
  after retirement, per-employee overrides of a category rule.
- **Anti-goals:** a balance column updated in place; a ledger row updated or deleted; a number from the policy written in code (rules are read from
  `leave_entitlements` and settings); a leave type matched by name or code in a rule; the ESI flag shown, logged or put in audit; an unbounded
  list; the Emp ID shown (Emp No only); a credit for a type the employee's category does not allow.

## Constraints

CLAUDE.md rules 1-17. Layering Server Action -> service -> repository; one `withTransaction()` per employee posting with `auditService.record()`
inside it; the ledger is append-only (rule 7); `DECIMAL(5,1)` days; dates `DATE`, timestamps UTC `DATETIME(3)`, campus day Asia/Kolkata; every
list paginated and bounded; shadcn `Field`/`FieldLabel`/`FieldError`, light/dark, mobile width; navigation only in `src/constants/nav.js`.
Rights `HR.LEAVE.*` with data scope; sensitive reads server-side only. **The migration (new table, new rights, one setting) is shown to the
owner before it is applied** (CLAUDE.md: schema change). No new npm package. Tests are written, **not run** until the owner approves.

## Approaches (chosen with the owner, 2026-11-25)

- **A (chosen): ledger + HR-run "Process credits" screen.** One posting function; the worker can call it later behind a switch.
- B: fully automatic worker, read-only screens. Rejected: the worker is not running today; HR cannot preview or re-run for one person; a wrong
  category mapping would credit wrongly before anyone saw it.
- C: a balance number on each employee updated in place. Rejected: breaks append-only history, no audit of how a balance arose, no clean correction.

## Design

### Which leaves an employee is allowed, and which are credited

- **Allowed** = the employee's category has a `leave_entitlements` row for an **active** leave type. The category is the one on the employee's
  **term active on the date** (`employees.employment_category_id`, `term_start`..`term_end`) — a term change mid-year changes the rule from that
  date (earlier design A3).
- **Credited** only when the row's `credit_mode` is `MONTHLY`, `ON_COMPLETION` or `YEARLY`. `PER_OCCASION` (maternity: a maximum per occasion) and
  `NONE` (LOP, ESI, compensatory off — allowed, no quota) are **shown as allowed with no balance**; they need no ledger rows until requests exist.
  For the categories that should show ESI / LOP / CO as allowed, HR adds a row with credit mode `NONE` on the new category screen — no schema
  change and no code exception (resolves earlier assumption A20). Gender and doctor restrictions on the leave type are respected for display
  and credit (female-only maternity; doctors-only conference — doctor switch is the open point `open-questions.md`, so a doctors-only type is
  shown but **not credited** until that is decided).
- **ESI exclusion:** a row with `excludes_esi = 1` credits nothing on a date when the person's `person_statutory.esi_status = 1`; read only
  inside the posting service, never returned, shown or audited.

### Credit rules (pure functions in `src/features/leave-balance/rules/accrual.js`)

- **Credit dates (C3):** monthly credits land on the employee's **service-month dates**: `started_on + 1 month`, `+ 2 months`, ... (the first one
  on the joining day or one month later, per setting S4). This does not depend on the lapse date.
- **The leave "cycle"** is the period a balance lives in, and it ends in a LAPSE (when the type lapses) or a carry-over. Its length depends on the
  type's **year basis** (setting S1):
  - **COMMON_DATE:** the cycle runs to the hospital's common year-end (S1a, default 31 December). A joiner's first cycle is the part-year.
  - **SERVICE_YEAR:** the cycle is the employee's own service year, `started_on + 12n months`.
  - **A category change restarts the cycle** (setting S2 = restart): the old cycle closes on the day before the new term starts and a new cycle
    opens on the term start, under the new category's rules. A common-date cycle then runs from the term start to the next common year-end.
- **MONTHLY:** the credit for the *k*-th credit date inside the current cycle = `round_to_half(days x k / 12) - round_to_half(days x (k-1) / 12)`,
  using the `days_per_year` of the category on that date. Counting *k* starts again at 1 in every new cycle (so a part-year cycle credits only
  the months actually in it, at the monthly rate).
- **ON_COMPLETION:** `days_per_year` at each completed service year (service anniversary) once `min_service_months` is met.
- **YEARLY:** `days_per_year` on the first day of each cycle, **in full, not prorated**, including a joiner's or converted employee's first
  part-year cycle (*builder call, L-A7*).
- **min_service_months:** no credit before that many completed months **since the employment's joining date** (a category change does not
  reset it).
- **max_balance:** a credit is cut to what fits under the cap; the row records the actual days and a note "capped at N".
- **lapses_at_year_end:** at the end of a cycle a LAPSE row removes that cycle's remaining positive balance. For a cycle that ends because the
  category changed, the setting S3 decides what happens to the old balance instead (below).
- **Category change, old balance (S3):** at the restart the old cycle's remaining balance of each type is handled by setting S3:
  `HR_DECIDES` (default) — it is held as "old balance — awaiting HR", and HR **carries it forward** (a CARRY_FORWARD row into the new cycle, days
  chosen by HR up to the balance, reason required, still capped by `max_balance`) or **lapses** it (a LAPSE row); `CARRY_ALL` — carried forward
  automatically (subject to the cap); `LAPSE_ALL` — lapsed automatically. A type the new category does not allow is handled the same way (the
  new category simply credits nothing of it). A type that never lapses (`lapses_at_year_end = 0`) keeps its balance and needs no decision.
- **Start date:** nothing is posted for a credit date before `hr.leave_accrual_start_date` (new setting, **2027-01-01**). A cycle already running
  on that date continues from its position (a person in month 7 of their cycle gets month 7's credit on its date); their balance **as of
  2026-12-31** is HR's OPENING row (manual now, legacy import later).
- **Monthly posting is an increment, not a ledger difference** *(builder call)*: the credit for month *k* = `round_to_half(days x k / 12) - round_to_half(days x (k-1) / 12)`.
  Months before the start date are never posted, so (for a service-year type) a person in month 7 of their cycle on 2027-01-01 gets month 7's
  increment on its date (for a common-date type the cycle simply begins on 1 January 2027, so counting starts at 1); their opening row
  is the **balance** as of 2026-12-31 (what they have left, after use). OPENING and ADJUSTMENT rows count toward the balance and the
  `max_balance` cap, never toward "credited in the cycle".
- **Who is credited** *(builder call)*: employments live on the date (`started_on <= date`, `ended_on` null or after the date), with a term active
  on that date; credits stop at `ended_on` (no lapse, encashment or carry-forward in this slice). Probation, notice period and rehire follow
  the existing data: a rehire is a new employment with a new ledger and clock; probation is covered by `min_service_months` only.
- **"As of" and catch-up** *(builder call)*: as-of is today or earlier, never in the future. Post credits **every** due month up to as-of that is
  not yet in the ledger (HR running late in March still gets February), but nothing before the accrual start date.
- **Scope** *(builder call)*: `HR.LEAVE.VIEW` and `HR.LEAVE.PROCESS` use the normal data scope (`scopeSql`) — a department-scoped HR user sees and
  processes only their department; `HR.LEAVE.ADJUST` is campus-wide only.
- **Doctors-only types** *(builder call)*: no doctor flag exists yet (`employments.is_doctor` is only in the earlier design), so a doctors-only type
  is shown as allowed and is not credited until that flag is built; no name or code matching.
- **Idempotency:** each credit row has `credit_key` (`M:<cycle_start>:<k>`, `Y:<cycle_start>`, `L:<cycle_start>`, `O:<note id>`); unique with
  employment, type and kind, so re-running posts nothing new even under concurrent clicks.
- **Serialization:** posting locks the employment row (`SELECT ... FOR UPDATE`), then reads the ledger and writes the due rows.

### Leave credit policy settings (the master settings page, C8)

One page, **Settings -> HRM -> Leave credit policy** (right `HR.POLICY.*`, audited as the other policy settings). Each setting is a set of
choices; **under every choice the page shows what it means and an example in plain English** (the wording below is the text the page shows).
Stored in `app_settings` (`hr.leave_*` keys) except S1, which is a field per leave type.

**S1 — When does unused leave lapse? (set per leave type: "Year basis")**
- **Common date for everyone** *(default; every leave type except Earned/Annual)* — "Everyone's unused leave of this type lapses on the same
  date each year. *Example: with the common date 31 December, Ravi (joined in March) and Meena (joined in October) both lose their unused
  casual leave on 31 December and start the new year fresh on 1 January.*"
  - **S1a — the common date** (day and month; default 31 December): "The date on which leave of the 'common date' types lapses. *Example: set
    31 March if the hospital runs its leave year April to March.*"
- **Each person's own service year** *(seeded for Earned / Annual leave)* — "The year runs from the employee's joining date, so each person's
  unused leave lapses on a different date. *Example: Ravi joined on 1 March, so his year runs 1 March to 28 February; Meena joined on 1 October,
  so hers runs 1 October to 30 September. Each gets a full 12 months to use each year's leave.*"

**S2 — When an employee's category changes, what happens to the leave year?**
- **Start a new leave year from the new term** *(default, C6)* — "The old year closes the day before the new term starts and a new one begins on
  the new term's first day, under the new category's rules. *Example: Anu is a NATS trainee with 3 days of casual leave. On 1 September she
  becomes Permanent. Her trainee year closes on 31 August; from 1 September she is credited at the Permanent rate, starting from month 1.*"
- **Keep the same leave year running** — "The year and the month count carry on; only the rate changes from the new term's first day. *Example:
  Anu keeps her month count from March; from 1 September she is simply credited at the Permanent rate.*"

**S3 — At that change, what happens to the old leave balance?** (only for types that lapse)
- **HR decides case by case** *(default, C6)* — "The old balance is held on the employee's record as 'awaiting HR'. HR carries forward as many
  days as they choose (with a reason) or lets the rest lapse. *Example: Anu has 3 casual leave days left. HR carries 2 forward into her new
  year and lapses 1.*"
- **Carry forward everything automatically** — "All old balance moves into the new year, up to the maximum balance of the new category. *Example:
  Anu's 3 days move over by themselves.*"
- **Lapse everything automatically** — "The old balance is cleared when the category changes. *Example: Anu starts her Permanent year with 0 days
  carried over.*"
- Types that never lapse (for example Annual leave) simply keep their balance; no decision is needed.

**S4 — When is the first monthly credit given to a new joiner?**
- **On the joining day** *(default)* — "*Example: Ravi joins on 20 March and receives his first month's credit on 20 March; the next on 20 April.*"
- **After the first full month** — "*Example: Ravi joins on 20 March; his first credit arrives on 20 April.*"

### Data (one migration, shown to the owner before applying)

- **`leave_types.year_basis`** `ENUM('COMMON_DATE','SERVICE_YEAR') NOT NULL DEFAULT 'COMMON_DATE'`; seeded `SERVICE_YEAR` for the campus's
  Annual leave type (code `AL`; if HR also keeps a separate "Earned leave" type, HR switches it on the leave-type form — no code names a
  type). Shown on the Leave type form (`HR.LEAVETYPE.EDIT`), audited.
- **Settings** (`app_settings`, `INSERT IGNORE`): `hr.leave_common_year_end` `12-31` (S1a), `hr.leave_category_change_year` `RESTART` | `CONTINUE`
  (S2, default `RESTART`), `hr.leave_category_change_balance` `HR_DECIDES` | `CARRY_ALL` | `LAPSE_ALL` (S3, default `HR_DECIDES`),
  `hr.leave_first_credit` `JOINING_DAY` | `AFTER_FIRST_MONTH` (S4, default `JOINING_DAY`). Read and validated through `hrPolicyService`
  (new keys, schema, form), as the other `hr.*` settings.

- **`leave_balance_entries`** (append-only): `id, campus_id, employment_id FK, leave_type_id FK, cycle_start DATE NULL, entry_kind ENUM('OPENING',
  'CREDIT','DEBIT','REVERSAL','LAPSE','CARRY_FORWARD','ADJUSTMENT'), days DECIMAL(5,1)` signed, `effective_on DATE, credit_key VARCHAR(40) NULL,
  reverses_entry_id NULL, leave_application_id NULL` (reserved, no FK until applications exist), `note VARCHAR(200) NULL` (required for
  OPENING and ADJUSTMENT), `created_at, created_by`. UNIQUE (`employment_id, leave_type_id, entry_kind, credit_key`); INDEX
  (`employment_id, leave_type_id, effective_on`).
- **Setting** `hr.leave_accrual_start_date` = `2027-01-01` in `app_settings` (`INSERT IGNORE`), editable on the HR policy page, audited as today.
- **Rights** (given to SUPER_ADMIN and ADMIN): `HR.LEAVE.ACCESS`, `HR.LEAVE.VIEW` (balances and ledger in scope), `HR.LEAVE.PROCESS` (run credits),
  `HR.LEAVE.ADJUST` (opening / adjustment rows; campus-wide only). The category screen uses the existing `HR.LEAVETYPE.*`. An employee sees their
  **own** balance (card and profile section) through the user <-> person link with no right needed beyond being signed in as that person.

### Services (one owner each, feature folder `src/features/leave-balance/`)

`leaveLedgerService` (reads, opening / adjust; sole writer of the ledger) · `leaveCreditService` (`preview(actor, scope, asOf)`, `post(actor, scope,
asOf)`, built on the pure rules; one transaction and one audit row per employee, counts only) · read methods for the balance card and profile
section (SELF through `users.person_id`, others through `scopeSql`). The category screen calls the existing leave-type service for writes.

### Screens (HRM module and Settings; `src/constants/nav.js`)

- **Settings -> HRM -> Leave by category** (`HR.LEAVETYPE.*`): category selector; table of leave types with Allowed switch and the rule fields;
  save through the existing entitlements save (stale-save token as today).
- **HRM -> Leave -> Process credits** (`HR.LEAVE.PROCESS`): scope filters + as-of date -> Preview table (employee Emp No and name, type, days to
  credit, or the reason none — "category does not allow", "before accrual start", "below minimum service", "at maximum balance", "ESI", "already
  credited") -> Post. Result summary: employees processed, rows posted, skipped.
- **Settings -> HRM -> Leave credit policy** (`HR.POLICY.*`): the four settings above as radio groups, each choice with its explanation and
  example; plus the "Year basis" field on the Leave type form.
- **HRM -> Leave -> Awaiting HR** (`HR.LEAVE.ADJUST`, campus-wide): old balances held after a category change; Carry forward (days, reason) or
  Lapse per employee and type.
- **HRM -> Leave -> Balances** (`HR.LEAVE.VIEW`): paginated employee list with balances; employee page with allowed leaves, credited, used, balance,
  ledger, and Opening / Adjust dialogs (`HR.LEAVE.ADJUST`).
- **Dashboard:** a real **My leave balance** card per leave type for any signed-in user linked to a person (above the existing design preview,
  which stays as it is). **Profile:** a **Leave** section (added to `PROFILE_SECTIONS_NAV`) with the same balances.

## What is left to the builder

Column widths, dialog and card layout, exact messages, info-dialog wording, fixtures, folder file names, how the scope picker is composed from
existing pickers, paging of the preview, the dashboard card styling.

## Slicing (one plan each, in order)

1. **LC1 — Migration, rules and services:** table, settings (incl. S1-S4 and `year_basis`), rights, accrual and cycle functions, category-change
   handling, ledger / credit services, audit. *Exit: unit tests for the rules; a posting run twice posts once.*
1b. **LC1b — Leave credit policy page** (S1-S4 with explanations and examples, Year basis on the leave type form) — before LC3.
2. **LC2 — Leave by category screen.**
3. **LC3 — Process credits screen.**
4. **LC4 — Balances screens and opening / adjustment dialogs.**
5. **LC5 — Dashboard card and profile section.**

## Tests and gates

Written with each plan, **run only when the owner approves**. Unit: monthly rounding table (12 / yr, 18 / yr, mid-cycle start on 2027-01-01),
yearly / on-completion / min service / cap / lapse, category change mid-cycle, ESI exclusion, PER_OCCASION and NONE not credited, doctors-only
not credited. Integration (`chams_test`): `post` twice = same rows; concurrent posts; unique key; scope SQL; append-only (no update / delete path);
audit row holds no ESI value. Component: category screen, preview table, balance card, profile section. E2e: HR sets a category rule -> previews ->
posts -> employee sees the balance. Before finishing: migration shown, `npm run lint`, `npm run build`, phase checklist, `Version.MD`.

## Assumptions (to confirm or correct)

- **L-A1** Month 1 is credited on the joining day (see Credit rules); the cumulative rounding is to half days.
- **L-A2** "Used" is zero until leave requests exist; the column is shown so the screens do not change later.
- **L-A3** No per-employee override of a category rule: an individual difference is an opening / adjustment row with a reason.
- **L-A4** The dashboard card is real; the rest of the dashboard stays the static design preview.
- **L-A5** Employees without a linked login see nothing on the dashboard; their balance is still visible to HR and on their profile.
- **L-A7** YEARLY leave (e.g. conference leave) is credited in full, not prorated, at the start of each cycle, including a part-year first cycle.
  ON_COMPLETION leave follows service anniversaries whatever the year basis.
- **L-A8** "EL" is the leave type the masters call **Annual leave (AL)**; if a separate Earned leave type exists, HR sets its Year basis on the form.
- **L-A9** The category-change rules use the **term start date** as the change date; the cycle restarts for every leave type of the employee, not
  only the ones whose rule changed.
- **L-A6** A person on a term of a category with no entitlement rows is simply shown "no leave allowed for this category".
