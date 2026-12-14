# Purchase & Pharmacy — Slice 1: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every stock location a department (Is store / Is pharmacy), hold all stock per department and batch in one table with one ledger, pin modules to departments with a store map, and add the GST/supplier/item masters the later slices need — with no change in what pharmacy, IP medicines and the receipt screen do today.

**Architecture:** `department_stock (department_id, batch_id)` becomes the only holder of quantity; `stock_batches` keeps batch identity only. `stockService` stays the single owner and keeps its method names, but every method becomes department-aware. A `store_module_map` resolves "which department does this module draw from"; the migration maps PHARMACY, IP_MEDICINES and PURCHASE to a per-campus **Main store** department that receives all existing stock, so behaviour is unchanged on day one.

**Tech Stack:** Next.js 16 (JS only), MySQL 8 (`mysql2/promise`, no ORM), zod, React Hook Form, shadcn/ui, vitest. No new packages.

**Spec:** `doc/plan/design-purchase-pharmacy-modules.md` (approved 2026-12-12), Slice 1.

## Global Constraints

- Layering Controller → Service → Repository; multi-step writes in `withTransaction()`; audit row in the same transaction; authorization in the service (CLAUDE.md rules 3–6).
- Quantity changes only together with a `stock_ledger` row, in one transaction; ledger and posted documents are append-only; no negative stock. (CLAUDE.md rules 6–7; migration 0094 header.)
- Money `DECIMAL`; document numbers from `document_sequences`; lists bounded with `LIMIT`; no hard-coded hex colours; shadcn components; `Emp No` rules irrelevant here.
- Existing applied migrations are never edited; new files continue at `0146`. Follow `doc/database/migration-standard.md`.
- Masters follow `.claude/skills/master-crud-pattern` (form, table, row actions, info dialog, notify, loading.js, `MasterInfoDialog`, `SavingOverlay`).
- **Tests are written, not run** until the user approves (CLAUDE.md). **No `git add`/`git commit`** unless the user asks. No browser, no Playwright.
- Before finishing: `npm run lint`, `npm run build`, tick this checklist, add the release to `Version.MD` (Keep a Changelog heading `## [x.y.z] … (build N)`).
- **Do not run `npm run db:migrate` against the real database until Task 9's checks have passed on a copy** and the user says so. Tasks 1–8 ship as one release together with the migrations.
- GST slabs: the existing check `gst_rate <= 28` (migration 0145) must be relaxed; rates come from the new master, never from code.

## Review Focus

1. A batch held in two stores with different quantities: a pharmacy sale must see and reduce only the pharmacy store's quantity. (Task 4, Task 5)
2. A campus with no organization (cannot place the Main store department) or an existing department already coded `MAIN`: the migration must stop with a clear message or reuse it, never half-apply. (Task 2)
3. Per batch and per department, `SUM(stock_ledger.quantity)` equals `department_stock.qty_on_hand` after the migration; and total per batch equals the old `stock_batches.qty_on_hand` plus old department quantities already moved. (Task 9)
4. A store with stock cannot be switched off as a store, un-flagged as pharmacy while mapped, or deactivated; the Main store is covered too. (Task 1)
5. Deactivating an item must count stock in every department, not only one. (Task 5)
6. A retired GST rate must not reject an existing batch or a sale of it; it only stops new receipts using it. (Task 6)
7. Two concurrent sales of the same batch in the same store must not oversell (lock on the department_stock row, batches locked in id order). (Task 4)

---

## File Structure

