# Seniority Levels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are **written but not run** until the user approves; every "run" step says which command to hand to the user. The gates you run yourself are `npm run lint` and `NODE_ENV=production npx next build --webpack`. **Migrations are written but never applied by you**; show each to the user and wait. Plans live in `doc/plan/` (repo convention), not `docs/superpowers/`.

**Goal:** A campus-wide master of seniority levels (name + rank) and an optional level on every designation, so a later rule can say "Assistant Manager or above".

**Architecture:** One new master (`seniority_levels`, own feature folder, full `master-crud-pattern`) and one nullable foreign key on `designations`. The designation feature reads and sets the level; nothing else changes. A rank query for the later task module is included, its consumer is not.

**Tech Stack:** Next.js 16 App Router (JavaScript), React 19, shadcn/ui, zod, React Hook Form, `mysql2/promise`, vitest (+jsdom), Playwright. **No new npm package.**

**Spec:** [`design-seniority-levels.md`](./design-seniority-levels.md) (approved 2026-11-22). Pattern to copy file-for-file: `src/features/employment-category/**` (campus-wide master with its own folder, built 2026-11-21) and the `master-crud-pattern` skill.

## Global Constraints

- Layering action → service → repository; writes in `withTransaction()`; `auditService.record()` in the same transaction; rows never deleted, only deactivated (CLAUDE.md rules 4–7).
- Levels are **campus-wide data**: every service method needs the right held for the whole campus (`requireScope` then `scope.all`), like `employmentCategoryService`.
- **Ranks are unique per campus** and a higher rank is more senior; **a designation with no level counts as not senior** wherever ranks are compared.
- **Seed levels** (step of 10): Staff 10 · Senior staff 20 · Supervisor 30 · Assistant Manager 40 · Manager 50 · Senior Manager 60 · Head 70. Existing designations are **not** given a level.
- The rank column is named **`level_rank`** — `RANK` is a reserved word in MySQL 8.
- Rights: `HR.SENIORITY.ACCESS|VIEW|ADD|EDIT`, granted to `SUPER_ADMIN` and `ADMIN`. Setting a designation's level needs only `DESIGNATION.EDIT`.
- A level in use by an active designation cannot be deactivated; rank and name are checked for clashes. UI: shadcn only, `Field`/`FieldError`, `SavingOverlay`, `notify*`, loading skeletons, light/dark, mobile. The login page is not touched. Schema changes need user approval (this design approved 2026-11-22); the migration is still shown before applying.

## Review Focus

1. **Two admins at once:** two people giving different levels the same rank, or one deactivating a level while another assigns it, must not leave a clash or an inactive level in use. → Task 2 (row lock inside the transaction, unique keys), Task 3.
2. **A designation with no level** must list, edit and save normally, and must never match "at or above" a rank. → Task 3.
3. **Changing a level's rank after designations use it** silently reorders seniority; allowed, but audited with old and new rank. → Task 2.
4. **Assigning an inactive or other-campus level** through a forged request is refused by the server. → Task 3.
5. **Rank bounds:** 0, negative, 1.5, 65 536 and an empty box are refused; 1 and 1000 accepted. → Task 2.

## File Structure

```
database/migrations/0046_create_seniority_levels.sql       table, FK on designations, seed for existing campuses, rights
database/seeds/seniority-levels.js                         seed list for a fresh database (INSERT IGNORE), called from database/seed.js
src/features/seniority-level/**                            master screen (full master pattern, own folder)
src/app/(portal)/(settings)/settings/hrm/seniority/        page.js, new/page.js, [id]/edit/page.js + three loading.js
```
Modified: `database/seed.js`, `src/constants/permission-catalogue.js`, `src/constants/nav.js` (Settings → HRM settings item + the `HR.SENIORITY.` permission prefix), `src/features/designation/**` (repository, service, validation, form, table, tests), `e2e/designations.spec.js` if it exists.

---

### Task 1: Migration 0046 — levels, designation link, rights

**Files:** Create `database/migrations/0046_create_seniority_levels.sql`, `database/seeds/seniority-levels.js`; Modify `database/seed.js`, `src/constants/permission-catalogue.js`; Test `src/features/seniority-level/integration/seniority-level-schema.test.js`.

