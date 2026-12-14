# Plan — Slice 4: Pharmacy module and sale return

Status: **built 2026-12-13; migration 0152 not applied to any database (try on a copy first, `doc/plan/runbook-pharmacy-slice4-migration.md`); tests written, NOT run.** Items marked **(my call)** were decided by the agent, not the user — check them.
Design: `doc/plan/design-purchase-pharmacy-modules.md` (Slice 4). Pattern to copy: the Purchase module (Slices 2–3) and, for screens, the Procedure billing desk (standing rule: all transaction screens follow it).
Execution: subagent-driven, as Slices 2–3. Tests are written, not run until approved. Next free migration: **0152** (confirm: 0149 is absent from the folder, 0150 and 0151 are applied to `chams`).

## Goal
1. A **Pharmacy** module of its own (module picker tile, own sidebar) holding the existing sales desk, moved out of Clinic.
2. **Sale return**: partial, by sale line and quantity, with GST reversed, a **credit note**, stock back into the sale's own pharmacy department, and the money side recorded.
3. Whole-sale cancel and edit keep working, and stay consistent with returns.

## Non-goals
Changing sale pricing, discounts, FEFO or payments; moving the store-map screen, Inventory stock pages or the Clinic pharmacy report out of Clinic (links only); drug-schedule capture; patient-facing documents beyond the shared print layout.