| Area | Create | Modify |
| --- | --- | --- |
| Migrations | `database/migrations/0146_stores_and_store_map.sql`, `0147_unify_stock_by_department.sql`, `0148_gst_rates_and_purchase_masters.sql`, `0149_drop_stock_batch_quantity.sql` | — |
| Store map | `src/features/store-map/{repositories/storeMapRepository.js, services/storeMapService.js, validations/store-map-validation.js, actions/store-map-actions.js, components/store-map-table.jsx, components/store-map-form.jsx, pages/store-map-page.js, test/store-map-service.test.js}` | `src/features/inventory/constants/inventory-constants.js` (`STORE_MODULES`) |
| GST rates | `src/features/gst-rate/{repositories,services,validations,actions,components,pages,test}/…` (master pattern, files named `gstRate*`) | — |
| Stock core | — | `src/features/inventory/repositories/stockRepository.js`, `services/stockService.js`, `rules/stock-rules.js`, `validations/inventory-validation.js`, `repositories/masterRepository.js` |
| Callers | — | `inventory/services/receiptService.js`, `pharmacy/services/pharmacyService.js`, `pharmacy/repositories/pharmacyRepository.js`, `ip-medicine/services/ipMedicineService.js`, `ip-medicine/repositories/ipMedicineRepository.js`, `report/services/reportService.js` |
| Department | — | `department/{repositories/departmentRepository.js, services/departmentService.js, validations/department-validation.js, components/department-form.jsx, components/departments-table.jsx}`, `ip-station/{repositories/ipStationRepository.js, components/station-dialog.jsx, components/station-master.jsx}` |
| Masters | — | `inventory/{components/supplier-form.jsx, components/item-form.jsx, services/supplierService.js, services/itemService.js, repositories/masterRepository.js}`, campus master form/service for GSTIN + state |
| Permissions / nav | — | `src/constants/permission-catalogue.js`, `src/constants/nav.js`, `src/constants/test/clinic-module.test.js` |
| Routes | `src/app/(portal)/(clinic)/clinic/masters/{store-map,gst-rates}/…` (+ `loading.js`, `new/`, `[id]/edit/`) | — |
| Tests/support | `src/features/inventory/integration/stock-by-department.test.js` | `test-support/ip-fixtures.js:98`, `src/features/ip-medicine/integration/medicine.test.js:10`, `inventory/test/*.test.js`, `pharmacy/test/pharmacy-service.test.js`, `ip-medicine/test/ip-medicine-service.test.js`, `department/test/department-service.test.js`, `ip-station/test/ip-station-service.test.js` |

Route group for clinic masters: copy the folder shape of an existing `/clinic/masters/<x>` route (e.g. `suppliers`).

---

### Task 1: Departments become stores (migration 0146 + department code)

**Files:** Create `database/migrations/0146_stores_and_store_map.sql`. Modify the department and ip-station files listed above and their tests.

**Interfaces:**
- Produces (DB): `departments.is_store`, `departments.is_pharmacy` (replacing `is_stockable`; every row with `is_stockable = 1` gets `is_store = 1`); table `store_module_map (id, campus_id, module_code VARCHAR(20), department_id, is_default TINYINT(1), created_at, created_by)` with unique `(campus_id, module_code, department_id)`; one department per campus, code `MAIN`, name `Main store`, `is_store = 1`, under the campus's lowest-id active organization; seed rows mapping `PHARMACY`, `IP_MEDICINES`, `PURCHASE` → MAIN with `is_default = 1`.
- Produces (JS): department objects expose `isStore`, `isPharmacy` (replace `isStockable`); `departmentService.update` rules below.

