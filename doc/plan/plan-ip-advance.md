# IP advance — Implementation Plan

> For agentic workers: execute task by task. Tick the boxes as you go. Project rules override skill ceremony: the user commits manually, and
> **unit / integration / e2e tests are written but not run until the user approves** (`CLAUDE.md`). Run only `npm run lint` and `npm run build` before finishing.

**Goal:** a dedicated IP advance screen: find an admitted patient by IP no or UHID, take one advance split across cash, cheque / DD / bank transfer and card, print it, cancel it.

**Architecture:** new feature `src/features/ip-advance/` owns the table `ip_advances` and the screen. The ledger stays owned by `ipBillService`: the advance feature calls two new methods of it inside its own transaction. Each paying mode is one `ADVANCE` entry of the existing ledger linked to the header, so the account maths, refunds, final bill and reports are unchanged.

**Tech stack:** Next.js 16 JS, MySQL 8 (`mysql2`), zod, RHF-free controlled form (like Service entry), shadcn, vitest.

**Spec:** `doc/plan/design-ip-advance.md` (approved 2026-12-06). Migration number **0133**.

## Global constraints

- Layering: action → service (permission, zod, rules, one `withTransaction`, audit in the same transaction) → repository (SQL only). Money is `DECIMAL`, worked out in paise on the server; the total is never taken from the form.
- The number comes from `numberingService.issue(conn, { campusId, documentType: "IP_ADVANCE" })` inside the transaction; prefix `AD`, width 6, changeable in the Numbering master.
- **An advance is blocked as soon as the admission has a discharge entry** (an `ip_discharges` row that is not CANCELLED). Only an `ADMITTED` admission can take one.
- Card data kept: last 4 digits, approval / receipt number, swiping machine. **Never** store or accept the full card number, expiry or name on card.
- Cancel needs a reason, cancels the header and all its entries together, and is refused when any of its money was refunded or adjusted (the existing `cancelBreaksLedger` rule). An advance is never edited.
- The ledger modes become `CASH, UPI, CARD` plus `CHQ, DD, TRF`. `PAYMENT_MODES` (used by the IP billing dialog and the OP visit) is **not** changed; display uses a new `LEDGER_MODES`.
- The old "Advance" choice of the IP billing dialog stays.
- Never run the app or tests on your own; do not `git add` / commit.

## Review focus (each has a test in its task)

1. A second Save by a double click never takes two advances — Task 3.
2. An advance is refused once a discharge entry exists, and allowed again after that discharge entry is cancelled — Task 3 / 6.
3. Cancelling an advance whose money was refunded is refused and changes nothing — Task 3 / 6.
4. A mode with no amount writes no entry; the total is the sum of the entries — Task 3.
5. No card number, expiry or cardholder name is accepted: unknown fields are not stored — Task 2.

---

### Task 1: Migration 0133, numbering series, rights

**Files:** Create `database/migrations/0133_ip_advances.sql`; Modify `src/features/numbering-series/constants/numbering-series.js`, `database/seeds/numbering-prefixes.js`, `src/constants/permission-catalogue.js`.

**Produces:** table `ip_advances`; columns on `ip_account_entries`; series `IP_ADVANCE`; rights `IP.ADVANCE.*`.

- [x] Header comment in the style of 0126 (what, why, tables, rights).
- [x] `ip_advances(id, campus_id, admission_id, advance_no VARCHAR(20), advance_date DATE, description VARCHAR(150), total DECIMAL(12,2), request_id CHAR(36) NULL, status VARCHAR(10) DEFAULT 'ACTIVE', cancelled_at, cancelled_by, cancel_reason, created_at, created_by)`; unique `(campus_id, advance_no)` and `(campus_id, request_id)` (the double-submit guard); FKs to campuses, admissions, users; `CHECK (total > 0)`; index `(admission_id, created_at)`.
- [x] `ALTER TABLE ip_account_entries` add `advance_id BIGINT UNSIGNED NULL` (FK), `instrument_type VARCHAR(8) NULL` (CHEQUE, DD, TRANSFER), `bank VARCHAR(80) NULL`, `instrument_date DATE NULL`, `card_last4 CHAR(4) NULL`, `machine VARCHAR(40) NULL`; widen nothing (`mode` is VARCHAR(4): `CHQ`, `DD`, `TRF` fit).
- [x] Insert permissions `IP.ADVANCE.ACCESS / VIEW / ADD / PRINT / CANCEL.ADD` and grant them to SUPER_ADMIN and ADMIN.
- [x] `numbering-series.js`: `IP_ADVANCE { title: "IP advance number", defaultPrefix: "AD", width: 6, live: true }`; add `["IP_ADVANCE", "AD"]` to `DEFAULT_PREFIXES`.
- [x] Catalogue: the five codes, and a group `IP.ADVANCE` ("IP advance") plus `IP.ADVANCE.CANCEL` ("IP advance cancellation") beside `IP.BILL.CANCEL`.
- [x] After approval run `npm run db:migrate` and `npm run db:seed` (the seed adds the prefix to existing campuses); check one `numbering_prefixes` row `IP_ADVANCE`.

