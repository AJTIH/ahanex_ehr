# Room type master and room rent by charge head — Implementation Plan

> For agentic workers: execute task by task (superpowers:executing-plans or by hand). Tick the boxes as you go. Project rules override skill ceremony:
> the user commits manually, and **unit / integration / e2e tests are written but not run until the user approves** (`CLAUDE.md`).
> Run only `npm run lint` and `npm run build` before finishing.

**Goal:** Room type becomes a master whose charge heads are procedure categories; room rent writes one charge line per head per period; the admission shows Room rent details.

**Architecture:** new feature `src/features/ip-room-type/` (master-crud pattern) owns `room_types` and `room_type_rates`. `ip-room-rent` stays the one owner of room charges and is changed to read rates per (room type, head). Beds and allocations carry `room_type_id`; the old `category` text columns are still written (with the room type code) so nothing breaks, and are dropped in a later migration.

**Tech stack:** Next.js 16 JS, MySQL 8 (`mysql2`, no ORM), zod, RHF, shadcn, vitest.

**Spec:** `doc/plan/design-ip-room-types-and-rent-by-head.md` (approved 2026-12-06).

## Global constraints

- Layering: action → service (permission, zod, rules, one `withTransaction`, audit in the same transaction) → repository (SQL only). Money is `DECIMAL`, computed in paise on the server.
- Append-only rates: a rate change is a new `room_type_rates` row; charge lines are never edited, only cancelled or discounted.
- **Old period keys do not change.** The room-rent head keeps `D2026-12-03` / `B3` / `C2` / `P2026-12-03:12`; every other head appends `#<procedure_category_id>`.
- The room-rent head is `room_rent_settings.room_rent_category_id`. A missing rate for it blocks discharge (as today); a missing or zero rate for any other head produces no line and no error.
- Hourly rate: only for part-day lines under the partial-day policy: `amount = min(day_rate, hourly_rate × hours)` when `hourly_rate > 0`, else `day_rate × fraction`.
- Master UI follows `master-crud-pattern` (strict shadcn, `MasterInfoDialog`, `SavingOverlay`, `notify*`, loading skeletons). Settings route: `/settings/ip/room-types`.
- Rights: `IP.ROOMTYPE.ACCESS / VIEW / ADD / EDIT` (Super admin and Admin).
- Never run the app or tests on your own; do not `git add` / commit.

## Review focus (each has a test in its task)

1. A stay charged before the change is **not charged again** after it (same keys) — Task 8 integration.
2. A room type with no rate row for the room-rent head blocks discharge; one with no nursing rate does not — Task 6.
3. Deactivating a room type that an active bed uses is refused — Task 3.
4. A rate for a procedure category of another campus is refused — Task 3.
5. Partial-day line with an hourly rate is capped at the day rate — Task 2.

---

### Task 1: Migration 0132 — schema, backfill, rights

**Files:** Create `database/migrations/0132_ip_room_types.sql`; Modify `src/constants/permission-catalogue.js`.

**Produces:** tables `room_types`, `room_type_rates`; columns `beds.room_type_id`, `bed_allocations.room_type_id`, `room_rent_settings.room_rent_category_id`, `ip_room_charges.room_type_id / procedure_category_id / rate_id` (`tariff_id` nullable); rights.

- [x] Header comment in the style of 0123 (what, tables, rights, how history is kept).
- [x] `room_types(id, campus_id, code VARCHAR(20), name VARCHAR(100), short_name VARCHAR(20), is_icu, is_active, created/updated_at/by)`; unique `(campus_id, code)` and `(campus_id, name)`.
- [x] `room_type_rates(id, campus_id, room_type_id, procedure_category_id, bed_id NULL, payer VARCHAR(12) DEFAULT 'ALL', day_rate DECIMAL(10,2), hourly_rate DECIMAL(10,2) DEFAULT 0, effective_from DATE, created_at, created_by, bed_key virtual)`; unique `(room_type_id, procedure_category_id, bed_key, payer, effective_from)`; FKs; `CHECK (day_rate >= 0 AND hourly_rate >= 0)`.
- [x] Per campus: insert the 12 room types from the old codes (`GENERAL "General ward"` … `DAY_CARE "Day care"`, `is_icu` for ICU/MICU/SICU/NICU/PICU), `INSERT IGNORE`.
- [x] Per campus: ensure procedure group `ACCOMMODATION`/"Accommodation" and category `ROOMRENT`/"Room rent" exist; set `room_rent_settings.room_rent_category_id` (insert the settings row with defaults if the campus has none).
- [x] Add `beds.room_type_id` and `bed_allocations.room_type_id`, backfill by `(campus_id, category = code)`, then `NOT NULL` + FK. Add `ip_room_charges` columns; backfill `room_type_id` from `item_code` (ROOM lines), `procedure_category_id` = the room-rent category, `rate_id` NULL; `tariff_id` → nullable.
- [x] Copy every `room_tariffs` row whose `item_code` is a room category into `room_type_rates` (day_rate = rate, head = room-rent category, same bed, payer, date). Add-on rows stay.
- [x] Insert the four permissions and role grants; add the four codes and an `IP.ROOMTYPE` group to `permission-catalogue.js`.
- [x] Apply with `npm run db:migrate` after approval; check beds with a NULL room type = 0.

