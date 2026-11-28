# Design — Earn types, pay heads and employee wages (HRM)

Status: **approved by the owner 2026-11-24; plan written and built the same day** (migration `0072` unapplied, tests written not run). Brainstormed with the owner on 2026-11-24. Sources read: HR Policy - TMC Draft 2
(pp. 40-46, payroll and related benefits), the InteliQo API (`EarnType`, `earnings`, `employeEarnDeduction`) and a read-only look at the
`medi_hrm` copy (SELECT / SHOW only). The Indian-standard points come from a web search of mostly secondary sources and are **not confirmed**:
the Gazette and Finance are the authority.

## 1. Intent and why

HR needs to record what each employee is paid in a form that follows the Indian labour standard, not only InteliQo's four Yes/No flags.
Three screens:

1. **Earn types** — a short master; each earn type is an *Earning* or a *Deduction*.
2. **Pay heads** — the individual earnings and deductions (Basic + DA, HRA, Hostel fee, ...). Each head belongs to one earn type and carries its
   **statutory treatment** (see 3.2). This is the "classified heads" approach the owner chose (approach B of three).
3. **Employee wages** — the pay lines of one Emp No: a head, an amount and the day it starts, with the whole history kept.

Why now: the monthly salary run is done outside the system today (HR Policy p. 40: Google Sheets). The heads and the lines are the base a later
payroll slice will read; classifying the heads now means that slice does not have to re-classify them.

## 2. Goals, non-goals, anti-goals

Goals
- Two ordinary master screens under Settings -> HRM settings, built exactly like the other masters (`master-crud-pattern`).
- A wages screen under HRM -> Employee record where HR sees and changes one employee's pay lines, with effective dates and history.
- Wage amounts are **sensitive data**: two keys, audited reads, no amounts in audit rows.
- Money is `DECIMAL`. No float anywhere (InteliQo stored `float`).

Non-goals (each is a later, separate decision)
- **No payroll run**, no payslip, no attendance link, no overtime, no loan or advance handling.
- **No statutory rates, ceilings or slabs are stored or calculated** (PF / ESI ceilings, PT slabs, LWF amounts, TDS). They change often — the PF
  ceiling moved on 17 Sep 2026 — and the sources disagree on Kerala PT and LWF figures. They will come as effective-dated settings that Finance
  confirms (approach C), in the payroll slice.
- **No approval workflow** for a wage change. Who, when and what changed is recorded and audited, like a designation change. (The policy asks for
  management approval of salary changes; that is a new approval document kind and a separate decision.)
- **No import of the legacy rows** in this slice (own plan, see 9).
- No statutory deduction (PF, ESI, PT, LWF, TDS, NPS) is entered as a pay line: they will be *computed* later. Deduction heads here are the
  recoveries HR enters (hostel fee, transport charge, apprenticeship deduction, loan instalment).

Anti-goals — what would make this a failure even if it works
- Showing any salary amount, total or percentage to someone who lacks both keys, including in lists, audit rows, logs or error messages.
- Changing or deleting a past pay line. History is append-only.
- Hard-coding a statutory number in code.

## 3. The design

### 3.1 Earn types (master)

`earn_types` — `id`, `campus_id`, `name`, `kind`, `is_active`, `legacy_id`, audit columns. Unique (`campus_id`, `name`).
`kind` is `EARNING` or `DEDUCTION`. Seeded per campus with the three InteliQo types: **Fixed wages** (Earning), **Earnings** (Earning),
**Deductions** (Deduction). The kind of an earn type cannot change while it has pay heads, and it cannot be deactivated while it has active heads.
Rights: `HR.EARNTYPE.ACCESS / VIEW / ADD / EDIT` (a deactivate is an Edit; nothing is deleted). Screen: Settings -> HRM settings -> Earn types.

### 3.2 Pay heads (master)

`pay_heads` — `id`, `campus_id`, `earn_type_id` (FK), `name`, `nature` (`FIXED` | `VARIABLE`), the treatment flags below, `is_active`, `legacy_id`,
audit columns. Unique (`campus_id`, `name`).

Treatment flags (all `TINYINT(1)`, default 0; **earning heads only** — the service forces them to 0 when the earn type is a Deduction):

| Flag | Meaning |
| --- | --- |
| `is_code_wage` | Counts as "wages" under the Code on Wages s.2(y): basic, dearness allowance, retaining allowance. Other heads (HRA, conveyance, overtime, bonus ...) are the "excluded" components that the 50% test looks at. |
| `in_pf_wages` | Part of the wages Provident Fund is computed on. |
| `in_esi_wages` | Part of the wages ESI is computed on. |
| `in_pt_base` | Part of the base Profession Tax slabs are read against. |
| `in_lwf_base` | Part of the base Labour Welfare Fund is read against. |
| `in_tds_taxable` | Taxable salary for TDS. |
| `in_bonus_base` | Part of the base for statutory bonus. |
| `in_gratuity_base` | Part of the base for gratuity. |

