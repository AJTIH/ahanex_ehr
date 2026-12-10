# Nursing stations, Inpatient list and patient file — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Nursing station master (Settings → IP settings), an Inpatient list filtered by station and doctor, a patient file that links to every per-admission page, and a Medication chart page.

**Architecture:** Two new feature folders (`ip-station`, `ip-inpatient`) in the repo's Controller → Service → Repository layering. A patient's station is derived (current bed allocation → bed → room → station-room row). The medication chart reads the existing `ip_medicine_doses`; no tables for it.

**Tech Stack:** Next.js 16 App Router (JS), mysql2 (no ORM), zod, React Hook Form, shadcn/ui, vitest (unit + integration). No new npm packages.

**Spec:** `doc/plan/design-ip-inpatient-list-and-nursing-stations.md`

## Global Constraints

- Plain JavaScript, no TypeScript, no classes; shadcn components and theme tokens only; no new npm packages.
- Layers: action → service (permission, validation, audit) → repository (SQL only). Multi-step writes in `withTransaction()`; `auditService.record()` in the same transaction.
- Timestamps UTC `DATETIME(3)`; lists paginated/bounded; migration is the next number after `0130` and follows `doc/database/migration-standard.md`.
- Patients are identified by UHID / IP no; employees are never shown by Emp ID.
- **Tests are written but not run** until the user approves (`doc/development/testing-standard.md`). Do not open a browser or run e2e. Do not `git add` / commit.
- Done = `npm run lint` and `npm run build` pass, this checklist updated, `Version.MD` entry noted for the user's release.

## Review Focus

- A room already in another station: adding it must be refused with a clear message (not a raw duplicate-key error).
- A patient with no bed, or in a room with no station: appears under "No station", never dropped from the list.
- A discharged or cancelled admission never appears in the Inpatient list, even with a station/doctor filter.
- Station filter or doctor id from another campus / non-numeric: ignored or rejected, never leaks another campus's patients.
- Deactivating a station that still has rooms: allowed (rooms stay linked, patients still show under it), and an inactive station is not offered when adding rooms.

---

### Task 1: Migration, rights and navigation

**Files:**
- Create: `database/migrations/0131_ip_nursing_stations.sql`
- Modify: `src/constants/permission-catalogue.js` (IP block near lines 388-403 and the IP group list near 511), `src/constants/nav.js`

**Interfaces:**
- Produces: tables `ip_nursing_stations`, `ip_nursing_station_rooms`; permissions `IP.STATION.ACCESS|VIEW|ADD|EDIT`, `IP.INPATIENT.ACCESS|VIEW`; nav URLs `/settings/ip/stations`, `/ip/inpatients`.

- [ ] **Step 1:** Write the migration per the design: `ip_nursing_stations(id, campus_id, code VARCHAR(20), name VARCHAR(100), department_id → departments, is_active, created/updated_at/by)` with `UNIQUE (campus_id, code)`, `UNIQUE (campus_id, name)`; `ip_nursing_station_rooms(id, station_id → stations, room_id → rooms, created_at, created_by)` with `UNIQUE (room_id)`. Header comment lists rights and tables like 0128. Insert the six permissions with `INSERT IGNORE`; give all six to `SUPER_ADMIN`, `ADMIN`; give `IP.INPATIENT.ACCESS|VIEW` to `DOCTOR` (same pattern as 0128 lines 81-103).
- [ ] **Step 2:** Add the six codes to `permission-catalogue.js` (descriptions in the 0128 style) and a group `IP.STATION` ("Nursing stations") and `IP.INPATIENT` ("Inpatient list") in the grouped list.
- [ ] **Step 3:** In `nav.js`: add `"IP.STATION."` to the Settings `permissionPrefixes`; add `{title: "Nursing stations", url: "/settings/ip/stations", icon: Hospital-style icon already imported (use `Building2`), access: "IP.STATION.ACCESS"}` to the `ip` settings group; add an IP group `{label: "Inpatients", items: [{title: "Inpatient list", url: "/ip/inpatients", icon: ClipboardList, access: "IP.INPATIENT.ACCESS"}]}` as the **first** IP group; remove `Medication chart` from the IP `soon` list.
- [ ] **Step 4:** Run `npm run db:migrate`. Expected: `Applying 0131_ip_nursing_stations.sql ... Done.` Then `npm run lint` passes.

