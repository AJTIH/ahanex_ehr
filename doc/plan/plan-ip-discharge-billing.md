# IP discharge billing — Implementation Plan

> For agentic workers: use superpowers:executing-plans; execute task by task and tick the boxes. Project rules override skill ceremony: the user commits manually, and
> **unit / integration / e2e tests are written but not run until the user approves** (`CLAUDE.md`). Run only `npm run lint` and `npm run build` before finishing.

**Goal:** a Discharge billing screen that, once the discharge entry exists, shows the stay by procedure category and settles it (discount, held deposit, payment, numbered final bill) in one save.

**Architecture:** new feature `src/features/ip-discharge-bill/` (screen, rights, discharge check) calling `ipBillService` (the only writer of ledger and bills) and `roomRentService` in one transaction; categories read with the part bill's `listSources` / `buildPartBill`.

**Tech stack:** Next.js 16 JS, MySQL 8 (`mysql2`), zod, shadcn, vitest.

**Spec:** `doc/plan/design-ip-discharge-billing.md` (approved 2026-12-08). The IP billing page is not locked or changed.

## Global constraints

- Layering: page / action → service (permission, validation, rules, transaction + audit) → repository (SQL only).
- Money in paise (`toPaise` / `fromPaise` of `bill-account-rules.js`); never a float in the database.
- Opens with a live discharge entry (not CANCELLED). ADMITTED + live = figures and Save; DISCHARGED = read-only; ADMITTED without = "Make the discharge entry first."
- Order inside Save: lock admission → check discharge (not COMPLETED) → finish room rent → compare `expectedNet` → discount → deposit → payment → final bill. All or nothing.
- Rights: page `IP.DISCHARGEBILL.ACCESS`, figures `IP.DISCHARGEBILL.VIEW`, save `IP.DISCHARGE.BILLING.ADD`, payment or deposit also `IP.BILL.ADD`, discount also `IP.BILL.DISCOUNT.ADD`, print `IP.BILL.PRINT`.
- Every FINAL bill stores one line per procedure category with gross, discount, net; INTERIM bills are unchanged.
- No browser, no tests run, no `git add` / commit.

## Review focus (each has a test)

1. The category totals equal the account (gross and net) for a stay with room rent, services, a direct consultation fee, an investigation and a medicine with a return — Task 2 / 5.
2. A refused payment (more than owed) leaves no discount, no deposit adjustment and no bill — Task 3 / 5.
3. A charge added after the screen was loaded refuses the save — Task 3 / 5.
4. A double click makes one bill and one payment — Task 3 / 5.
5. A cancelled discharge entry closes the screen again; an advance above the charges shows a credit and takes no payment — Task 3 / 5.

---

### Task 1: Migration 0137 and rights

**Files:** Create `database/migrations/0137_ip_discharge_billing.sql`; Modify `src/constants/permission-catalogue.js`.

- [x] Header comment. `ip_interim_bill_lines`: add `gross_amount`, `discount_amount` `DECIMAL(12,2) NULL`; `MODIFY category VARCHAR(150) NOT NULL`.
- [x] `ip_interim_bills`: add `request_id CHAR(36) NULL`; unique `(campus_id, request_id)`.
- [x] Rights `IP.DISCHARGEBILL.ACCESS` (open the page), `IP.DISCHARGEBILL.VIEW` (see the discharge bill of a patient; audited); `INSERT IGNORE` grants to SUPER_ADMIN, ADMIN. Catalogue codes and group `IP.DISCHARGEBILL` ("Discharge billing").
- [x] After approval run `npm run db:migrate`; check the columns and 2 rights.

### Task 2: Final bills by procedure category (ip-bill)

**Files:** Modify `ip-bill/services/ipBillService.js`, `repositories/ipBillRepository.js`, `pages/bill-statement-page.js`, `test/ip-bill-service.test.js`.