**Interfaces — Produces:**
- Table `seniority_levels(id, campus_id FK, name VARCHAR(100), level_rank SMALLINT UNSIGNED, is_active TINYINT(1) DEFAULT 1, created_at, updated_at, created_by, updated_by)`; `UNIQUE (campus_id, name)`, `UNIQUE (campus_id, level_rank)`, `CHECK (level_rank >= 1)`.
- `designations.seniority_level_id BIGINT UNSIGNED NULL` + `fk_designations_seniority_levels` + index `idx_designations_seniority_level`.
- The seven seed levels for every existing campus (`INSERT IGNORE … SELECT … FROM campuses`), the same rows from `seeds/seniority-levels.js` (`export const SENIORITY_LEVELS`, `export async function seedSeniorityLevels(conn, campusId)`) for a fresh database.
- Rights: `HR.SENIORITY.ACCESS|VIEW|ADD|EDIT` in the migration (`INSERT IGNORE INTO permissions` + `role_permissions` for `SUPER_ADMIN`, `ADMIN`) **and** in the catalogue, with a `HR.SENIORITY` menu entry labelled "Seniority levels" in `PERMISSION_MODULES`.

- [x] **Step 1: Write the integration test (do not run)** — table and column exist; two levels with the same rank in a campus fail with `ER_DUP_ENTRY`; same name differing in case fails; `level_rank = 0` fails the CHECK; the seven seed rows exist with ranks 10…70; `designations.seniority_level_id` accepts NULL and rejects a non-existent id; `ADMIN` holds the four rights, `VIEWER` does not.
- [x] **Step 2: Write the migration and the catalogue/seed changes** (header comment per `migration-standard.md`; copy the layout of `0043`).
- [ ] **Step 3: GATE — show the migration to the user and wait.** Then tell them `npm run db:migrate && npm run db:seed` (not run by me). Run `npm run lint`.

---

### Task 2: Seniority level master

