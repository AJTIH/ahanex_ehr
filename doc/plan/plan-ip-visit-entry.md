# IP daily doctor visit entry — Implementation Plan

> For agentic workers: use superpowers:executing-plans; execute task by task and tick the boxes. Project rules override skill ceremony: the user commits manually, and
> **unit / integration / e2e tests are written but not run until the user approves** (`CLAUDE.md`). Run only `npm run lint` and `npm run build` before finishing.

**Goal:** a Visit entry screen for an admitted patient: a visit from a visit category, or a direct consultation fee, saved as one numbered service line; with previous visits, a per-doctor summary and the Visit categories setting.

**Architecture:** new feature `src/features/ip-visit/` (setting, screen, reads). `ipServiceService` stays the only writer of `ip_service_entries` and gains `enterVisit` / `cancelVisit`.

**Tech stack:** Next.js 16 JS, MySQL 8 (`mysql2`), zod, shadcn, vitest.

**Spec:** `doc/plan/design-ip-visit-entry.md` (approved 2026-12-07, with the Amendment).

## Global constraints

- Layering: page / action → service (permission, validation, rules, transaction + audit) → repository (SQL only).
- The date is a clinic date (Asia/Kolkata), not in the future, not before the admission (`rowTime` of `service-batch-rules.js`). Only an ADMITTED admission.
- Money in paise (`toPaise` / `fromPaise`); the discount is worked out on the server from the percent; a discount needs `IP.SERVICE.EDIT` and a reason.
- Visit input never carries an order; the campus "allow entry without an order" policy does not apply.
- Direct fee line: `procedure_id` NULL, code `CONS`, name `Consultation fee (new)` or `Consultation fee (revisit)`, group and category `Consulting fees`, quantity 1, amount > 0.
- A **visit line** is: `procedure_id IS NULL`, or its procedure's category is an active row of `ip_visit_categories` for the campus.
- Same-day rule, over live lines of the admission on that clinic day: same doctor + same procedure; for direct fees, same doctor + any direct fee. Refused 409 `IP_VISIT_ALREADY_ENTERED`.
- No browser, no tests run, no `git add` / commit.

## Review focus (each has a test)

1. Two saves of the same doctor and type at once: only one passes (admission row locked before the check) — Task 3 / 6.
2. A visit at 23:59 and one at 00:01 clinic time are different days — Task 3 / 6.
3. A cancelled visit does not block entering it again — Task 3 / 6.
4. A direct fee shows in the part bill, IP bill and slip with its amount, and no reader fails on the missing procedure — Task 6.
5. A doctor with no fee in the master can still be charged a typed amount; a blank or 0 amount is refused — Task 2 / 3.

---

### Task 1: Migration 0136 and rights

**Files:** Create `database/migrations/0136_ip_visits.sql`; Modify `src/constants/permission-catalogue.js`, `src/features/ip-service/repositories/ipServiceRepository.js`.

- [x] Header comment (what, why, tables). Create `ip_visit_categories(id, campus_id, procedure_category_id, is_active TINYINT(1) DEFAULT 1, created_at, created_by, updated_at, updated_by)` with unique `(campus_id, procedure_category_id)` and FKs to campuses, procedure_categories, users.
- [x] `ALTER TABLE ip_service_entries MODIFY COLUMN procedure_id BIGINT UNSIGNED NULL` (the FK stays).
- [x] Rights `IP.VISIT.ACCESS`, `IP.VISIT.VIEW`, `IP.VISIT.ADD`, `IP.VISIT.CANCEL.ADD`, `IP.VISITCAT.MANAGE`; `INSERT IGNORE` grants to SUPER_ADMIN and ADMIN.
- [x] Catalogue: the codes with groups `IP.VISIT` ("Visit entry"), `IP.VISIT.CANCEL` ("Visit cancellation"), `IP.VISITCAT` ("Visit categories").
- [x] `mapEntry`: `procedureId: num(r.procedure_id)` so a direct fee reads as null, not 0.
- [x] After approval run `npm run db:migrate`; check 5 permission rows and that the column is nullable.

### Task 2: Validation and rules

**Files:** Create `src/features/ip-visit/constants/visit-constants.js`, `validations/visit-validation.js`, `rules/visit-rules.js`, `test/visit-validation.test.js`, `test/visit-rules.test.js`.

**Produces:**
- `DIRECT_FEES = { NEW: { value: "NEW", feeType: "CONSULTATION_NEW", name: "Consultation fee (new)" }, REVISIT: { value: "REVISIT", feeType: "CONSULTATION_REVISIT", name: "Consultation fee (revisit)" } }`, `DIRECT_LINE = { code: "CONS", group: "Consulting fees", category: "Consulting fees" }`, `paths = { home: "/ip/visits", patient: (n) => ..., settings: "/settings/ip/visit-categories" }`.
- `visitSchema`: `{ requestId: uuid, directFee: "NEW"|"REVISIT"|null, procedureId: positive int|null, doctorId: positive int (required), performedDate, performedTime, rate: money > 0, discountPercent: 0–100 two decimals|null, discountReason }`. Exactly one of `directFee` / `procedureId`; a discount above 0 needs a reason.
- `visitSummary(lines)` → `[{ doctorId, doctorName, type, count, total }]` over ACTIVE lines, sorted by doctor then type.
- `visitsByDay(lines)` → `[{ date, lines }]` by clinic day, newest first.