- [x] **Step 1: Write migration 0146** with a header (what/why/tables, like 0117). `is_pharmacy = 1` requires `is_store = 1` (CHECK). Create MAIN per campus; a campus with no active organization, or where MAIN exists in that organization, must either reuse the existing MAIN row or abort with a message — choose: reuse if `code = 'MAIN'` exists, abort via `SIGNAL SQLSTATE '45000'` if no organization.
- [x] **Step 2: Rename `isStockable` → `isStore` and add `isPharmacy`** in `departmentRepository.js` (`COLUMNS`, insert at line 36, update at line 46), `department-validation.js:22` (`isPharmacy` implies `isStore`: refine), `department-form.jsx` (checkboxes "Store" and "Pharmacy"; ticking Pharmacy ticks and locks Store), `departments-table.jsx:63` (badges), and `ip-station` repository/dialog/master (`isStore`, label "(store)").
- [x] **Step 3: Service rule** in `departmentService.update` (currently line ~154): refuse (409, "still holds stock") when `isStore` is switched off, or the department is deactivated, while `stockService.departmentHoldsStock(id)`; also refuse (409) when `isStore`/`isPharmacy` is switched off while the department is in `store_module_map`.
- [x] **Step 4: Tests** — update `department-service.test.js` (lines ~170–181): `isStore: true` is passed through and audited; switching store off with stock → 409 `/still holds stock/`; with a map row → 409 `/store map/`; `isPharmacy: true, isStore: false` → validation error. Update `ip-station-service.test.js:31` fixture to `isStore`.
- [ ] **Step 5: Verify** — `npx vitest run src/features/department src/features/ip-station` (when the user approves running tests): PASS.

### Task 2: Unify stock by department (migration 0147)

**Files:** Create `database/migrations/0147_unify_stock_by_department.sql`.

**Interfaces — Produces (DB):**
- `department_stock` keeps its shape (`department_id, batch_id, qty_on_hand`), now holds **all** stock. Backfill: for every `stock_batches` row insert `(campus_id, MAIN.id, batch_id, qty_on_hand)` (include zero quantities).
- `stock_ledger.department_id BIGINT UNSIGNED NOT NULL` (FK `departments`), existing rows backfilled to MAIN; `movement_type` ENUM adds `TRANSFER_IN`, `TRANSFER_OUT`, `PURCHASE_RETURN`; `source_type` ENUM adds `STOCK_TRANSFER`, `PURCHASE_RETURN`, `GOODS_RECEIPT` is **not** added (the receipt keeps `PURCHASE_RECEIPT`; renaming is Slice 2).
- Rows of `department_stock_ledger` are copied into `stock_ledger` (`department_id` from the row, `movement_type 'TRANSFER_IN'`, `source_type 'ADJUSTMENT'`, same `source_id`, `reason`, `created_at`, `created_by`). The old table is **kept** (renamed `department_stock_ledger_old`, not dropped).
- `pharmacy_sales.department_id` and `ip_medicine_issues.department_id` (FK, backfilled MAIN, then `NOT NULL`).
- `stock_batches.qty_on_hand` stays in place and is no longer written (dropped by 0149 after verification).

- [x] **Step 1: Write migration 0147** to the shape above, with the header. All backfills before constraints; idempotent where MySQL allows (`INSERT … ON DUPLICATE KEY UPDATE`).
- [x] **Step 2: Write `src/features/inventory/integration/stock-by-department.test.js`** (MySQL integration, `chams_test`): after migrating, for a stocked batch with a pre-existing department quantity, assert `department_stock` for MAIN equals the old central quantity, and per `(department_id, batch_id)` `SUM(stock_ledger.quantity)` equals `department_stock.qty_on_hand` for rows created through the service (Review Focus 3).
- [ ] **Step 3: Verify** — not run until approved: `npm run test:integration -- stock-by-department`: PASS.

### Task 3: Store map (repository, service, rules)

**Files:** Create `src/features/store-map/**` (service, repository, validation, action, test); modify `inventory-constants.js`.