### Task 2: Station service and repository (with tests)

**Files:**
- Create: `src/features/ip-station/repositories/ipStationRepository.js`, `.../validations/ip-station-validation.js`, `.../services/ipStationService.js`, `.../test/ip-station-validation.test.js`, `.../test/ip-station-service.test.js`
- Modify: `test-support/ip-fixtures.js` (add a station + room mapping fixture helper)

**Interfaces:**
- Produces (`ipStationService`, all take `actor` first): `list(actor) → {stations: [{id, code, name, departmentId, departmentName, isStockable, isActive, rooms: [{roomId, roomName, floorName, buildingName}]}], departments, freeRooms, canAdd, canEdit}`; `create(actor, input) → id`; `update(actor, id, input) → void`; `listActive(actor) → [{id, name}]` (for filters).
- Repository: `listStations(campusId)`, `getStation(id)`, `insertStation(row, conn)`, `updateStation(id, row, conn)`, `replaceRooms(stationId, roomIds, userId, conn)`, `roomsTakenElsewhere(roomIds, exceptStationId, conn) → [roomId]`, `listDepartments(campusId)`, `listFreeRooms(campusId)`.
- Validation: `createStationSchema = { code: trimmed upper-case 1-20, name: trimmed 1-100, departmentId: positive int, roomIds: array of positive ints (may be empty), isActive: boolean default true }`; `updateStationSchema` same without `code`.

- [ ] **Step 1:** Write validation tests: code trimmed and upper-cased; empty name rejected; `roomIds` strings coerced to ints and de-duplicated; missing `departmentId` rejected.
- [ ] **Step 2:** Write service tests with a mocked repository (same style as `ip-bed-service.test.js`): `create` requires `IP.STATION.ADD`; a room returned by `roomsTakenElsewhere` throws a conflict naming the room and the other station; department of another campus is a validation error; success calls `insertStation`, `replaceRooms` and `auditService.record` once each inside `withTransaction`; `update` with an unknown/other-campus id throws not-found.
- [ ] **Step 3:** Run `npx vitest run src/features/ip-station` — expected FAIL (modules missing). *(Per project policy, run only if the user has approved running tests; otherwise skip Steps 3 and 5 and say so.)*
- [ ] **Step 4:** Implement validation, repository (SQL only, all reads campus-scoped, list of free rooms = active rooms with no station row) and service (permission → validate → rules → one transaction → audit with `entityType: "ip_nursing_stations"`, events `IP_STATION_CREATED` / `IP_STATION_UPDATED`; map `isDuplicateEntryError` on code/name to a friendly conflict; `update` replaces the room set and audits old and new room ids).
- [ ] **Step 5:** Run the same vitest command — expected PASS.

### Task 3: Nursing station master screen

**Files:**
- Create: `src/features/ip-station/actions/ip-station-actions.js`, `.../components/station-master.jsx`, `.../components/station-dialog.jsx`, `.../pages/stations-page.js`, `src/app/(portal)/(settings)/settings/ip/stations/page.js`

**Interfaces:**
- Consumes: `ipStationService.list|create|update` (Task 2).
- Produces: `createStationAction(data)`, `updateStationAction(id, data)` via `runAction`, each revalidating `/settings/ip/stations`.