### Task 2: Pure rules for heads

**Files:** Modify `src/features/ip-room-rent/rules/rent-rules.js`; Test `src/features/ip-room-rent/test/rent-rules.test.js`.

**Produces:** `resolveHeadRate(rows, { roomTypeId, categoryId, bedId, payer, onDate })` (rows `{ id, roomTypeId, categoryId, bedId, payer, dayRate, hourlyRate, effectiveFrom }`; same precedence as `resolveRate`, returns the row or null); `headAmount(row, fraction, { partDay })` → money text; `headKey(baseKey, categoryId, isRoomRentHead)` → the key (`baseKey` for the room-rent head, `${baseKey}#${categoryId}` otherwise). Existing exports are unchanged.

- [x] Tests first: precedence (bed+payer > bed > type+payer > type); latest effective date wins; `headKey` keeps old keys for the room-rent head; `headAmount` — full day = day rate, pro-rata with hourly 0, **capped at the day rate** with an hourly rate (review focus 5), rounding to the paisa.
- [x] Implement.

### Task 3: Room type master (feature `ip-room-type`)

**Files:** Create under `src/features/ip-room-type/`: `validations/ip-room-type-validation.js`, `repositories/ipRoomTypeRepository.js`, `services/ipRoomTypeService.js`, `actions/ip-room-type-actions.js`, `components/room-type-form.jsx`, `components/room-types-table.jsx`, `components/room-type-row-actions.jsx`, `components/rate-grid.jsx`, `pages/room-types-page.js`, `pages/create-room-type-page.js`, `pages/edit-room-type-page.js`; routes `src/app/(portal)/(settings)/settings/ip/room-types/{page,new/page,[id]/edit/page}.js` + `loading.js` each; Modify `src/constants/nav.js`; Tests `test/ip-room-type-validation.test.js`, `test/ip-room-type-service.test.js`.

**Produces:** `ipRoomTypeService.list(actor)`, `.get(actor, id)`, `.create(actor, input)`, `.update(actor, id, input)`, `.options(actor)` → `[{ id, code, name, shortName, isIcu }]` active ones (used by beds, admission request, tariff page). `ipRoomTypeRepository.listActive(campusId, conn)`, `.getByCode`, `.getById`.

- [x] Schemas: `createRoomTypeSchema { code (upper, ≤20), name, shortName, isIcu, rates: [{ categoryId, dayRate, hourlyRate }], effectiveFrom }`; update = no code, plus `isActive`. Rate rows de-duplicated by category; day rate ≥ hourly rate × 0 (both ≥ 0); money as strings of 2 decimals.
- [x] Service `create`/`update`: permission → zod → categories must be active categories **of this campus** (review focus 4) → one transaction: write the type, insert a `room_type_rates` row **only for a rate that differs from the one in force** on `effectiveFrom`, audit `IP_ROOM_TYPE_CREATED` / `_UPDATED`. Deactivation refused while an active bed uses the type (review focus 3) with the bed count in the message. Duplicate code/name → conflict message.
- [x] `get` returns the type with the rates in force today per category and a short rate history (bounded).
- [x] Form: Card with basic fields, `MasterInfoDialog`, **Room amount entry** grid (category select from procedure categories grouped by group, day rate, hourly rate, add/remove row), "Rates apply from" date, Active checkbox on edit. Table: code, name, ICU badge, bed count, status.
- [x] Nav: Settings → IP settings group gets `Room types` `/settings/ip/room-types` (`IP.ROOMTYPE.ACCESS`); add `"IP.ROOMTYPE."` to the Settings `permissionPrefixes`.
- [x] Tests (written, not run): validation cases; service authorization cases (`authorizationCases`), unchanged rate writes no row, other-campus category refused, deactivate-in-use refused, audit written.

### Task 4: Beds, allocations and reports use room types

**Files:** Modify `ip-bed` (`constants`, `validations`, `repositories/ipBedRepository.js`, `services/ipBedService.js`, `components/bed-setup.jsx`, `bed-board.jsx`, `admission-bed-card.jsx`, pages that pass the choices), `ip-report` (`ipReportRepository.js`, `ipReportService.js`), `test-support/ip-fixtures.js`; update the tests of those services.

**Consumes:** `ipRoomTypeService.options`, `ipRoomTypeRepository.getById / listActive`.