`nature` is a tag for the later payroll slice (a *variable* head is one whose amount is normally entered each month). A variable head may still
carry a standing line (the legacy Hostel fee does). Rights: `HR.PAYHEAD.ACCESS / VIEW / ADD / EDIT`. Screen: Settings -> HRM settings -> Pay heads;
the treatment checkboxes are disabled while the chosen earn type is a Deduction. A head cannot move to another earn type of a different kind once it
has pay lines.

Legacy mapping (for the later import): `include_pf` -> `in_pf_wages`, `include_esi` -> `in_esi_wages`, `include_protax` -> `in_pt_base`,
`include_lwf` -> `in_lwf_base`. The other four flags have no legacy source: they start at 0 and HR confirms them on the Pay heads screen.

### 3.3 Employee pay lines (sensitive)

`employee_pay_lines` — `id`, `employee_id` (FK `employees.id`, i.e. one **term / Emp No**), `pay_head_id` (FK), `amount DECIMAL(12,2)`, `effective_from DATE`,
`effective_to DATE NULL` (NULL = the current line), `created_at`, `created_by`. Append-only: **a change closes the open line the day before the new date
and inserts a new row; ending a line sets `effective_to` once; no amount is ever updated or deleted.** At most one open line per (employee, head); the
service holds it under `getTermForUpdate` (the same lock the designation change uses) and an integration test proves it.
Rules: only the **current (ACTIVE) term** changes; `effective_from` is not before the term start and, for a change, is after the open line's start;
the head must be active and of the actor's campus; an amount is greater than 0.

Meaning and corrections (my calls, from the builder check):
- **An amount is a monthly rupee figure.** The screen says "per month". The policy speaks of "gross monthly salary" throughout, and every legacy line is a positive
  whole-rupee amount (none per day, none a percentage). Daily-wage or percentage-of-basic heads are not supported; they would need a unit column and a new Gross
  rule, so they are a later decision.
