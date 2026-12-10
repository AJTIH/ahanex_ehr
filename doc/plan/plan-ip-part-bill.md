# IP part bill — Implementation Plan

> For agentic workers: execute task by task. Tick the boxes as you go. Project rules override skill ceremony: the user commits manually, and
> **unit / integration / e2e tests are written but not run until the user approves** (`CLAUDE.md`). Run only `npm run lint` and `npm run build` before finishing.

**Goal:** a read-only Part bill screen: for an admitted patient, the charges from admission through a chosen date, by procedure category, with the money received up to that date and the amount payable; printable; no number, no saved bill, no payment.

**Architecture:** new feature `src/features/ip-part-bill/`. A repository of read-only queries over the charge tables and the ledger, a pure rule that turns those rows into the part bill figures, and a service that checks the right, the discharge block and the date. No table is written except the audit log. The only database change is the rights (migration 0134).

**Tech stack:** Next.js 16 JS, MySQL 8 (`mysql2`), zod, shadcn, vitest.

**Spec:** `doc/plan/design-ip-part-bill.md` (approved 2026-12-06).

## Global constraints

- Layering: page → service (permission, validation, rules, audit) → repository (SQL only). The service writes only audit rows (`auditService.recordSafe`).
- The up-to date is a **clinic date** (Asia/Kolkata): through the end of that day. Default today; not in the future; not before the admission day; a bad or missing date falls back to today. A past date is allowed.
- Only lines that stand now are counted. A cancelled line is never counted, even for a past date.
- The patient must be ADMITTED and have **no discharge entry** (an `ip_discharges` row that is not CANCELLED); otherwise the screen refuses with "A discharge entry exists, so a part bill cannot be made. Use discharge billing."
- Money is summed in paise; the money rules are the IP account's (`computeAccount` of `ip-bill/rules/bill-account-rules.js`), so with the date set to today the figures equal the IP billing page.
- Categories with the same name from different sources are merged into one row (case-insensitive); the first name seen is shown.
- Time boundary in SQL, as the IP reports do: `column < CONVERT_TZ(DATE_ADD(?, INTERVAL 1 DAY), '+05:30', '+00:00')` with the up-to date as the parameter; room rent compares its DATE column `<= ?`.
- Expanded lines are bounded: at most 1000 per source; the totals are computed over every line in SQL.
- The advance desk is unchanged: it always opens empty (no amount is passed).
- Never run the app or tests on your own; do not `git add` / commit.

## Review focus (each has a test in its task)

1. The figures for a past date count nothing dated after that day, and a line dated the last second of the day is counted — Task 2 / 3.
2. A cancelled line and a returned medicine quantity are not counted — Task 2 / 3.
3. With the date set to today, net, received and payable equal the IP account's — Task 2 / 5.
4. A discharge entry (not a cancelled one) refuses the part bill; a cancelled one lets it through — Task 3 / 5.
5. A date before the admission day or in the future falls back to a valid date and never shows other days' data — Task 2.

---

### Task 1: Rights (migration 0134) and the catalogue

**Files:** Create `database/migrations/0134_ip_part_bill_rights.sql`; Modify `src/constants/permission-catalogue.js`.

- [x] Header comment (what, why: the part bill reads existing tables, so only rights are inserted; no table changes).
- [x] Insert `IP.PARTBILL.ACCESS` (open the Part bill page), `IP.PARTBILL.VIEW` (see the charges of an admitted patient up to a date; every read is audited), `IP.PARTBILL.PRINT` (print the part bill); grant them to SUPER_ADMIN and ADMIN with `INSERT IGNORE`.
- [x] Catalogue: the three codes and a group `IP.PARTBILL` ("Part bill") beside `IP.ADVANCE`.
- [x] After approval run `npm run db:migrate`; check 3 permission rows.

### Task 2: Pure rules and validation

**Files:** Create `src/features/ip-part-bill/rules/part-bill-rules.js`, `validations/part-bill-validation.js`, `constants/part-bill-constants.js`, `test/part-bill-rules.test.js`, `test/part-bill-validation.test.js`.

**Produces:**
- `resolveUpTo({ requested, today, admittedOn })` → `"YYYY-MM-DD"`: the requested date when it is a valid date between `admittedOn` and `today`; otherwise `today` (review focus 5).
- `buildPartBill({ sources, entries })` → `{ categories: [{ category, gross, discount, net, lines: [{ date, description, amount }] }], totals: { gross, discount, net }, account }` where `sources` is `[{ source, category, gross, discount, net, lines }]` rows (Task 3 supplies them) merged by category name, sorted by name, and `account` is `computeAccount(categories, entries)` (`netPayable`, `received`, `balance`, `refundable`) with `payable` (balance when owed) and `credit` (when the patient has paid more) added as money text.
- `upToSchema` (zod): `{ upTo: optional "YYYY-MM-DD" text }` that never throws on a bad value (`.catch(undefined)`).
- `paths = { home: "/ip/part-bill", patient: (n, upTo) => ..., print: (admissionId, upTo) => ... }`.

- [x] Tests first: `resolveUpTo` for a valid past date, today, tomorrow (falls back), a date before admission (falls back), a blank / garbage value; `buildPartBill` merges the same category name from two sources (case-insensitive), sorts, totals in paise, computes payable and credit, and with advances above the net shows a credit and no payable; a source with no lines still totals; money never turns into a float (use values like `0.10 + 0.20`).
- [x] Implement.

### Task 3: Repository and service