**Produces:**
- `insertBill` takes `requestId = null`; `insertBillLine` takes `grossAmount = null`, `discountAmount = null`; `getBill` returns them per line.
- `ipBillService.finalBillInTransaction(actor, conn, admissionId, { requestId = null } = {})`: lines come from `listSources(admissionId, todayInClinic(), conn)` merged by `buildPartBill`. If the merged gross or net differs from the account's, refuse `IP_BILL_MISMATCH` (409). Line: category, description = category, amount = net, gross, discount.
- Statement page: shows Gross and Discount columns when the lines carry them.

- [x] Tests first: a FINAL bill writes category lines with gross / discount / net; a mismatch refuses and inserts no bill; INTERIM lines unchanged.
- [x] Implement. `ip-discharge` calls need no change.

### Task 3: Settling (ip-bill and the new service)

**Files:** Modify `ip-bill/services/ipBillService.js`; Create `ip-discharge-bill/validations/discharge-bill-validation.js`, `services/ipDischargeBillService.js`, `repositories/ipDischargeBillRepository.js`, `actions/ip-discharge-bill-actions.js`, `constants/discharge-bill-constants.js`, tests.

**Produces:**
- `ipBillService.discountIn(actor, state, data)`, `adjustDepositIn(actor, state, data)`, `receivePaymentIn(actor, state, data)` where `state` = `{ conn, admission, account }`: the bodies of today's `discount`, `adjustDeposit` and the PAYMENT path of `receive`, which now call them (behaviour unchanged). Each is followed by a fresh `accountInTransaction` before the next.
- `settleSchema`: `{ requestId: uuid, expectedNet: money ≥ 0, discount: { amount, reason } | null, useDeposit: amount | null, payment: { amount, mode in PAYMENT_MODES, reference } | null }` (amounts above 0; a mode that needs a reference needs one).
- `ipDischargeBillRepository.findByNumber(campusId, number)`: the patient's newest admission with that IP no or UHID, status ADMITTED or DISCHARGED.
- `ipDischargeBillService.byNumber(actor, number)` → `{ found: false }` or `{ found: true, state: "NO_ENTRY" | "OPEN" | "CLOSED", patient, discharge, categories, totals, account, bills, rights }` (no figures for NO_ENTRY); audits `IP_DISCHARGE_BILL_VIEWED`.
- `ipDischargeBillService.save(actor, admissionId, input)` → `{ billId, billNo, receiptEntryId, balance }`; a duplicate `requestId` → 409 "already saved".
- Action `saveDischargeBillAction` (`runAction`, revalidate the screen, IP billing and the discharge page).

- [x] Tests first: rights, including payment without `IP.BILL.ADD` and discount without its right (nothing written); no live entry or COMPLETED refused; changed net → 409 `IP_CHARGES_CHANGED` before any entry; order of the calls; payment above the balance; duplicate request; the three `…In` methods keep the existing refusals.
- [x] Implement.

### Task 4: Screen, print and menu

**Files:** Create `ip-discharge-bill/components/{discharge-bill-view,settle-form}.jsx`, `pages/discharge-bill-page.js`, route `(portal)/(ip)/ip/discharge-billing/{page,loading}.js`; Modify `src/constants/nav.js`.

- [x] Nav: Billing → **Discharge billing** (`IP.DISCHARGEBILL.ACCESS`); remove it from `soon`.
- [x] `ServiceLookup`, patient and discharge header, category table with expandable lines and totals, `MoneyBlock` (from the part bill view) plus deposit held.
- [x] `settle-form.jsx`: discount and reason, use deposit (only when held), payment with mode and reference, "remaining after save"; `newRequestId`; `expectedNet` = the net on screen.
- [x] After save: bill number, **Print bill** (statement page), **Print receipt** (receipt page); list of saved final bills; a link to IP billing when a credit remains.
- [x] Mobile, light and dark, theme tokens only.

### Task 5: Integration test, docs, finish

**Files:** Create `ip-discharge-bill/integration/discharge-bill.test.js`; Modify `Version.MD`, this plan's checkboxes.

- [x] Integration (written, not run): the five review-focus cases; after a full settlement the billing clearance and completion succeed and the screen is CLOSED; a final bill made from Discharge entry has the same category lines.
- [x] `Version.MD` entry under Unreleased.
- [x] `npm run lint` and `npm run build` pass. Report the test commands.
