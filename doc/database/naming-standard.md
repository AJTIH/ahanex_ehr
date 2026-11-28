# Database Naming Standard

Version: 2.0

These conventions apply to every table in `database/migrations/*.sql` (and, with the same rules, to
the BIS analytics schema).

## Tables

- `snake_case`, plural: `organizations`, `campuses`, `departments`, `users`, `tasks`, `documents`.
- Header + child lists are prefixed with the parent: `tasks` / `task_assignees` / `task_checklist_items`,
  `leave_requests` / `leave_request_days`, `documents` / `document_versions`.
- Junction tables name both sides: `role_permissions`, `document_links`.
- Use full words; no per-domain prefix convention. BIS tables are prefixed by layer instead:
  `stg_` staging, `dim_` dimensions, `fact_` facts, `sum_` summaries, `etl_` control.

## Columns

- `snake_case`.
- Primary key: `id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY`.
- Foreign key columns: `<referenced_table_singular>_id`, e.g. `campus_id`, `department_id`,
  `assignee_user_id` (a role-specific prefix is fine when a table references the same parent twice or
  for clarity: `reporting_manager_person_id`).
- Business codes: `code` (unique within its scope) and `name`. Generated document numbers: `<doc>_no`
  (`task_no`, `request_no`).
- Timestamps: `created_at`, `updated_at` — `DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)`, with
  `updated_at` also `ON UPDATE CURRENT_TIMESTAMP(3)`. Add `created_by` / `updated_by` when the actor
  matters. Event rows use `event_time` / `occurred_at`; effective-dated rows use `effective_from` /
  `effective_to` (`DATE`).
- Booleans: `is_`/`has_` prefix (`is_system`, `must_change_password`, `is_primary`) — never a bare adjective.
- **Master / reference-data active flag:** `is_active TINYINT(1) NOT NULL DEFAULT 1` (`isActive` in
  JS). Deactivation sets it to `0`; master rows are never deleted. A master does not get a `status`
  ENUM just to say active/inactive — use `status` only when a record has a real lifecycle (users,
  tasks, documents). `organizations`, `campuses`, `departments`, `designations` and `roles` were
  converted from `status ENUM('ACTIVE','INACTIVE')` by migrations `0006` (add + backfill) and `0007`
  (drop `status`). Filter active rows with `is_active = 1`.
- Status columns: always named `status` (or a specific name such as `payment_status` when a record has
  two independent states), typed `ENUM(...)` with explicit uppercase values — never a bare integer.
- Money: `DECIMAL(18,2)`, with the currency in the name or in a sibling `*_currency` column. Never a
  generic `amount` when a specific name exists.
- Percentages / ratios are plain `DECIMAL` numbers (`0.26`), never strings with a `%`.
- Sensitive columns carry no special suffix, but are listed in the data dictionary
  (`doc/database/`), and access to them is permission-gated (`database-standard.md` §5.7).

## Indexes and constraints

```
uk_<table>_<column(s)>       unique key,    e.g. uk_users_username
idx_<table>_<column(s)>      index,         e.g. idx_audit_events_entity
fk_<table>_<referenced>      foreign key,   e.g. fk_campuses_organizations
chk_<table>_<rule>           check,         e.g. chk_tasks_due_after_start
```

## Enum / status values

Uppercase single words or `UPPER_SNAKE_CASE` for multi-word states:

```
User status:          ACTIVE, LOCKED, DISABLED
Task status:          OPEN, IN_PROGRESS, BLOCKED, COMPLETED, CANCELLED   (configurable later)
Approval decision:    APPROVED, REJECTED, RETURNED, DELEGATED, ESCALATED, CANCELLED
Document status:      DRAFT, IN_REVIEW, APPROVED, PUBLISHED, EXPIRED, ARCHIVED
Session revoke reason: LOGOUT, PASSWORD_CHANGE, PASSWORD_RESET, ADMIN, EXPIRED
```

When business administrators need to configure a status list (concept §6: "configurable statuses"),
use a lookup table instead of a MySQL `ENUM`. Fixed-by-code states stay enums.

## Permission codes

`MODULE.ACTION` (or `MODULE.ENTITY.ACTION` for finer grain), uppercase: `USER.VIEW`, `USER.EDIT`,
`TASK.ASSIGN`, `DOCUMENT.DOWNLOAD`, `HR.SENSITIVE.VIEW`, `PAYROLL.RUN`. A read permission ends in
`.VIEW`; the seed's read-only `VIEWER` role relies on that suffix.

## Avoid

- Polymorphic `source_module` + `source_id` as an **enforced** relationship — allowed for links and
  traceability, but the service validates the pair (see [`database-standard.md`](./database-standard.md) §5.4).
- Nullable columns in primary or composite unique keys (`database-standard.md` §5.9).
- Abbreviated or ambiguous names (`amt`, `flg`, `dt`) — spell it out.
- Reusing one table for two meanings (a "person" row that is sometimes a candidate and sometimes a
  vendor contact).