- [x] Bed schemas take `roomTypeId` (positive int) in place of the `category` enum; the service checks it is an active room type of the campus.
- [x] `insertBed` / `updateBed` write `room_type_id` and `category = room_types.code`; `insertAllocation` takes `roomTypeId` and writes both `room_type_id` and `category` (the code). Reads return `roomTypeId`, `roomTypeName` (join) and keep `category` (= code) so room-rent callers still work until Task 6.
- [x] Bed setup / board dropdowns are filled from the room types (passed from the page); labels come from the join, not `BED_LABELS.category`.
- [x] `ipReportRepository.bedRows`: group by room type name. Keep the report output shape.
- [x] `ip-fixtures.createBed(roomTypeCode = "GENERAL")` looks up the seeded type by code, writes `room_type_id` and `category`.
- [x] Update existing unit and integration tests for the new input names.

### Task 5: Admission request chooses a room type

**Files:** Modify `consultation/constants/consultation-constants.js` (remove `BED_CATEGORIES`, `ADMISSION_LABELS.bed`), `consultation/validations/consultation-validation.js`, `consultation/components/admission-request.jsx`, `consultationService.js` and `consultationRepository.js` (join the room type name for display), `ip-admission/components/requests-table.jsx`, and their tests.

- [x] Field name `bedCategory` is kept; it now carries a **room type code**, validated as a short upper-case string by zod and checked against the active room types of the campus in the service (old values stay valid because codes are the old category values). The form's options come from `ipRoomTypeService.options`; views show the room type name, falling back to the code.

### Task 6: Room rent engine by head

**Files:** Modify `ip-room-rent` `repositories/roomRentRepository.js`, `services/roomRentService.js`, `constants/room-rent-constants.js`, `validations/room-rent-validation.js`, `components/tariff-view.jsx`, `pages/tariff-page.js`, tests `test/room-rent-service.test.js`.

**Consumes:** Task 2 rules, Task 1 tables.

- [x] Repository: `listRoomTypeRates(campusId, conn)` (joins room type and category names), `insertRoomTypeRate(d, conn)`, `getRoomRentCategoryId(campusId, conn)`; `insertCharge` takes `roomTypeId`, `categoryId`, `rateId`, `tariffId` (one of the two).
- [x] `generate`: stays carry `roomTypeId` (from the allocation snapshot). For each period × head of the stay's room type (heads = categories with at least one rate row for that type): `headKey`, resolve with `resolveHeadRate`, skip a head with no rate or a zero amount; **the room-rent head with no rate goes to `missing`** (review focus 2). Add-ons keep the old path (`room_tariffs`, `tariff_id`). `description` = `<room type> · <head name> · <room> bed <no>`.
- [x] Tariff page (`addTariff`): item choice becomes (room type, head) for rooms, or an add-on; bed-wise rate must name a bed of that room type. It inserts into `room_type_rates` for rooms and into `room_tariffs` for add-ons.
- [x] Tests (written): per-head lines are created with the right keys; old key unchanged for the room-rent head; missing non-room head is silent; missing room-rent head is reported; a re-run adds nothing.

### Task 7: Room rent details on the admission

**Files:** Modify `ip-room-rent/services/roomRentService.js` (`forAdmission` returns `stays`), `repositories/roomRentRepository.js` (`listStaysWithCharges`), `components/admission-rent.jsx`, `pages/admission-rent-page.js`.

- [x] `forAdmission` adds `details`: one row per stay and head (`bed`, `roomType`, `head`, `from`, `to`, `rate`, `days` or hours, `discount`, `total`) and a grand total equal to the sum of ACTIVE lines. Rendered as the "Room rent details" table above the existing charge list; money text with 2 decimals; on mobile the table scrolls horizontally.

### Task 8: Integration test, docs, finish

**Files:** Create `src/features/ip-room-type/integration/room-type.test.js`; Modify `Version.MD`, `CLAUDE.md` only if a rule changed (it does not), this plan's checkboxes.

- [x] Integration (MySQL `chams_test`, written, not run): migration state (every bed has a room type; seeded 12 types); an admission charged with the old key shape is not charged again after `generateFor`; a room type with a nursing head adds a second line per day; deactivating an in-use type is refused; rates are effective-dated.
- [x] `Version.MD`: new release entry (Keep a Changelog, next patch + build) describing Room types, rent by head, Room rent details, the migration.
- [x] `npm run lint` and `npm run build` must pass. Report the test commands (`npm test`, `npm run test:integration`) for the user to run.
- [ ] Follow-up (not in this plan): migration `0133` drops `beds.category`, `bed_allocations.category`, `room_tariffs` room rows once the user confirms the data.

## Self-review

- Spec coverage: master + grid (T3), beds/allocations (T4), request choice (T5), heads engine and overrides (T6), details table (T7), no re-charge and migration (T1, T8). Non-goals untouched.
- Interfaces: `ipRoomTypeService.options` is produced in T3 and consumed in T4/T5/T6; `resolveHeadRate`/`headAmount`/`headKey` from T2 consumed in T6; `room_rent_settings.room_rent_category_id` from T1 consumed in T6.
- Ruling: the old `category` text is dual-written so NOT NULL columns and unmigrated readers keep working; cost if wrong: two sources of truth until `0133`.
