# Design — Nursing stations, Inpatient list and patient file (IP, piece 1 of 5)

Status: **draft for approval** (2026-12-06). Piece 1 of the "Daily service entry / Billing" request. Later pieces, each with its own design:
2 Room shift screen · 3 Billing split (Part billing, billing after discharge, IP receipt collection) · 4 Doctor change · 5 Refund requisition.

## Why
Nurses and doctors work by ward, not by admission number. They need one list of the patients now in the clinic, narrowed by **nursing station**
and by **doctor**, and from a patient one place that opens everything about that patient (chart, medication chart, services, billing, discharge).

## Goals
- A **Nursing station master** (Settings → IP settings): a station is a fixed group of fixed rooms, mapped to a department (a child department is fine).
- An **Inpatient list** (`/ip/inpatients`): admitted patients only, filters Nursing station and Doctor (plus search), paginated.
- A **patient file** (`/ip/inpatients/[id]`): header with the patient, bed, station, doctors, and links to every per-admission page. **Medication chart**
  is one of them.

## Non-goals / anti-goals
- No change to how admissions, beds, medicines, billing or discharge work. The Admissions list stays (admission records); the Inpatient list is the ward view.
- Stock is **not** moved by this piece. A station only shows whether its department is stockable; issuing medicine from the station's department
  stock is a later decision.
- No station per patient or per nurse shift (the clinic's stations are fixed room groups).
- Not a rebuild of the medication chart: it already exists (below).

## Findings that shape the design
- `departments` already has `parent_department_id` and `is_stockable` (0117). The station only references a department.
- The medication chart already exists as `ip_medicine_doses` (0125, the MAR) and is reachable inside `/ip/admissions/[id]/medicines`. "New section" = a
  page of its own that shows the chart of doses by day (given / not given / held / refused), reachable from the patient file and the sidebar entry.
- The clinical chart page `/ip/admissions/[id]/chart` and the other per-admission pages exist and are reused as they are.
- Beds sit in rooms (hospital → building → floor → room → bed), so a patient's station is derived: current bed → room → station.

## Approaches considered
- **A. Station table + station-rooms table (chosen).** A room belongs to at most one station; the station is derived from the patient's room.
  Costs two new tables; a room cannot be in two stations.
- B. A station column on `rooms`. Smallest change but edits the shared Organisation rooms master and gives the station no home or department link.
- C. A station chosen per patient. Does not match "fixed group of fixed rooms" and drifts out of date.

## Design (approach A)
**Tables (new migration, next number after 0130):**
- `ip_nursing_stations`: id, campus_id, code, name, department_id (FK departments), is_active, created/updated at/by. Unique (campus_id, code) and (campus_id, name).
- `ip_nursing_station_rooms`: id, station_id (FK), room_id (FK rooms), **unique (room_id)**, created at/by. A room moves between stations by deleting
  and adding the row in one transaction, audited (a configuration table, so not effective-dated; the audit row keeps the history).
- No change to existing tables.

**Rights (module IP, in `permission-catalogue.js`; Super admin and Admin get all, via the migration):**
- `IP.STATION.ACCESS / VIEW / ADD / EDIT`: the master page (shown under Settings → IP settings; add `IP.STATION.` to Settings `permissionPrefixes`).
- `IP.INPATIENT.ACCESS / VIEW`: the Inpatient list and patient file. Doctor role gets both. Nurse-type roles are not named in the docs; left to Roles.
- The patient file links appear only for pages the user holds the right for. Server checks stay in each existing page/service.

**Layers** (per `doc/architecture/data-flow.md`): `src/features/ip-station/` (master: actions, services, repositories, validations, components, pages, tests) and
`src/features/ip-inpatient/` (list + patient file: service reads through repositories only, scope = campus). Master follows `master-crud-pattern`.
Every station write: one `withTransaction()`, `auditService.record()` in it.

**Inpatient list:** `status = 'ADMITTED'` only, server-side filters (station id incl. "No station", doctor id, search by patient name / UHID / IP no),
default order admitted-at desc, page size per the list standard. Columns: patient (name, age/sex), IP no, bed and room, station, consultant doctor,
admitted on and day count. The Doctor filter lists doctors with current inpatients.

**Patient file:** header (patient, IP no, bed, station, admitting and consultant doctor, payer) and a link grid: Clinical chart · **Medication chart** ·
Service entry · Investigations · Medicines · Room rent · Billing · Discharge · Admission details. Opening the file is a read of medical data: audited like the
existing chart read.

**Medication chart page** (`/ip/admissions/[id]/medication-chart`): read of `ip_medicine_doses` for the admission grouped by day and order, with the
existing record-a-dose action for users holding `IP.MAR.ADD`. No new tables.

**Navigation:** IP sidebar gets "Inpatient list" (group "Inpatients", first); "Medication chart" leaves the Coming soon list (it is reached from the
patient file). Settings → IP settings gets "Nursing stations".

## Constraints
Plain JavaScript, shadcn components, theme tokens, no new npm packages. Timestamps UTC `DATETIME(3)`. Lists paginated. Tests are written, not run, until you approve.

## Left to the builder
Exact column order and labels, page size, empty states, the migration number, test fixtures in `test-support/ip-fixtures.js`.

## Calls I made (please check)
1. Station mapped to **one** department (required). 2. A room can be in only one station. 3. Doctor role gets the Inpatient rights; nurse roles are
assigned by you in Roles. 4. Rooms without a station show under the filter option "No station". 5. The Inpatient list is not audited per view; opening a
patient file is.