### Task 2: Validation and constants

**Files:** Create `src/features/ip-advance/validations/ip-advance-validation.js`, `src/features/ip-advance/constants/ip-advance-constants.js`, `test/ip-advance-validation.test.js`; Modify `src/features/ip-bill/constants/ip-bill-constants.js`.

**Produces:** `advanceSchema`, `cancelAdvanceSchema`; `INSTRUMENT_TYPES = [{ value: "CHEQUE", mode: "CHQ", label: "Cheque" }, { value: "DD", mode: "DD", label: "Demand draft" }, { value: "TRANSFER", mode: "TRF", label: "Bank transfer" }]`; `LEDGER_MODES` (the three old modes plus `CHQ`, `DD`, `TRF` with labels) exported from `ip-bill-constants.js`; `paths = { home: "/ip/advances", patient: (n) => ..., receipt: (admissionId, advanceId) => ... }`.

- [x] Tests first: `advanceSchema` parses `{ cash, instrument: { type, amount, reference, bank, date }, card: { amount, approvalNo, last4, machine }, description }` (strings from a form); a block with amount 0 or blank is dropped; at least one amount above 0 is required; instrument needs type, reference and bank when its amount is above 0; card needs the approval no when its amount is above 0; `last4` is exactly 4 digits when given; money must be 2-decimal text; description defaults to "Amount received towards advance"; **an extra `cardNumber` / `expiry` / `nameOnCard` key is removed** (review focus 5).
- [x] Implement with zod (`.strip()` default) reusing `normalizeAmount`.

### Task 3: Repository and service (`ip-advance`) and the ledger methods

**Files:** Create `repositories/ipAdvanceRepository.js`, `services/ipAdvanceService.js`, `actions/ip-advance-actions.js`, `test/ip-advance-service.test.js`; Modify `src/features/ip-bill/services/ipBillService.js`, `repositories/ipBillRepository.js`, `test/ip-bill-service.test.js`.

**Consumes:** Task 1 tables, Task 2 schemas.

**Produces:**
- `ipBillService.addAdvanceEntries(actor, conn, admission, advanceId, lines)` — `lines: [{ mode, amount, reference, bank, instrumentType, instrumentDate, cardLast4, machine }]`; writes one `ADVANCE` entry per line with the advance's document number, returns `[ids]`; audit `IP_MONEY_RECEIVED` per entry. No permission check of its own: the caller has checked.
- `ipBillService.cancelAdvanceEntries(actor, conn, admission, advanceId, reason)` — cancels every ACTIVE entry of the advance; refuses (`IP_ENTRY_IN_USE`, 409) when `cancelBreaksLedger` says so; returns the count.
- `ipAdvanceRepository`: `insertAdvance`, `getAdvance(id, conn)`, `lockAdvance`, `listForAdmission(admissionId, conn)` (header + its entries), `cancelAdvance(id, { userId, reason }, conn)`, `findStandingByNumber(campusId, number, conn)` (IP no or UHID, ADMITTED only), `hasLiveDischarge(admissionId, conn)` (`ip_discharges.status <> 'CANCELLED'`).
- `ipAdvanceService`: `byNumber(actor, rawNumber)` (right `IP.ADVANCE.VIEW`; returns `{ found, patient panel, advances, account summary, canTake }`; reading is audited like the bill read), `take(actor, admissionId, input)` (right `IP.ADVANCE.ADD`), `cancel(actor, advanceId, input)` (right `IP.ADVANCE.CANCEL.ADD`), `receipt(actor, advanceId)` (right `IP.ADVANCE.PRINT`).