- [ ] **Step 1:** Follow `.claude/skills/master-crud-pattern` (invoke it): server page `stations-page.js` does `requireUser`, `requirePagePermission(actor, "IP.STATION.ACCESS")`, `forbidden()` without `IP.STATION.VIEW`, then renders `StationMaster` in a `Card` with the heading "Nursing stations"; route file re-exports `default, metadata` like the other IP settings routes.
- [ ] **Step 2:** `StationMaster` = shadcn table (code, name, department with a "Stockable" badge when `isStockable`, room count, status) plus Add/Edit buttons shown by `canAdd`/`canEdit`; `StationDialog` = React Hook Form + zod resolver with shadcn `Field`s, department `Select`, and a searchable multi-select of rooms built from shadcn parts (rooms already in other stations are not offered; the station's own rooms stay selected).
- [ ] **Step 3:** `npm run lint`. Expected: clean.

### Task 4: Inpatient list data (with tests)

**Files:**
- Create: `src/features/ip-inpatient/repositories/ipInpatientRepository.js`, `.../validations/ip-inpatient-validation.js`, `.../services/ipInpatientService.js`, `.../test/ip-inpatient-validation.test.js`, `.../test/ip-inpatient-service.test.js`

**Interfaces:**
- Produces: `inpatientFilterSchema = { stationId: "none" | positive int | undefined, doctorId: positive int | undefined, q: trimmed string ≤100 | undefined, page: int ≥1 default 1 }` (invalid values fall back to undefined, never throw for URL params); `ipInpatientService.list(actor, rawFilters) → {rows: [{admissionId, ipNo, patientName, uhid, ageSex source fields (gender, dateOfBirth), roomName, bedNo, stationId|null, stationName|null, consultantDoctorId, consultantDoctorName, admittedAt}], total, page, pageSize, stations, doctors}`; `ipInpatientService.file(actor, admissionId) → {admission header fields above + admittingDoctorName, insuranceType, rights: {chart, medication, services, investigations, medicines, rent, bill, discharge}}` (audited, see Task 5).

- [ ] **Step 1:** Write validation tests: `stationId: "none"` kept; `"abc"` → undefined; `doctorId: "-4"` → undefined; `page: "0"` → 1.
- [ ] **Step 2:** Write service tests (mocked repository): `list` needs `IP.INPATIENT.VIEW`; passes `campusId: actor.activeCampusId` and parsed filters to the repository; page size 25; `file` of an admission of another campus or not `ADMITTED` throws not-found.
- [ ] **Step 3:** Implement the repository query: `ip_admissions a` with `status = 'ADMITTED'` and `campus_id = ?`, LEFT JOIN open `bed_allocations` (`released_at IS NULL`) → `beds` → `rooms` → LEFT JOIN `ip_nursing_station_rooms` → `ip_nursing_stations`; station filter `"none"` = `station_id IS NULL`; doctor filter on `consultant_doctor_id`; search on patient name / UHID / `ip_no`; `ORDER BY admitted_at DESC, a.id DESC LIMIT/OFFSET`; a separate `COUNT(*)` with the same WHERE; `listDoctorsWithInpatients(campusId)`. Service builds the filter option lists (`ipStationService.listActive` data via the repository, not by calling the service across features with a second permission check).
- [ ] **Step 4:** Add an integration test `src/features/ip-inpatient/integration/inpatient-list.test.js` (style of `ip-admission/integration/admission-bed.test.js`) covering the Review Focus rows: no bed → "none"; unstationed room → "none"; discharged excluded; other-campus excluded. Run unit tests: `npx vitest run src/features/ip-inpatient` — expected PASS (subject to the test-run approval note in Task 2).

### Task 5: Inpatient list page and patient file

**Files:**
- Create: `src/features/ip-inpatient/pages/inpatients-page.js`, `.../pages/patient-file-page.js`, `.../components/inpatient-filters.jsx`, `.../components/inpatient-table.jsx`, `src/app/(portal)/(ip)/ip/inpatients/page.js`, `src/app/(portal)/(ip)/ip/inpatients/[id]/page.js`

**Interfaces:**
- Consumes: `ipInpatientService.list|file` (Task 4).
- Produces: the patient file's link targets: `/ip/admissions/[id]/chart`, `/ip/admissions/[id]/medication-chart` (Task 6), `/services`, `/investigations`, `/medicines`, `/rent`, `/bill`, `/discharge`, and `/ip/admissions/[id]` (details).

- [ ] **Step 1:** `inpatients-page.js`: `requirePagePermission(actor, "IP.INPATIENT.ACCESS")`; read `searchParams`; pass to `list`; header "Inpatient list"; filters bar with shadcn `Select` for Nursing station (options: All, each active station, "No station") and Doctor, plus a search input, applied as URL search params (shareable, server-rendered); table rows link to `/ip/inpatients/[admissionId]`; pagination control as used by other lists.
- [ ] **Step 2:** `patient-file-page.js`: header card (name, UHID, IP no, age/sex via `ageSexText`, bed/room, station, admitting + consultant doctor, payer) and a grid of links; a link renders only when `file.rights[x]` is true (rights = `hasPermission(actor, "<module right>.ACCESS")` for each target page's own right). `file()` records `IP_PATIENT_FILE_OPENED` through `auditService.recordSafe` like `IP_CHART_VIEWED` in `ipChartService.js:72`.
- [ ] **Step 3:** Route files re-export from the feature pages; `npm run lint` clean.

### Task 6: Medication chart page

**Files:**
- Create: `src/features/ip-medicine/pages/medication-chart-page.js`, `src/app/(portal)/(ip)/ip/admissions/[id]/medication-chart/page.js`
- Modify: `src/features/ip-medicine/services/ipMedicineService.js` only if no existing method returns the doses for an admission grouped by order and day (check first; reuse the existing method otherwise).

**Interfaces:**
- Consumes: existing dose read and the existing record-dose action/component from `/ip/admissions/[id]/medicines`.

- [ ] **Step 1:** Read `src/features/ip-medicine/pages/` to find the component that renders the MAR on the medicines page. Build `medication-chart-page.js` as a page showing only the chart: header with patient/IP no, a day selector (default today, Asia/Kolkata), orders as rows × scheduled times with the dose status (Given / Not given / Held / Refused / Cancelled / Due), reusing that component and its `IP.MAR.ADD`-gated record-dose action. Needs `IP.MEDICINE.ACCESS`/`VIEW`; reads follow the medicine service's existing audit behaviour.
- [ ] **Step 2:** Route file re-exports the page. `npm run lint` clean.

### Task 7: Finish

- [ ] **Step 1:** `npm run lint` then `npm run build`; both must pass (build output lists `/ip/inpatients`, `/ip/inpatients/[id]`, `/ip/admissions/[id]/medication-chart`, `/settings/ip/stations`).
- [ ] **Step 2:** Tell the user the commands to run the tests: `npx vitest run src/features/ip-station src/features/ip-inpatient` and `npm run test:integration`; and that the old routes `src/app/(portal)/(ip)/ip/beds/setup`, `.../room-rent/tariffs`, `.../room-rent/policy` are still waiting for deletion.
- [ ] **Step 3:** Update this plan's checkboxes; note the user-visible changes for `Version.MD` in the final message (the user writes releases).

---

## Self-review

- **Spec coverage:** station master (Tasks 1-3), room uniqueness and department/stockable display (1-3), Inpatient list with station/doctor filters, "No station", ADMITTED only (4-5), patient file with audited open and link grid (5), Medication chart page without new tables (6), nav changes and `soon` removal (1). Stock movement is a non-goal and absent.
- **Types:** `ipStationService.listActive`, `stationId`/`doctorId`/`q`/`page` filter names and the `rights` keys are used identically in Tasks 2, 4 and 5.
- **Open call to confirm during Task 6:** the MAR component name is not known without reading `ip-medicine/pages/`; the task says to read first.
