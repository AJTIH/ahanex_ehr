# Phase 1 · M5b — Document record, upload and library

Status: **Approved 2026-11-19 and built** (checklist in §9, differences in §10). Migration not yet applied; tests not yet run.
Parent: [`phase-1-platform-foundation.md`](./phase-1-platform-foundation.md) M5 (Document engine).
Builds on: [`phase-1-m5a-document-masters.md`](./phase-1-m5a-document-masters.md) (classification masters, built).

## 1. Purpose

Let a user file a document: classify it with the M5a masters, attach the file through the shared file
engine, find it again, open it, and add a new version later. This is the record the approval engine
(M3, deferred until a module exists) will later approve.

Reference: MediVault's "File Upload" page and document detail (read 2026-11-19). MediVault is a
reference, not a specification; §7 lists what is deliberately different.

## 2. Decisions (answered by the user, 2026-11-19)

| # | Question | Decision |
| --- | --- | --- |
| Q-A | What happens to a document after upload, before the approval engine exists? | **Decided:** it is saved as **Draft**. Approval (Draft → In review → Approved) arrives with M3, built right after this slice. No temporary one-button approval is built. |
| Q-B | Custodians | **Decided:** custodians are **people from the HR module**, not a Doc master. A document has three kinds of custodian: **Document owner**, **Document safe custodian**, **Execution custodian**. See §3 `document_custodians`. |
| Q-C | Files per version | **Changed 2026-11-19: several files per version** (the user asked for a multi-file upload). A version is one or more files uploaded together; the earlier "one file per version" decision is withdrawn. Proposed limit: 10 files per version. |
| Q-H | Document date | **Decided 2026-11-19: the document carries a date and a time**, not a date alone. The form pre-fills the time now and the user can change it. |

| Q-D | HR employees do not exist yet. What do the custodian fields hold? | **Decided:** build a minimal HR employee list first ([`phase-1-m6a-employee-list.md`](./phase-1-m6a-employee-list.md)); custodians are chosen from it. This slice is built after M6a. |
| Q-E | Physical location of the paper original | **Decided:** use the location masters that already exist in Settings (building → floor → room). No rack master. A document points at a **room** (optional). |