## Decisions (my calls — please check)
- **Routes move.** `/clinic/pharmacy/sales[/id]` becomes `/pharmacy/sales[/id]` in a new `(pharmacy)` route group with its own layout (`requireModuleAccess`). The old URLs get a permanent redirect in `next.config.mjs` (flagged: config change). Hard-coded paths (actions revalidate, `pharmacy-ops.js` `hrefOf`, `sale-document-page.js` back link, `counter-prescription-page.js` link, `nav.js`) are updated.
- **Gate right.** `PHARM.ACCESS` becomes "Open the Pharmacy module" (it already gates the sales page, so existing holders keep access). Migration also grants `PHARM.ACCESS` to any role holding another `PHARM.*` right but not it. `"PHARM."` leaves the Clinic module's `permissionPrefixes` (otherwise a PHARM-only user sees two modules).
- **New rights:** `PHARM.RETURN.ACCESS / VIEW / ADD / PRINT`, granted to SUPER_ADMIN and ADMIN only (as Purchase). Making a refund at the same time still needs `PHARM.REFUND.ADD`.
- **Sidebar:** Sales, Sale returns (list + new). Links to Stock and Reports stay in Clinic (they sit outside the module prefix and would switch the sidebar); recorded as an open point.
- **Returned quantity is derived**, not stored on sale lines: sum over return lines of that sale line. A return is **append-only** (no edit, no delete; a mistake is corrected by a new document) and idempotent via `request_id CHAR(36)` UNIQUE(campus_id, request_id).
- **GST:** the sale stores CGST + SGST only (no IGST), so a return copies CGST/SGST. Credit is **cumulative per sale line** exactly like the purchase return (Slice 3 Ruling 1): each partial return credits `cum(returned) − creditedBefore`, the closing return credits the line's own remainder, so a full return equals the line to the paisa. Odd paisa to SGST. A sale line with no tax columns (sold before 0145) credits no tax. Document total rounded to the rupee with a signed `round_off`.
- **Credit value of a line** = (taxable + tax) pro-rated by quantity, so the bill discount already inside the taxable amount is returned in proportion.
- **Credit note number:** a new series `SALE_CREDIT_NOTE`, prefix `CN`, seeded; the shared `REFUND` ("RF") series stays for cancels and patient refunds.
- **Stock:** back into `pharmacy_sales.department_id` (never the user's current department), via `stockService.restore()` extended with a reason/reference; new ledger source `PHARMACY_SALE_RETURN` (enum change in 0152), movement stays `SALE_RETURN`.
- **Money:** a return can record "refund now" (cash/UPI as the sale desk offers) creating a `pharmacy_refunds` row linked to the return; or leave the amount due to be refunded later through the existing refund action. Needs `pharmacy_refunds.return_id` (nullable FK, 0152). Refund due on a sale = paid − (total − returns credited) − refunded, never below zero.
- **Cancel and edit are blocked once a sale has any return** ("Return the rest instead"): avoids partial restock/credit maths on cancelled-after-return sales. Cheaper and safe; a later slice can lift it.
- **Prescription lines:** a return does NOT reopen "still to dispense" on the prescription (open point).
- **Reports:** the Clinic pharmacy sales report and cash-flow subtract sale returns (no double counting with `pharmacy_refunds`).
- **Return date:** not in the future, not before the sale date; a reason of at least 3 characters is required (as purchase returns).

## Tasks
1. **Migration 0152 + ops verify + numbering + permissions.** Tables `pharmacy_sale_returns` (campus_id, department_id, sale_id, return_no UNIQUE per campus, return_date, reason, taxable/cgst/sgst/round_off/total, request_id, created_*), `pharmacy_sale_return_lines` (return_id, sale_line_id, item_id, batch_id, quantity, taxable, cgst, sgst, line_total, with CHECKs like 0151); `pharmacy_refunds.return_id`; stock_ledger source enum value; `PHARM.RETURN.*` rights; grant `PHARM.ACCESS` to holders of other `PHARM.*`; series entry + seed prefix; `database/ops/verify-pharmacy-returns.sql`; schema integration test; permission catalogue + `PERMISSION_MODULES`. Flag the schema change before applying; try on a COPY first.
2. **Rules + validation + constants:** `rules/sale-return-rules.js` (returnable quantity, cumulative figures, totals; reuse the purchase `return-rules` approach), zod schemas, `paths`.
3. **Stock + repository:** `stockService.restore()` reason/reference; `pharmacySaleReturnRepository` (lock sale row, per-line returned sums `FOR SHARE` after the number is issued, insert, get, list, by request id) — same lock order and replay handling as Slice 3 Ruling 2.
4. **Service + action:** `pharmacySaleReturnService` (formOptions, saleForReturn, save, listRecent, get, document), `savePharmacySaleReturnAction`; extend `pharmacyService.getSale` refund-due maths and guard `cancel`/`edit`/`refund` against returned sales. Unit tests + integration tests (partial then closing return, replay, concurrency, cancel blocked, refund due).
5. **Module shell:** `nav.js` Pharmacy module (+ remove `PHARM.` from Clinic prefixes), route group `(pharmacy)`, move the two sales routes and fix all hard-coded paths, redirect, landing page, loading files; `pharmacy-module.test.js`, update `clinic-module.test.js`, `permission-catalogue.test.js`, `pharmacy-service.test.js` paths.
6. **Return screens** on the billing-desk layout: pick a sale (by number / patient, last 12 months), return grid with live totals from the same rules, confirm dialog, `done` guard, optional "refund now"; list, view, print (credit note, no IGST columns). Component tests and `e2e/pharmacy-return.spec.js`.
7. **Reports:** `reportRepository` pharmacy rows and cash-flow net of returns; tests.
8. **Docs and verification:** runbook `doc/plan/runbook-pharmacy-slice4-migration.md`, `Version.MD`, `open-questions.md`, design doc status line, this checklist, `npm run lint` and `npm run build`.

## Open points (not decided — do not guess)
- Whether a return may reopen "still to dispense" on a prescription.
- Whether credit notes should use the shared REFUND series or their own (plan: own `CN`).
- Whether cancel/edit after a partial return should be allowed (plan: blocked).
- Whether the Pharmacy sidebar should carry Stock and Reports links.
- Return window (how old a sale may be) and whether expired/damaged returns go back to saleable stock or to a quarantine/write-off (plan: back to the batch, as the design says; expired batches stay unsellable).
- Credit note print layout until the business supplies one.

## Checklist
- [x] Task 1 — Migration 0152, series, permissions
- [x] Task 2 — Rules, validation, constants
- [x] Task 3 — Stock service change and repository
- [x] Task 4 — Service, action, cancel/edit/refund guards
- [x] Task 5 — Module shell, route move, redirects
- [x] Task 6 — Return screens
- [x] Task 7 — Reports
- [x] Task 8 — Docs, release notes, lint and build

## Tests added (written, NOT run)
- `npm test`: `src/features/pharmacy/test/` (`sale-return-rules`, `sale-return-validation`, `sale-return-repository`, `pharmacy-sale-return-service`, `sale-return-screen`, `sale-return-list`, changed `pharmacy-service`), `src/constants/test/pharmacy-module.test.js`, `src/constants/test/pharmacy-return-permissions.test.js` (+ changed module / catalogue tests), `src/features/inventory/test/stock-sale-service.test.js`, `src/features/report/test/report-service.test.js`.
- `npm run test:integration`: `src/features/pharmacy/integration/{pharmacy-return-schema,pharmacy-sale-return}.test.js`, `src/features/report/integration/pharmacy-report-returns.test.js` (need 0152 in `chams_test`).
- `npm run test:e2e`: `e2e/pharmacy-return.spec.js`.
- Verification: `npm run lint` and `npm run build` (see `.superpowers/sdd/plan-pharmacy-slice4-module-and-sale-return/task-8-report.md`).