**Files:** Create `repositories/ipPartBillRepository.js`, `services/ipPartBillService.js`, `test/ip-part-bill-service.test.js`.

**Consumes:** Task 2 (`resolveUpTo`, `buildPartBill`, `upToSchema`), `ip-advance` repository's `findStandingByNumber` and `hasLiveDischarge` (read-only queries; import them, do not copy), `todayInClinic`.

**Produces:**
- `ipPartBillRepository.listSources(admissionId, upTo, conn)` → rows for `buildPartBill`: room rent by head (`COALESCE(procedure_categories.name, 'Room rent')`, `charge_date <= upTo`, ACTIVE), services by `category_name` (`performed_at` before the end of the day, ACTIVE), investigations by the procedure category of the test (collected / resulted / approved, `collected_at` before the end of the day, `rate`), medicines as "Pharmacy" (`issued_at` before the end of the day, quantity less returns made before the end of the day, at `rate`); each with its lines (date, description, amount), 1000 at most per source.
- `ipPartBillRepository.listEntriesUpTo(admissionId, upTo, conn)` → ACTIVE ledger entries created before the end of the day as `{ id, entryType, amount, status }`.
- `ipPartBillService.forPatient(actor, rawNumber, rawUpTo)` — right `IP.PARTBILL.VIEW`; returns `{ found: false }`, or `{ found: true, patient, upTo, admittedOn, partBill, blockedBy, rights }`. When a discharge entry exists it returns `blockedBy` (the message) and no figures. Audits `IP_PART_BILL_VIEWED` (admission, up-to date, net, payable; no lines).
- `ipPartBillService.forPrint(actor, admissionId, rawUpTo)` — right `IP.PARTBILL.PRINT`; the same figures for the print page; throws 404 for another campus' admission and 409 (`IP_PART_BILL_DISCHARGING`) when a discharge entry exists; audits `IP_PART_BILL_PRINTED`.

- [x] Tests first (repository mocked): authorization cases for both methods; a number that finds nobody returns `{ found: false }`; the up-to date is resolved with the admission day and today (a future date falls back); `blockedBy` is set and no query for lines runs when a discharge entry exists, and not set when it does not; the audit is written once per call and holds no line detail; `forPrint` refuses another campus and a discharging admission.
- [x] Implement. The admission day is the clinic date of `admittedAt`.
- [x] Repository edge tests belong to Task 5 (real MySQL).

### Task 4: The screen, the print page and the menu

**Files:** Create `components/part-bill-view.jsx`, `pages/part-bill-page.js`, `pages/part-bill-print-page.js`, `components/up-to-date.jsx`; routes `src/app/(portal)/(ip)/ip/part-bill/page.js`, `loading.js`, `print/[id]/page.js`; Modify `src/constants/nav.js`.

- [x] Nav: Billing group gains **Part bill** `/ip/part-bill` (`IP.PARTBILL.ACCESS`) after IP advance; remove "Part billing" from the IP `soon` list.
- [x] Page: the lookup of Service entry (`ServiceLookup`), then the patient strip (name, age / gender, UHID, IP no., bed, consultant, admitted on) and the **Up to** date field (`up-to-date.jsx`, a client date input `min` the admission day, `max` today, that sets `?upTo=`); a not-found card; the refusal card when `blockedBy`.
- [x] `part-bill-view.jsx`: the category table (Category, Gross, Discount, Net; each row expands to its lines: date, description, amount) with a total row; below it the money block (net charges, account discount, money received up to the date, **Patient payable** or **Credit**); buttons **Print part bill** (needs the print right) and **Take advance** (needs `IP.ADVANCE.ADD`; links to `/ip/advances?patient=<IP no>`, nothing else in the link).
- [x] Print page (`PrintSheet`, title "Part bill — not a numbered bill", date text "up to dd/mm/yyyy · printed <time>", patient facts, the category table, the money block); back goes to the screen with the same patient and date.
- [x] Mobile width, light and dark; `loading.js` skeleton; no hard-coded colours.

### Task 5: Integration test, docs, finish

**Files:** Create `src/features/ip-part-bill/integration/part-bill.test.js`; Modify `Version.MD`, this plan's checkboxes.

- [x] Integration (MySQL `chams_test`, written, not run): an admission with room rent by two heads (use the room type fixtures), a service entry, a collected investigation, a medicine issue with a return, and an advance: the categories and totals are right; a past date counts only what is dated through that day (use lines dated across the boundary, including the last second of the day, review focus 1); a cancelled service line and the returned quantity are not counted (focus 2); with today's date net, received and payable equal `ipBillService` for the same admission (focus 3); a discharge entry refuses and a cancelled one allows (focus 4); a future or pre-admission date falls back (focus 5); the screen's read writes only audit rows (row counts of the charge tables and the ledger unchanged).
- [x] `Version.MD` entry under Unreleased.
- [x] `npm run lint` and `npm run build` must pass. Report the test commands.

## Self-review

- Spec coverage: calculation by category and date (T2, T3), money block and payable (T2), screen, expand, print, take-advance link (T4), discharge block (T3), rights (T1), no number and no table (whole plan). Non-goals untouched.
- Interfaces: `buildPartBill` / `resolveUpTo` (T2) are called by the service (T3); `findStandingByNumber` and `hasLiveDischarge` come from step 2's repository.
- Ruling: categories with the same name from different sources merge into one row, as the IP billing page already merges a test group with a service group of the same name; cost if wrong: two rows would show instead of one.