- [x] Tests first: both or neither of `directFee` / `procedureId` refused; rate `""`, `"0"` refused; discount without a reason refused; `visitsByDay` splits 23:59 and 00:01 IST; `visitSummary` skips cancelled lines and sums in paise.
- [x] Implement.

### Task 3: Writing a visit (ip-service)

**Files:** Modify `ip-service/services/ipServiceService.js`, `repositories/ipServiceRepository.js`; Create `ip-service/test/ip-service-visit.test.js`.

**Consumes:** `visitSchema`, `DIRECT_FEES`, `DIRECT_LINE`; `performIn`; `feeService.quote`.

**Produces:**
- Repository: `lockAdmission(admissionId, conn)` (`SELECT ... FOR UPDATE`); `findSameDayVisit({ admissionId, doctorId, procedureId /* null = any direct fee */, date }, conn)` (ACTIVE, `performed_at` inside the clinic day, using the `CONVERT_TZ` boundary pattern); `isVisitProcedure(campusId, procedureId, conn)`; `getPatientCategory(admissionId, conn)`.
- `ipServiceService.enterVisit(actor, admissionId, input)` → `{ id, serviceNo, lineId, netAmount }`. Right `IP.VISIT.ADD` (plus `IP.SERVICE.EDIT` for a discount). One transaction: lock admission → check the day → issue `IP_SERVICE` number → header → line (`performIn` for a procedure; for a direct fee an `insertEntry` with the Global-constraint values and its `IP_SERVICE_ENTERED` audit, with `masterAmount` in newValues, null when none is set) → audit `IP_VISIT_ENTERED`.
- `ipServiceService.cancelVisit(actor, entryId, input)` → `{ admissionId }`. Right `IP.VISIT.CANCEL.ADD`; refuses a line that is not a visit line; otherwise the same cancel steps as `cancelEntry` (move the shared steps into one internal function).

- [x] Tests first: authorization for both; non-visit procedure refused "This is not a visit type."; inactive doctor refused; admission lock called before the same-day query; same-day hit → 409 and no number issued; direct fee writes `procedureId: null` and the constant names; no master fee still saves; discount without the right refused; duplicate `requestId` → 409; `cancelVisit` refuses an ordinary service line.
- [x] Implement. `perform`, `enterBatch` and `cancelEntry` behave as before.

### Task 4: The ip-visit feature (reads, setting, actions)

**Files:** Create `ip-visit/repositories/ipVisitRepository.js`, `services/ipVisitService.js`, `actions/ip-visit-actions.js`, `test/ip-visit-service.test.js`.

**Produces:**
- `ipVisitService.byNumber(actor, number)` (`IP.VISIT.VIEW`) → `{ found: false }` or `{ found: true, patient, admission, visitTypes, doctors, fees: { [doctorId]: { NEW, REVISIT } }, days, summary, rights: { add, discount, cancel }, today }`; audits `IP_VISITS_VIEWED` (admission, count). Fees come from `feeRepository.listFees` + `resolveFee` (today, the patient's category); a missing fee is `null`.
- `ipVisitService.categories(actor)` / `setCategory(actor, { categoryId, isActive })` (`IP.VISITCAT.MANAGE`): upsert, category must belong to the campus, audit `IP_VISIT_CATEGORY_CHANGED` in the same transaction.
- Actions `enterVisitAction`, `cancelVisitAction`, `setVisitCategoryAction` (`runAction`, `revalidatePath`).

- [x] Tests first: authorization; blank number; another campus' category refused; fee map with and without a master row; audit written.
- [x] Implement.

### Task 5: Screens and menu

**Files:** Create `ip-visit/components/{visit-form,previous-visits,visit-summary,visit-categories}.jsx`, `pages/{visits-page,visit-categories-page}.js`; routes `(portal)/(ip)/ip/visits/{page,loading}.js` and `settings/ip/visit-categories/{page,loading}.js` (beside the room-types route); Modify `src/constants/nav.js`.

- [x] Nav: Daily Service Entry → **Visit entry** (`IP.VISIT.ACCESS`); IP settings → **Visit categories** (`IP.VISITCAT.MANAGE`).
- [x] `visit-form.jsx`: visit type (the two direct fees first, then visit-category procedures), doctor (default the consultant), date, time, rate (pre-filled from the fee map or the procedure; refilled when type or doctor changes), Disc % and reason (with the right), Save; a new `requestId` per saved form (`newRequestId` from `service-grid.jsx`); `useSubmit` as in `admission-services.jsx`.
- [x] Previous visits grouped by day with cancel (reason dialog); summary table; Print slip link when the user has `IP.SERVICE.PRINT`.
- [x] Reuse `ServiceLookup`; not-found card; loading skeletons; mobile, light and dark, theme tokens only.

### Task 6: Integration test, docs, finish

**Files:** Create `ip-visit/integration/ip-visit.test.js`; Modify `Version.MD`, this plan's checkboxes.

- [x] Integration (written, not run): a procedure visit and a direct fee; same-day refusal, also with two concurrent calls; the midnight edge; cancel then re-enter; the direct fee in the part bill, the IP bill, the discharge summary's service list and the slip; unmarking a category keeps the charge.
- [x] `Version.MD` entry under Unreleased.
- [x] `npm run lint` and `npm run build` pass. Report the test commands.