**Files:** Create `src/features/seniority-level/{repositories/seniorityLevelRepository.js, services/seniorityLevelService.js, validations/seniority-level-validation.js, actions/seniority-level-actions.js, components/seniority-level-form.jsx, components/seniority-levels-table.jsx, components/seniority-level-info-dialog.jsx, pages/{seniority-level-page,create-seniority-level-page,edit-seniority-level-page}.js}`; route files under `src/app/(portal)/(settings)/settings/hrm/seniority/` (`page.js`, `new/page.js`, `[id]/edit/page.js`, three `loading.js`); Modify `src/constants/nav.js` (Settings → HRM settings: "Seniority levels" at `/settings/hrm/seniority`, `HR.SENIORITY.ACCESS`; add `"HR.SENIORITY."` to that module's `permissionPrefixes`); Test `test/seniority-level-{validation,service,form,table}.test.*`, `integration/seniority-level-repository.test.js`, `e2e/hr-seniority.spec.js`.

**Interfaces — Produces:**
- `seniorityLevelService.list(actor)`, `get(actor, id)` (`HR.SENIORITY.VIEW`), `create(actor, input)` (`.ADD`), `update(actor, id, input)` (`.EDIT`), all campus-wide; `listActive(actor)` → `{ id, name, levelRank }[]` ordered by rank, **no right check** (the calling screen has authorized its user; same contract as `employmentCategoryService.listActiveByStages`).
- Input: create `{ name, levelRank }`; update adds `isActive`. `name` trimmed, collapsed spaces, 1–100; `levelRank` integer 1–1000.
- Repository: `listRows(campusId)`, `getRow(id)`, `getRowForUpdate(id, conn)`, `findByName(campusId, name, conn)` (ignores case/spaces/punctuation via `dedupeKey` from `@/features/hr-master/import/clean`), `findByRank(campusId, rank, conn)`, `countDesignations(id, { onlyActive }, conn)`, `listActive(campusId)`, `insertRow`, `updateRow`.
- Rules: duplicate name or rank → `errors.conflict` (also mapped from `isDuplicateEntryError`); **`update` runs entirely inside `withTransaction`, locking the row with `getRowForUpdate` first** (the pattern fixed in `employmentCategoryService` on 2026-11-22); deactivating a level that an **active** designation uses → conflict "Designations still use this level. Change them first."; audit `CREATE`/`UPDATE`, `entityType: "seniority_levels"`, old and new values (rank changes included).

- [x] **Step 1: Write the tests (do not run):** validation — rank bounds from Review Focus 5, blank/over-long name; service — `authorizationCases` for list/get/create/update (campus-wide only), duplicate name, duplicate rank, deactivate-in-use refused, rank change audited with both values, row locked inside the transaction (`getRowForUpdate` called with the transaction), another-campus row is not found, `listActive` skips inactive and needs no right; form — rank field, shadcn `FieldError`, info dialog, read-only without the Edit right; table — columns Name, Rank, Status and the Active/Inactive tabs; integration — round trip, `findByName`, `findByRank`, `countDesignations`, and a `FOR UPDATE NOWAIT` lock test (copy the category one); e2e — create "Deputy Manager" rank 45, see it listed between 40 and 50, rename, deactivate; a viewer is refused.
- [x] **Step 2: Implement** per `master-crud-pattern` (full file set, not config-driven); the list sorts by `level_rank`.
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/features/seniority-level` and `npx playwright test e2e/hr-seniority.spec.js`.

---

### Task 3: Designations carry a level

**Files:** Modify `src/features/designation/{repositories/designationRepository.js, services/designationService.js, validations/designation-validation.js, components/designation-form.jsx, components/designations-table.jsx}` and their tests under `test/` and `integration/`; Modify the designation e2e spec if one exists.

**Interfaces — Consumes:** `seniorityLevelService.listActive(actor)` (Task 2). **Produces:**
- `createDesignationSchema` and `updateDesignationSchema` gain `seniorityLevelId` (optional, `null` = no level; positive integer otherwise).
- `designationService.formOptions(actor)` also returns `seniorityLevels: { id, name, levelRank }[]`.
- `designationService.create/update` accept the level, check it is **active and in the actor's campus** (else `errors.validation("Choose an active seniority level.")`), store it and include `seniorityLevelId` in the audit `newValues` (and `oldValues` on update).
- Repository: `COLUMNS` add `g.seniority_level_id, sl.name AS seniority_level_name, sl.level_rank` with `LEFT JOIN seniority_levels sl ON sl.id = g.seniority_level_id`; `insertDesignation` and `updateDesignation` write `seniority_level_id`; **new** `listAtOrAboveRank(campusId, minRank, conn = db): Promise<number[]>` — ids of **active** designations whose level rank is `≥ minRank` (designations with no level never match), bounded (`LIMIT 5000`).
- Form: an optional "Seniority level" `Select` (first item "No level"); the table shows the level name in a column hidden below `md`.

- [x] **Step 1: Write/update tests (do not run):** service — create and update with a level, with `null`, with an inactive level and with another campus's level (both refused), audit values include the level; the existing designation tests still pass unchanged otherwise; validation — `seniorityLevelId` absent, `""` and `null` all mean "no level", `0` and `-3` refused; form — the select lists the levels with "No level" first and sends `null` when untouched; table — shows the level name and a dash when none; integration — `listAtOrAboveRank` returns designations at 40 and above, excludes the no-level one and inactive ones (Review Focus 2); the join keeps designations without a level in `listDesignations`.
- [x] **Step 2: Implement** the repository, service, validation, form and table changes; keep every existing behaviour (scope checks, code generation, duplicate-name check) unchanged.
- [x] **Step 3: Verify** `npm run lint` and `NODE_ENV=production npx next build --webpack`; hand the user `npx vitest run src/features/designation src/features/seniority-level`.

---

### Task 4: Close-out

- [x] **Step 1:** Add the user-visible entry to `Version.MD` (Keep a Changelog; heading format unchanged): "feat(hr): seniority levels — a managed list (Settings → HRM settings → Seniority levels) and an optional level on each designation; migration `0046`".
- [x] **Step 2:** Update `doc/plan/phase-1-platform-foundation.md` (one line under M6) and tick this plan's boxes; note the pending items (migration gate, tests not run, HR to set levels on existing designations).
- [x] **Step 3:** `npm run lint` and `NODE_ENV=production npx next build --webpack` pass; hand the user the three test commands (`npx vitest run src/features/seniority-level src/features/designation`, `npm run test:integration`, the e2e command).