- **"Current" means in force today:** `effective_from <= today` and (`effective_to` is NULL or `>= today`). Gross and the current tables use these lines. A line
  that starts in the future is shown separately as **Upcoming**; a future-dated first line is allowed (a joiner's pay is often agreed ahead). A change is dated
  after the start of the line it replaces, whether that line is current or upcoming.
- **End a line** sets `effective_to` to a day the user chooses, not before the line's `effective_from`. Re-adding the same head later is allowed, from a day after
  that `effective_to` (the one-open-line rule and the no-overlap check apply to dates, not only to NULL).
- **Backdating** is limited only by the term start; a later payroll slice will lock months. No policy window is invented here.
- **A mistake is corrected by "Void" (entered by mistake), not by editing.** `voided_at` and `voided_by` are set once on the line; its amount and dates stay as
  recorded, and a voided line is shown in history, never in Gross. Only the **latest** line of a head of an employee can be voided; voiding it reopens the line it
  had closed (that line's `effective_to` is cleared). The void is audited like any change (head id, action `VOIDED`, date; no amount). Then the right line is entered.
  `effective_to` and the void pair are the only columns that are ever written after the insert.
- **Closed and left terms:** the detail opens read-only for any term of the person (needs both keys); the list has the Active / Left status filter the Employees
  list has. Nothing in `employmentService` or `employeeService` is changed: the lines of a term that is no longer ACTIVE are *read* as ending on the term's end (or leaving)
  date, whatever their `effective_to` says.

### 3.4 The wages screen

HRM -> Employee record -> **Wages** (`/hr/wages`, menu right `HR.WAGE.ACCESS`).
- **List:** active employees (search by Emp No or name, organization / department filters, paged), columns Emp No, name, organization, department,
  designation and **"Pay lines: N"**. **No amount, gross or percentage appears in the list.** (Emp No only; never the Emp ID.)
- **Detail** `/hr/wages/[employeeId]` (needs both keys): Earnings and Deductions tables with the current lines; **Gross** (sum of earning lines) and
  **Total recoveries** (sum of deduction lines); a dated history table; dialogs to *Add a line*, *Change amount* and *End a line*.
- **Advisory, not blocking:** "Wages are X% of gross; the Code on Wages expects at least 50%" computed from `is_code_wage` by one pure function. It
  never stops a save; it is shown so HR can see the effect. (The owner may strike it.)
- Without both keys the detail shows "restricted", exactly like the Bank section of the profile; the list still works (it holds no amounts).
- A new term (renewal / conversion) starts with **no lines**; the detail offers **Copy from previous term** (HR chooses, one transaction, same rights).

### 3.5 Permissions and sensitive access (flag: touches authorization — approval needed)

| Right | Use |
| --- | --- |
| `HR.EARNTYPE.*`, `HR.PAYHEAD.*` | the two masters (no amounts), given to SUPER_ADMIN and ADMIN like the other HR masters |
| `HR.WAGE.ACCESS` | open the Wages menu and list |
| `PAYROLL.VIEW` (already in the catalogue and in `SENSITIVE_PERMISSIONS`) | read pay lines |
| `PAYROLL.EDIT` (**new**, sensitive) | add / change / end / copy pay lines |

Every wage read or write needs the role right **and** the user's own "Allow sensitive-data access" switch, within the employee's data scope
(`requireSensitive`, `holdsSensitiveFor` in the profile feature are the reference). `PAYROLL.EDIT` joins `SENSITIVE_PERMISSIONS`. Each read writes one
`SENSITIVE_READ` audit row (fields `["salary"]`, never a value).

Scope and who sees what (my calls): the **list** is cut to the employees the actor may view (`HR.EMPLOYEE.VIEW` scope, as the Employees list is) and opened by
`HR.WAGE.ACCESS`. The **detail** needs `PAYROLL.VIEW` with the switch, within that right's scope; a **write** needs `PAYROLL.EDIT` **and** `PAYROLL.VIEW`, each
within its own scope for that employee (an editor with no read right sees nothing; the role editor is expected to grant both, and the description of `PAYROLL.EDIT`
says so). The **"Pay lines: N" column is shown only to someone who holds both keys**, so the list never reveals whether a person has a salary on file.
The wage lines are independent of the profile's `salary_type`, and nothing else (approvals, probation, renewals, reports) reads them in this slice.

### 3.6 Audit

Every state change writes one `audit_events` row in the same transaction. Pay-line rows record **the head id, the action (ADDED / CHANGED /
ENDED / COPIED) and the effective date — never an amount, a total or a percentage.** Master changes audit old and new values normally (no money in them).

## 4. Approaches considered

- **A. Flags only (the InteliQo way):** PF, ESI, LWF, PT Yes/No. Simple and one-to-one with legacy; cannot express the Code on Wages 50% rule, TDS,
  bonus or gratuity.
- **B. Classified heads — chosen by the owner:** the full treatment set above on each head; no rates, no calculation.
- **C. B plus a statutory engine now:** dated ceilings, rates, slabs and a take-home preview. Rejected for now: payroll scope (open question Q2) is
  undecided and the Kerala PT / LWF figures could not be confirmed, so it would mean guessing numbers.

## 5. Constraints

- Layering: Server Action -> service -> repository; one transaction per multi-step write; no business logic in UI or schemas.
- shadcn/ui and theme tokens only; no new npm package. Works in light, dark and mobile. The list is paginated.
- Schema, authorization and sensitive data are all touched: **owner approval of this document is the approval to add the tables and rights.**
- Tests are written, not run, until the owner approves.

## 6. Decided by the owner

- Three screens: Earn type master (Earning or Deduction), Earning/Deduction (pay head) master linked to the earn type, employee wages entry.
- The pay heads follow the Indian labour standard through classified heads (approach B).
- Wage data is sensitive data.

## 7. My calls (for the owner to check)

1. Statutory deductions are not heads and not lines; they are computed later. 2. No approval workflow and no reason field for a wage change.
3. `nature` is only a tag. 4. Lists show no amounts; the detail needs both keys. 5. Copy from previous term is a button, not automatic.
6. The 50% indicator is advisory. 7. `PAYROLL.EDIT` is new; menu right is `HR.WAGE.ACCESS`. 8. Rights go to SUPER_ADMIN and ADMIN only; other
roles are given them in the role editor. 9. Lines attach to the term (`employees.id`), so each Emp No has its own pay history. 10. Amounts are monthly rupees; no per-day or percentage heads.
11. A mistake is voided, not edited (3.3). 12. `nature` and the earn type are independent: "Fixed wages" is only a grouping carried over from InteliQo,
and picking it does not force `nature`. 13. Audit rows and the "Pay lines: N" column never reveal salary figures or whether one exists to someone without both keys.

## 8. Left to the builder

Table and column details beyond 3.x, migration numbers (after `0071`), index choices, exact screen layout, the seed rows, and test design.

## 9. Later, not here

- Importing `hrm_emp_earn_deduction` (about 3.5k fixed, 3.6k earnings, 261 deduction rows) and the 24k-row wage log: rows are keyed by `em_no`, so
  each attaches to the right term by date (see `Memory.md` section 5); floats become `DECIMAL`; every legacy row has an end date equal to its
  start date, which will be read as "no end"; the legacy "Deduction" earn type is inactive but used by 261 people; one fixed-wage line is 4,000,000 (a likely
  entry error for HR to confirm; the others run from 4,000 up). Own plan.
- The payroll slice: effective-dated statutory settings, monthly variable entries, overtime (policy p. 44), loans, processing, payslips.
- Open business question Q2 (payroll scope) stays open; record these assumptions in `doc/plan/open-questions.md` when approved.