What each custodian means (the user's words, 2026-11-19):

| Custodian | Meaning | Example: a driving licence |
| --- | --- | --- |
| Document owner | The person the document belongs to | The person who holds the licence |
| Document safe custodian | The person who keeps the document | Whoever stores the licence copy |
| Execution custodian | The person who renews it when it expires | Whoever gets the licence renewed |

| Q-F | How many people per custodian type, and which are required? | **Decided: one person per type.** The **execution custodian is required when the group requires validity dates**, so someone is always responsible for the renewal. The safe custodian is optional. |
| Q-G | A trust deed or a hospital licence has no single person as owner. Is "Document owner" left empty? | **Decided: no. Someone is always responsible**, so the **document owner is required on every document**; for a trust deed it is the person answerable for it. |

*Q-F and Q-G are recorded as understood from short answers; confirm at the mockup review.*

## 3. Tables (one migration, next free number)

Conventions as in `naming-standard.md`. Rows are never deleted.

### `documents`

| Column | Notes |
| --- | --- |
| `campus_id` | FK `campuses` |
| `document_no` | `DOC-<year>-<6 digits>`, from `document_sequences` (type `DOCUMENT`, yearly), unique per campus |
| `title`, `description` | Name and free-text description |
| `legal_entity_id`, `stream_id`, `group_id` | FK to the M5a masters |
| `category_id` | FK `document_categories`: a sub category, or a nested category when the sub category has any |
| `organization_id` | Nullable FK `organizations`: the institution, required when the stream asks for it |
| `document_at` | `DATETIME(3)`, UTC: the date and time of the document (Q-H), shown in the campus time zone |
| `valid_from`, `valid_to` | `DATE`, required when the group requires validity, otherwise empty |
| `is_secure` | `1`: only users with the secure right may open it, and the file is view-only |
| `status` | `ENUM('DRAFT','IN_REVIEW','APPROVED','ARCHIVED')`. This slice writes `DRAFT` and `ARCHIVED` only |
| `current_version_no` | The newest version number, for lists |
| `created_by`, `updated_by`, timestamps | |

"Expired" is not a stored status: a document is expired when `valid_to` is before today. Lists show
it, and "days to renew" is calculated.

### `document_versions` (append-only)

| Column | Notes |
| --- | --- |
| `document_id` | FK `documents` |
| `version_no` | 1, 2, 3 … unique per document |
| `version_date` | `DATE` |
| `change_note` | What changed in this version (required from version 2) |
| `uploaded_by`, `created_at` | |

A correction is a new version; a version row is never updated or deleted (CLAUDE.md rule 7).

### `document_version_files` (append-only) — the files of one version (Q-C)

| Column | Notes |
| --- | --- |
| `document_version_id` | FK `document_versions` |
| `stored_file_id` | FK `stored_files`: the file, kept by the file engine; unique (a stored file belongs to one version) |
| `sort_order` | The order the files were added in |

A version has at least one file. Files are not added to or removed from a saved version; a changed
set of files is a new version.

`documents` also gets `room_id` (nullable FK `rooms`): where the paper original is kept (Q-E).

### `document_custodians` (in this slice; needs M6a first)

| Column | Notes |
| --- | --- |
| `document_id` | FK `documents` |
| `custodian_type` | `ENUM('OWNER','SAFE_CUSTODIAN','EXECUTION_CUSTODIAN')`: Document owner, Document safe custodian, Execution custodian |
| `employee_id` | FK `employees` (M6a) |
| `effective_from`, `effective_to` | A change of custodian is a new row, so the history is kept (rule 7) |

The Doc service reads employees only through `employeeService` (rule 2); it never queries HR tables
itself. Only an active employee can be chosen.

## 4. Rules

- **Classification is checked on the server:** every chosen master is active and of this campus; the
  category belongs to the right level; the institution is required exactly when the stream asks for
  it; validity dates are required exactly when the group asks for them, and `valid_to` is not before
  `valid_from`.
- **Files go through the file engine only** (rule 12): a new purpose `DOCUMENT` (PDF, images, Word,
  Excel; size limit from the engine's default) with the Doc permission. Scan, encryption, storage and
  one-time 60-second links are the engine's. A secure document's file is stored `VIEW_ONLY`.
- **Upload order:** every file is uploaded and scanned first; then the document, its first version and
  the version's file rows are written in one transaction with the audit row. If any file is refused
  (wrong type, too large, infected) nothing is saved, and if the transaction fails the files already
  stored are removed.
- **Editing:** title, description, classification, dates and the secure flag can be edited while the
  document is `DRAFT`. The file is never replaced; it is superseded by a new version.
- **Archive, never delete.** An archived document leaves the default list and can be restored.
- **Audit:** create, edit, new version, archive and restore are audited in the same transaction.
  Opening a file is already audited by the file engine.

## 5. Permissions

`DOC.DOCUMENT.ACCESS`, `.VIEW`, `.ADD`, `.EDIT` (campus-wide), plus `DOC.DOCUMENT.SECURE` to open
secure documents. Without it a secure document appears in lists with a lock and cannot be opened.
`SUPER_ADMIN` and `ADMIN` get all five; `VIEWER` gets access and view, not secure.

## 6. Screens (Doc module sidebar, new group "Documents" above "Masters")

- **`/doc/documents` — library.** Server-paginated list: number, title, owner, category, group,
  validity (valid / expires in N days / expired), status, lock icon. Filters: owner, stream, master
  category → sub category, group, status, text search on number and title. Default: not archived.
- **`/doc/documents/new` — upload.** One form in the order of the M5a workflow: owner → stream
  (→ institution) → master category → sub category (→ nested) → group (→ validity dates) → title,
  description, document date, secure switch → custodians (owner, safe custodian, execution
  custodian) and room → file. The number is issued on save.
- **`/doc/documents/[id]` — detail.** Summary, classification, validity, version list (number, date,
  note, uploaded by), open the file in the existing viewer, "Add new version", "Edit details",
  "Archive".

A design mockup of the three screens is reviewed before the build, as for M5a.

## 7. Deliberately different from MediVault

- One number per document (MediVault reuses a number across different documents).
- One category choice that walks the tree, not three separate fields.
- No "lifelong validity" switch: the group decides (M5a decision D7).
- No "Is legal document" switch: the stream "Legal documents" already says so.
- Version numbers are 1, 2, 3 (MediVault shows 1.0.10).
- Approval is the shared engine, with reject, return and history, not a single button.

## 8. Not in this slice

Approval (M3) · a rack master (Q-E: the room is used) · course master · links from a document to other
records (employees, assets, buildings) · renewal reminders and expiry alerts (M3b) · retention and
disposal (open question Q5) · migrating MediVault's existing documents · per-organization data scope.

## 9. Checklist

- [x] Decisions Q-A, Q-B, Q-C answered (2026-11-19)
- [x] Q-D and Q-E answered (2026-11-19)
- [ ] M6a (minimal employee list) built
- [x] Q-F and Q-G answered (2026-11-19; reading to be confirmed at the mockup review)
- [x] Plan and screen mockup approved (2026-11-19, after the redesign and the multi-file / document-time changes)
- [x] Migration `0032_create_documents.sql`: four tables, permissions
- [x] File purposes `DOCUMENT` and `DOCUMENT_SECURE`; file engine `claim` / `reclassify` / `describe`
- [x] Repository, service (rules in §4), validation, actions (`src/features/document/`)
- [x] Library, upload, detail and edit pages; nav entry; permission catalogue
- [x] Unit, integration and e2e tests written (not run yet — waiting for approval to run)
- [x] `npm run lint`, `npm run build`; `Version.MD`; phase file
- [x] On the database: `npm run db:migrate` and `npm run db:seed` (0032 applied 2026-11-19)

## 10. Built differently from the plan above

- **Archive is not a status.** `documents.status` is the approval lifecycle (`DRAFT`, `IN_REVIEW`, `APPROVED`); archiving
  sets `archived_at`, so an archived document keeps its status and comes back unchanged when restored.
- **Files are uploaded as they are chosen**, one request per file, through the existing upload route; saving the form
  then attaches them. A file that was uploaded but never saved stays in the file store unattached. Cleaning those up
  is a later job (it needs the scheduler, M3b).
- **Secure documents use a second file purpose**, `DOCUMENT_SECURE`, whose right is `DOC.DOCUMENT.SECURE`; that is how
  the file engine refuses to open a secure file for someone without the right. Its files are view-only.
- **Rights:** `ADD` uploads documents and new versions; `EDIT` changes details and custodians and archives / restores.
- **The file engine gained three functions** (`claim`, `reclassify`, `describe`) and an optional `uploadPermission` per
  purpose. Existing purposes behave as before.
- **A master-category filter and four quick views** replace the longer filter list of the first mockup; stream and
  sub-category filters were left out.
- **Limit:** 10 files per version, 25 MB each.
- **The campus clock is taken as Asia/Kolkata** (UTC+05:30) for the document time, "today" and expiry.
- **A secure document's page is refused** to a user without the secure right; in the list it shows with a lock.