**Interfaces:**
- Produces: `STORE_MODULES = { PHARMACY: { label, needsPharmacy: true }, IP_MEDICINES: { label, needsPharmacy: false }, PURCHASE: { label, needsPharmacy: false } }` in `inventory-constants.js`.
- Produces: `storeMapRepository.listMap(campusId, conn?) → [{ id, moduleCode, departmentId, departmentName, isDefault }]`; `storeMapRepository.listDepartmentsForModule(campusId, moduleCode, conn?) → [{ id, name }]` (active stores; pharmacies only when `needsPharmacy`).
- Produces: `storeMapService.resolveDepartment(conn, actor, moduleCode, requestedDepartmentId = null) → Promise<number>` — the requested department if it is mapped to the module (else 400 "This store is not mapped to <module>"), otherwise the module's `is_default` department; throws 409 "No store is mapped to <module>" when none, and 409 "<store> is mapped to <module> but is inactive or no longer a store. Fix the store map first." when the chosen department is not an active store (final-review fix; pharmacy is not required, so the migrated PHARMACY -> Main store row keeps working). A department in the store map cannot be deactivated.
- Produces: `storeMapService.list(actor)` (needs `INV.STOREMAP.VIEW`); `storeMapService.set(actor, { moduleCode, departmentIds: number[], defaultDepartmentId })` (needs `INV.STOREMAP.EDIT`, one transaction, audited, replaces the module's rows; default must be in the list; every department must be an active store, a pharmacy when `needsPharmacy`).

- [x] **Step 1: Write `store-map-service.test.js`**: `resolveDepartment` returns the default; returns the requested one when mapped; rejects an unmapped one; throws when nothing is mapped; `set` refuses a non-pharmacy department for PHARMACY, a default outside the list, an inactive department, and a user without `INV.STOREMAP.EDIT` (403); writes one audit row in the transaction (`TX`).
- [x] **Step 2: Implement** repository, validation schema (`moduleCode` ∈ `STORE_MODULES` keys), service, action (`runAction` + `revalidatePath("/clinic/masters/store-map")`).
- [ ] **Step 3: Verify** — `npx vitest run src/features/store-map`: PASS (when approved).

### Task 4: Department-aware stock core

**Files:** Modify `stockRepository.js`, `stockService.js`, `inventory-validation.js` (`moveStockSchema` gains `fromDepartmentId`), `rules/stock-rules.js` (`summarizeItems` sums rows across departments), tests `stock-service.test.js`, `stock-sale-service.test.js`, `stock-rules.test.js`.

**Interfaces — Produces (repository):**
- `getBatchForUpdate(id, conn?)` and `getBatchByNoForUpdate(campusId, itemId, batchNo, conn?)` → batch **identity** (no `qtyOnHand`).
- `getStockForUpdate({ campusId, departmentId, batchId }, conn) → Promise<number>` — creates the `department_stock` row at 0 if missing, then `SELECT … FOR UPDATE`, returns the quantity.
- `setStockQuantity({ campusId, departmentId, batchId, quantity }, conn) → Promise<void>`.
- `listStockedBatches(campusId, { departmentId = null } = {}, conn = db)` → rows `{ …batch fields, departmentId, departmentName, qtyOnHand }`, one per department and batch with quantity > 0, bounded.
- `insertBatch` loses `qtyOnHand`; `insertLedger` gains `departmentId`; `departmentHoldsStock` unchanged. The old `addDepartmentStock` / `insertDepartmentLedger` / `listDepartmentStock` are replaced by the functions above (the Department stock page uses `listStockedBatches`).

**Interfaces — Produces (service)** — every method keeps its name; changes only:
- `receiveBatch(conn, actor, { item, line, receiptId, departmentId })`
- `lockBatches(conn, actor, batchIds, departmentId) → Map<batchId, batch & { departmentId, qtyOnHand }>` (locks in id order; `qtyOnHand` is that department's quantity, 0 when none)
- `sell(conn, actor, { batch, quantity, saleId, saleNo })` and `issueToAdmission(conn, actor, { batch, quantity, issueId, ipNo })` use `batch.departmentId`
- `restore(conn, actor, { batchId, departmentId, quantity, saleId, saleNo })`, `returnFromAdmission(conn, actor, { batchId, departmentId, quantity, issueId, ipNo })`
- `move(actor, { batchId, fromDepartmentId, kind, quantity, reason, departmentId })` — `fromDepartmentId` is the store the stock leaves; an ISSUE with `departmentId` is a transfer to that store (OUT row `ISSUE`, IN row `TRANSFER_IN`, both in `stock_ledger`)
- `overview(actor, { departmentId = null } = {})`; `departmentStock` reads the same table.
- All ledger rows carry `department_id`; `balance_after` is the department's quantity.

- [x] **Step 1: Update/extend tests** (mocks follow `stock-sale-service.test.js`): `lockBatches` returns the quantity of the requested department only (a batch with 100 in MAIN and 5 in PHARM returns 5 for PHARM); `sell` of more than that department's quantity throws `/only 5/`; `restore` and `returnFromAdmission` write `SALE_RETURN` / `IP_RETURN` rows with the given `departmentId`; `move` with a destination writes an OUT row for `fromDepartmentId` and an IN row `TRANSFER_IN` for the destination, same `sourceId`; `move` with quantity above the source department's quantity throws `/Only 5/`.
- [x] **Step 2: Implement** repository and service changes as above; one `balance` computation per method from `getStockForUpdate`.
- [ ] **Step 3: Verify** — `npx vitest run src/features/inventory`: PASS (when approved).

### Task 5: Move the callers to the department-aware stock service

**Files:** `receiptService.js`, `pharmacyService.js` + `pharmacyRepository.js`, `ipMedicineService.js` + `ipMedicineRepository.js`, `reportService.js`, `masterRepository.js:68`, `inventory-validation.js` (`receiveStockSchema` gains optional `departmentId`), `ledger-page.js`, `stock-page.js`, `department-stock-page.js`, `stock-table.jsx` / `stock-move-dialog.jsx` (Store column and the row's `fromDepartmentId`).

**Interfaces — Consumes:** `storeMapService.resolveDepartment` (Task 3) and the Task 4 stock API.

- [x] **Step 1: Receipt** — `receive` resolves `departmentId = await storeMapService.resolveDepartment(conn, actor, "PURCHASE", data.departmentId ?? null)` and passes it to `receiveBatch`; the receipt screen needs no new field in this slice (default store), the schema accepts the optional id for Slice 2.
- [x] **Step 2: Pharmacy** — sale creation resolves `departmentId` for `"PHARMACY"`, calls `lockBatches(conn, actor, ids, departmentId)`, stores `department_id` on `pharmacy_sales` (repository insert), and the batch picker (`listStockedBatches` at `pharmacyService.js:83`) lists only that department's stock; cancellation restores into `sale.departmentId` (`pharmacyService.js:66`).
- [x] **Step 3: IP medicines** — same with `"IP_MEDICINES"`; `ip_medicine_issues.department_id` is written on issue and used by `returnFromAdmission`; `listStockedBatches` call at `ipMedicineService.js:207` passes `{ departmentId }` and its `conn` as the third argument.
- [x] **Step 4: Reports** — `reportService.js:80,145` pass `{}` (all stores) and the existing summaries keep working.
- [x] **Step 5: Item deactivation guard** — `masterRepository.js:68` counts `department_stock` rows with `qty_on_hand > 0` for the item's batches (Review Focus 5).
- [x] **Step 6: Screens** — Stock page lists all stores with a Store column and a store filter; Move dialog sends `fromDepartmentId` from the row; Department stock page and Ledger page read the unified table (ledger gets a department filter and column).
- [x] **Step 7: Tests** — update `pharmacy-service.test.js` (lines ~52, 88–91, 195, 306) so `lockBatches` is called with `(TX, actor, [9], <pharmacyDepartmentId>)`, `sell` receives batches carrying `departmentId`, cancel calls `restore` with `departmentId`; update `ip-medicine-service.test.js` (lines ~63, 131–157) likewise; update `stock-service.test.js` receipt cases for `departmentId`; add: pharmacy sale with no store mapped → 409 and nothing written.
- [ ] **Step 8: Verify** — `npx vitest run src/features/pharmacy src/features/ip-medicine src/features/inventory src/features/report`: PASS (when approved).

### Task 6: GST rates master, supplier / item / clinic GST fields (migration 0148)

**Files:** Create `database/migrations/0148_gst_rates_and_purchase_masters.sql`, `src/features/gst-rate/**`, route files under `/clinic/masters/gst-rates`. Modify supplier/item forms and services, campus master, `receiptService.js`, receipt screen GST dropdown.

**Interfaces:**
- Produces (DB): `gst_rates (id, campus_id, rate DECIMAL(5,2), effective_from DATE, effective_to DATE NULL, is_active, audit columns)` unique `(campus_id, rate)`; seed 0, 5, 12, 18, 28 as active so nothing existing is rejected (the user adds 40 or retires others — slabs are an accountant's decision, see spec); `chk_*_gst` checks on `stock_batches`, `purchase_receipt_lines`, `pharmacy_sale_lines` relaxed to `gst_rate >= 0 AND gst_rate <= 100`; `suppliers` + `gstin VARCHAR(15) NULL, pan VARCHAR(10) NULL, state_code CHAR(2) NULL, drug_licence_no VARCHAR(40) NULL, payment_terms VARCHAR(60) NULL`; `items` + `hsn_code VARCHAR(8) NULL, default_gst_rate DECIMAL(5,2) NULL, reorder_quantity INT UNSIGNED NOT NULL DEFAULT 0, preferred_supplier_id BIGINT UNSIGNED NULL` (FK `suppliers`); `campuses` + `gstin VARCHAR(15) NULL, state_code CHAR(2) NULL`.
- Produces (JS): `gstRateService.listActive(actor) → [{ id, rate }]` (right `INV.GSTRATE.VIEW`); `gstRateService.assertUsable(conn, campusId, rate)` throws 400 when the rate is not an active master rate; `isValidGstin(value) → boolean` in `inventory/rules/stock-rules.js` (15 characters, state-code prefix 01–38, pattern `^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$`) used by supplier and campus validation.

- [x] **Step 1: Write tests** — `gst-rate-service.test.js` (create, duplicate rate → 409, deactivate not delete, `assertUsable` accepts active and refuses retired/unknown, permission 403, audit in TX); extend supplier/item validation tests: bad GSTIN rejected, `state_code` must equal the first two GSTIN digits, `hsn_code` 4/6/8 digits, `preferred_supplier_id` must be a supplier of the campus; `receiptService` test: a line with a retired rate is refused (Review Focus 6: an existing batch with a retired rate is **not** re-validated on sale).
- [x] **Step 2: Implement** migration, the GST rate master per `master-crud-pattern` (form with `MasterInfoDialog`, table, row actions, `loading.js`), field additions in supplier/item/campus forms, `assertUsable` call in `receiptService.receive` per line, receipt screen GST dropdown fed from `gstRateService.listActive` instead of the hard-coded list.
- [ ] **Step 3: Verify** — `npx vitest run src/features/gst-rate src/features/inventory`: PASS (when approved).

### Task 7: Store-map screen, permissions, navigation

**Files:** `src/features/store-map/{components,pages}`, route files, `permission-catalogue.js` (near lines 321–339, 377–378, 647–654), `nav.js` (Masters group, near line 393), `clinic-module.test.js:52`; the permission and `role_permissions` inserts go at the end of migration `0148` (written in Task 6).

**Interfaces — Produces:** permission codes `INV.STOREMAP.ACCESS/VIEW/EDIT` and `INV.GSTRATE.ACCESS/VIEW/ADD/EDIT`, granted to SUPER_ADMIN and ADMIN as in 0094; page-right groups `INV.STOREMAP` ("Store map") and `INV.GSTRATE` ("GST rates"); nav items "Store map" (`/clinic/masters/store-map`) and "GST rates" (`/clinic/masters/gst-rates`) in the clinic **Masters** group (**deviation from the design text, which said Settings: clinic masters live in the Clinic module's Masters group, so these follow them**).

- [x] **Step 1:** Add codes to the catalogue and the page-rights mapping; update `clinic-module.test.js` so every new ACCESS code maps to its page right.
- [x] **Step 2:** Store map screen: one row per module (Pharmacy, IP medicines, Purchase) showing its stores and default; edit form uses shadcn multi-select-from-parts (checkbox list) and a default `Select`; read-only for users without `INV.STOREMAP.EDIT`.
- [x] **Step 3:** Nav entries and `loading.js` files.
- [ ] **Step 4: Verify** — `npx vitest run src/constants`: PASS (when approved).

### Task 8: Fixtures, integration tests, docs

**Files:** `test-support/ip-fixtures.js:98` (insert the batch without `qty_on_hand`, then insert the MAIN department's `department_stock` row; add `mainDepartmentId(campusId)` helper), `src/features/ip-medicine/integration/medicine.test.js:10` (`onHand` sums `department_stock.qty_on_hand` for the batch), `Version.MD`, this checklist, `doc/plan/open-questions.md` (GST slabs, drug schedule: already listed in the design).

- [x] **Step 1:** Update the fixture and `onHand`; add integration cases to `stock-by-department.test.js`: (a) a pharmacy sale in a pharmacy store leaves MAIN untouched (Review Focus 1); (b) two sales of the last unit in the same store, run concurrently with `Promise.allSettled`, produce exactly one success (Review Focus 7); (c) cancelling a sale restores into the sale's store.
- [x] **Step 2:** `Version.MD` entry (Added: store/pharmacy departments, store map, GST rates master, supplier/item/clinic GST fields; Changed: stock held per department).
- [ ] **Step 3: Verify** — `npm run test:integration` (when approved): PASS.

### Task 9: Cut-over checks and dropping the old quantity

Status: Written 2026-12-12; verification on a copy and test runs are pending the user's approval.

**Files:** Create `database/ops/verify-stock-unification.sql` (read-only checks) and `database/migrations/0149_drop_stock_batch_quantity.sql`.

- [x] **Step 1: Write `verify-stock-unification.sql`** returning zero rows when healthy: batches whose `stock_batches.qty_on_hand` (central) ≠ the `department_stock` quantity at MAIN; `(department, batch)` pairs where `SUM(stock_ledger.quantity)` ≠ `department_stock.qty_on_hand` **for rows written after the cut-over**; pharmacy sales or IP issues with `department_id` NULL; negative quantities.
- [x] **Step 2: Write `0149`** to `ALTER TABLE stock_batches DROP COLUMN qty_on_hand` (and drop `department_stock_ledger_old` only if the user confirms — default: keep).
- [x] **Step 3: Hand over a runbook note in the final message:** back up, run `0146`–`0148` on a copy of the real data, run the verify script, then `0149` only after the user confirms; then `npm run lint`, `npm run build`.
- [x] **Step 4:** Tick this checklist and the design's Slice 1 line.

---

## Self-Review

- **Spec coverage:** departments Is store/Is pharmacy (T1); store map (T3, T7); unified stock and ledger (T2, T4, T5); MAIN migration (T1, T2); masters: supplier GSTIN/PAN/state/licence/terms, items HSN/default GST/reorder qty/preferred supplier, GST rates master, clinic GSTIN/state (T6); reorder level per store — the column and stock-per-store data exist; the reorder screen is Slice 2 (stated, not built here); existing sale/IP behaviour preserved (T5, T8); old receipts migrate as DIRECT GRNs — that is Slice 2 (not in this slice).
- **Placeholders:** none; the one open pick (Main store's organization = lowest-id active organization of the campus) is stated in Task 1 and shown in the migration header for the user to check before running.
- **Type consistency:** `departmentId` is used throughout; `isStore`/`isPharmacy` replace `isStockable` everywhere listed in the File Structure; `lockBatches(conn, actor, batchIds, departmentId)` matches its uses in Tasks 4 and 5.
- **Proportion:** signatures, tests and DB shapes only; SQL and component bodies are left to the implementer.
