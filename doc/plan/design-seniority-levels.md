# Design (short) — Seniority levels on designations

Status: **draft for approval** · 2026-11-22. Chosen by the product owner on 2026-11-22: **a managed list of levels, each with a rank**
(not a bare number, not a fixed list in code). Needed first by the HR task module ("assistant manager or higher").

## Intent and why
A designation is only a name today, so nothing can say one outranks another. A rule such as "assign to everyone at Assistant Manager
level or above" needs a comparable seniority. HR owns the list, so a new level (for example "Deputy Manager") needs no release.

## Goals
- A campus-wide master **Seniority levels**: `name` + `rank` (a whole number; higher = more senior), active/inactive.
- Each designation may point to one level. "At or above level X" means `rank ≥ X.rank`.
- Standard master screens (`master-crud-pattern`), audited, permissioned, light/dark, mobile.

## Non-goals
- Not the task module, assignment rules or performance marking (separate design).
- No change to who can do what: a level carries no permissions.
- Existing designations are **not** guessed: they start with no level and HR sets them (an import list may be prepared later).

## Constraints
Schema change needs approval and the migration is shown first; shadcn only; no new package; tests written, not run.

## Approaches
(1) **Managed list with ranks — chosen.** (2) A plain number on each designation: simple, but people invent different scales and
nothing explains the number. (3) A fixed list in code: quick, but a new level needs a release.

## Design
- Table `seniority_levels(id, campus_id, name VARCHAR(100), rank SMALLINT UNSIGNED, is_active, audit columns)`; unique
  `(campus_id, name)` and `(campus_id, rank)` (no ties, so "above" is always clear). Seeded for each campus (my proposal, editable):
  Staff 10 · Senior staff 20 · Supervisor 30 · Assistant Manager 40 · Manager 50 · Senior Manager 60 · Head 70.
- `designations.seniority_level_id BIGINT UNSIGNED NULL` with a foreign key. **No level = not senior** wherever a rule compares ranks.
- Rights `HR.SENIORITY.ACCESS|VIEW|ADD|EDIT` (SUPER_ADMIN and ADMIN). Screen under **Settings → HRM settings → Seniority levels**.
- The designation form gets a "Seniority level" select (optional); the designation list shows it. `DESIGNATION.EDIT` is enough to set it.
- Rules: a level in use by a designation cannot be deactivated; a rank cannot change to collide with another; deactivated, never deleted.
- Service helper for later modules: `seniorityService.listActive(actor)` and a repository query "designations of a department at or
  above a rank" (used by the task module, not built here).

## My calls
The seed list and its ranks (step of 10 so a level can be inserted between); no-level means not senior; ranks are unique per campus.
