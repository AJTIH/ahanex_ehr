# Migration Standard

Version: 2.0

Schema evolution is SQL-first. Migrations are numbered files in `database/migrations/` applied in
filename order by `npm run db:migrate` (`database/migrate.js`), which records each applied file in
`schema_migrations`.

## 1. One migration file per change

- Each change is a separate numbered file: `0005_create_leave_tables.sql`.
- A migration is written once. **Never edit an applied migration** — if a mistake is found after it has
  run anywhere (including another developer's machine), write a new migration that corrects it, the
  same way a posted audit or approval row is corrected by a new row, not an edit.
- The runner stops at the first failing file. DDL auto-commits in MySQL, so keep each file small enough
  to fix by hand if it fails halfway, and write it so a half-applied file is easy to reason about.

## 2. Additive by default

- Prefer additive, backward-compatible changes (`ADD COLUMN ... NULL`, new table, new index).
- A rename is new column + data migration + old column drop in a later, separate migration.
- Dropping a column or table requires explicit approval ([`../ai/ai-development-rules.md`](../ai/ai-development-rules.md))
  and confirmation that nothing still reads it.
- Schema changes that touch authentication, authorization or the audit tables always need approval.

## 3. Follow the phased build order

New tables slot into the order in [`../plan/phase-roadmap.md`](../plan/phase-roadmap.md) (derived from
concept §13): organization + security + auth + audit → workflow/approval → notification → task engine →
document engine → HR lifecycle → integration/migration → later phases → BIS analytics. Don't introduce a
table that depends on one from a later step that doesn't exist yet.

## 4. Every migration is documented

The top of each file states: what it changes and why (the *why*, not a restatement of the SQL), and
which tables it touches. Seed data that is not environment-specific (permissions, base roles) goes in
`database/seed.js` (idempotent), not in migrations.

## 5. Naming and constraints follow the standard

Every table / column / index / constraint follows [`naming-standard.md`](./naming-standard.md) — checked
in review.

## 6. Legacy data migration

Legacy systems (HR, document, asset and task apps; `medi_hrm`, `medi_walt`, `meliora`) are **reference
sources, not schemas to copy**. Legacy data is migrated by a separate, repeatable import step, not by
migration files:

1. map legacy fields to the validated model and document the mapping;
2. cleanse and reconcile (counts and totals) in a staging area;
3. run a rehearsal import with a rollback plan;
4. phased cutover with a declared source of truth during the transition.

## 7. BIS analytics schema

The BIS analytics schema has its **own** migrations folder (`database/analytics-migrations/`) and runner
config so it can be permissioned, tuned and scaled independently. See
[`../architecture/bis-architecture.md`](../architecture/bis-architecture.md).

## 8. Review before applying to shared data

Any migration is reviewed before it runs beyond a developer's local database. Once production data
exists, a wrong migration is far more expensive than a correct review — treat schema review with at
least the weight of code review, and take a backup (and test the restore) before applying.