- [x] Tests first: authorization cases for each service method; `take` writes the header, one entry per paying mode and the audit inside one transaction and returns `{ id, advanceNo }`; a mode with no amount writes no entry (review focus 4); refused when not ADMITTED and when a discharge entry exists (review focus 2); `cancel` calls `cancelAdvanceEntries` and the header update together; refused when the ledger rule refuses (review focus 3); `byNumber` finds by IP no and UHID, trims and upper-cases, returns `{ found: false }` for none; the double-click case: the second `take` with the same client token is refused (below).
- [x] Double submit (review focus 1): the form sends a `requestId` (UUID made when the form opens and renewed after a save), stored in `ip_advances.request_id`; the unique index turns a repeat into a 409 "This advance was already saved."
- [x] Implement: `take` locks the admission through the same `changeAccount` pattern (export a small `withLockedAccount` helper from `ipBillService` for the advance service, or give `ipBillService` a method that takes a callback — keep one lock owner), takes the number, inserts the header, then calls `addAdvanceEntries`.
- [x] `cancel` records the reason, calls `cancelAdvanceEntries`, then `cancelAdvance`; audit `IP_ADVANCE_CANCELLED`. `take` audits `IP_ADVANCE_TAKEN` with the number and total (no card data).

### Task 4: The IP advance screen

**Files:** Create `components/advance-form.jsx`, `components/advance-list.jsx`, `pages/advances-page.js`; routes `src/app/(portal)/(ip)/ip/advances/page.js` and `loading.js`; Modify `src/constants/nav.js`.

**Consumes:** `ipAdvanceService.byNumber`, `take`, `cancel`.

- [x] Nav: Billing group gains `IP advance` `/ip/advances` (`IP.ADVANCE.ACCESS`), first in the group; add `"IP.ADVANCE."` to the IP module `permissionPrefixes` if the IP module lists them.
- [x] Page: search box (IP no or UHID, like Service entry's lookup); not found message; patient panel (name, gender, age, address, mobile, UHID, IP no, bed, consultant, advances so far, outstanding / credit); the form below; the admission's advances below the form.
- [x] Form (controlled state, shadcn `Field`): Total (read-only, summed live), Cash; Cheque / DD / Transfer block (type select, amount, reference no, bank, instrument date); Card block (amount, approval / receipt no, last 4 digits, swiping machine); Description (default text); Save and Clear. Client checks mirror the schema; the server decides. Save is disabled while pending and after a success until Clear; a new `requestId` per form.
- [x] If `canTake` is false (discharge entry exists) the form is replaced by the reason ("A discharge entry exists, so no advance can be taken").
- [x] List: advance no, date, total, modes, status, taken by; Print (link to the receipt page) and Cancel (reason dialog) with the rights.
- [x] Mobile width works (blocks stack); light and dark; `loading.js` skeleton.

> Ruling (Task 4): the search box reuses `ServiceLookup` of Service entry (same behaviour, `?patient=`), so there is no `advance-lookup.jsx`; cost if wrong: none.

### Task 5: Receipt print and ledger display

**Files:** Create `pages/advance-receipt-page.js`, route `src/app/(portal)/(ip)/ip/advances/[id]/receipt/page.js`; Modify `ip-bill/components/admission-bill.jsx`, `ip-bill/pages/bill-receipt-page.js`.

- [x] Receipt page with `PrintSheet`: advance no, date, patient, UHID, IP no, one row per mode (Cash, Cheque 123 · Bank · date, Card ····1234 · approval no · machine), total, description, taken by, "Cancelled" mark when cancelled. Needs `IP.ADVANCE.PRINT`.
- [x] `admission-bill.jsx` and `bill-receipt-page.js` show the label of every mode through `LEDGER_MODES` and the instrument details when an entry has them. The billing dialog keeps `PAYMENT_MODES`.

### Task 6: Integration test, docs, finish

**Files:** Create `src/features/ip-advance/integration/advance.test.js`; Modify `Version.MD`, this plan's checkboxes.

- [x] Integration (MySQL `chams_test`, written, not run): a split advance writes one header and the right entries, and the IP account's received total equals the advance total; the number is taken from the `AD` series; an advance after a discharge entry is refused and allowed again once that entry is cancelled; cancelling after a refund of the advance is refused and leaves everything as it was; cancelling otherwise cancels all entries and the account returns to what it was; a double submit with the same `requestId` takes one advance.
- [x] `Version.MD` entry under Unreleased (Keep a Changelog).
- [x] `npm run lint` and `npm run build` must pass. Report the test commands.

## Self-review

- Spec coverage: split tender and header (T1–T3), screen (T4), numbering and rights (T1), print and display (T5), discharge-entry block and cancel rule (T3, T6). Non-goals untouched.
- Interfaces: `LEDGER_MODES`, `INSTRUMENT_TYPES` (T2) are used in T3, T4, T5; `addAdvanceEntries` / `cancelAdvanceEntries` (T3) are the only ledger writes of the advance feature.
- Ruling: the double-click guard is a client `requestId` with a unique index (added to the migration), because the number alone cannot detect a repeat; cost if wrong: one more nullable column.
