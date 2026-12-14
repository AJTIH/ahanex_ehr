# Plan — move all module masters into the Settings module

Status: **approved by the user 2026-12-14** (sections, real move with redirects, master right prefixes move). Follows CLAUDE.md ("master/reference-data screens belong to the Settings & Master module").

## Decisions (user)
1. Three new Settings sections, like IP settings: **Clinic settings** (`/settings/clinic`), **Inventory settings** (`/settings/inventory`), **Doc settings** (`/settings/doc`).
2. **Real move with permanent redirects**: pages get new URLs; old `/clinic/masters/*`, `/doc/masters/*`, `/doc/categories` redirect. Feature code stays; path constants, `revalidatePath` literals, back buttons (`BackToSettingsButton`), tests, e2e and docs are updated.
3. **Master right prefixes move** from Clinic / Doc to Settings: a role holding only a master right opens Settings, not Clinic or Doc. No right is removed from any role; only the module that opens changes.

## Mapping (my call: URL names)
- Clinic settings `/settings/clinic/...`: patient-categories, relationships, specialities, specializations, doctors, fees, procedure-groups, procedure-categories, procedures, dosages, frequencies, consultation, numbering.
- Inventory settings `/settings/inventory/...`: item-categories, items, suppliers, gst-rates, store-map.
- Doc settings `/settings/doc/...`: categories, legal-entities (Trusts and companies), streams, groups.
- Purchase sidebar "Masters" shortcuts keep working: they point at the new Inventory settings URLs (still `shortcut: true`).
- Redirects (`next.config.mjs`, permanent): `/clinic/masters/<clinic names>` → `/settings/clinic/<same>`; `/clinic/masters/<inventory names>` → `/settings/inventory/<same>` (with sub-paths `/new`, `/:id/edit`); `/doc/masters/:kind...` and `/doc/categories...` → `/settings/doc/...`.

## Tasks
1. **Settings sections + Clinic and Inventory masters** (nav sections/groups/prefixes, route move, constants, actions, back buttons, redirects, tests, e2e `gst-rates.spec.js` and `store-map.spec.js`, Purchase shortcuts, docs links).
2. **Doc masters** (same, `DOC.CATEGORY/ENTITY/STREAM/GROUP` prefixes move to Settings; Documents and Document rights stay in Doc).
3. **Docs and verification**: `Version.MD` (Changed), `doc/architecture/folder-structure.md` if it lists the masters, plan docs' stale links optional, `npm run lint`, `npm run build`.

## Checklist
- [x] Task 1 — Clinic and Inventory settings
- [x] Task 2 — Doc settings
- [x] Task 3 — Docs, lint and build (lint and build pass 2026-12-14)
