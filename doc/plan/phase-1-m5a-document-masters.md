# Phase 1 · M5a — Document classification masters

Status: **Approved 2026-11-19 and built** (see the checklist in §9 and the differences in §10). Not yet migrated or tested.
Parent: [`phase-1-platform-foundation.md`](./phase-1-platform-foundation.md) M5 (Document engine).

## 1. Purpose

Before a document can be uploaded it has to be classified. This slice builds only the
classification masters and their setup screens, with the agreed list as seed data. The document
record, upload form, versions, physical location and approval come in later slices.

Sources (both read on 2026-11-19):

- MediVault "File Upload" page (`http://192.168.10.88:7078`): document type, sub type, category,
  sub category, nested category and group lists.
- `design_templates/plan_doc/Software master work up (1).xlsx`, sheet "QMT": 15 coded master
  categories with their sub categories.

## 2. Decisions (confirmed by the user, 2026-11-19)

| # | Decision |
| --- | --- |
| D1 | MediVault's 17 categories are folded into the spreadsheet's 15 master categories, as listed in §6. |
| D2 | "Environmental & Safety" goes under category 11; "Critical & Operational Protocols" goes under category 14. |
| D3 | Insurance: category 12 holds insurance policies and claims; **vehicle insurance lives only under category 15 (Vehicles)**. |
| D4 | Fire safety is shown under **both** category 04 and category 11. |
| D5 | PAN and GST stay under "Financial reports". |
| D6 | All three trusts/companies use the same 15 categories, each with **its own prefix** on the code. |
| D7 | The **group** decides validity. There is no separate "lifelong validity" switch. |

## 3. The model

```
Trust / Company                      legal_entities           (3 rows)
└─ Document stream                   document_streams         (4 rows)
   └─ Master category   level 1 ┐
      └─ Sub category   level 2 ├─   document_categories      (one tree table)
         └─ Nested cat. level 3 ┘

Group (a separate tag, not in the tree)   document_groups     (3 rows)
```

Selection order on the future upload form:

```
1. Trust / Company
2. Document stream ──► Academic: also pick the institution (a CHAMS organization)
3. Master category
4. Sub category        (filtered by 3)
5. Nested category     (only when the sub category has any)
6. Group ──► Renewal: validity dates required, renewal reminder later (M3b)
             Permanent / Occasional: no expiry
```

## 4. Tables (one migration, next free number — `0029` at the time of writing)

All tables follow `naming-standard.md`: `BIGINT UNSIGNED` id, `is_active`, `created_at`,
`updated_at`, `created_by`, `updated_by`, InnoDB, `utf8mb4_0900_ai_ci`. Rows are deactivated,
never deleted.

### `legal_entities` — the trust or company that owns a document

| Column | Notes |
| --- | --- |
| `campus_id` | FK `campuses` |
| `code` | The prefix: `QMT`, `RMT`, `QSSH`. Unique per campus. |
| `name` | Unique per campus |

A trust is not one of the eight organizations (a trust owns several of them), so it gets its own
master instead of reusing `organizations`.

### `document_streams`

| Column | Notes |
| --- | --- |
| `campus_id`, `code`, `name` | Code and name unique per campus |
| `is_institution_required` | `1` for Academic: the upload form will ask for the institution |

### `document_groups`

| Column | Notes |
| --- | --- |
| `campus_id`, `code`, `name` | Code and name unique per campus |
| `is_validity_required` | `1` for Renewal (D7) |

### `document_categories` — one tree, three levels

| Column | Notes |
| --- | --- |
| `campus_id` | FK `campuses` |
| `parent_category_id` | `NULL` for a master category; FK to this table otherwise |
| `level` | `1` master, `2` sub, `3` nested. Set by the service from the parent, never by the user. |
| `category_no` | Level 1 only: the number `1`…`15`. Unique per campus. Server-issued for new rows. |
| `name` | Unique among the children of one parent |
| `sort_order` | Display order among siblings |

Rules the service enforces:

- Depth stops at 3. A level-3 row cannot have children.
- A row cannot be moved to another parent once it has children or (later) documents.
- A parent cannot be deactivated while it has active children.
- The displayed code is `<legal entity code>-<category_no, 2 digits>`, for example `QMT-03`,
  `RMT-03`. It is composed at display time, so the 15 categories are stored once (D6).
- Because unique keys must not hold nullable columns (`database-standard.md` §5.9), sibling-name
  uniqueness uses a generated `parent_key` column (`0` for level 1), the same approach
  `user_role_assignments.scope_key` uses.

One tree replaces MediVault's three separate masters (category, sub category, nested category).

## 5. Permissions, screens, tests

**Permissions** (module `DOC`, granted to `SUPER_ADMIN` and `ADMIN`; `VIEWER` gets `.ACCESS` and `.VIEW`):

`LEGAL_ENTITY.*`, `DOCUMENT_STREAM.*`, `DOCUMENT_GROUP.*`, `DOCUMENT_CATEGORY.*` — each with
`ACCESS`, `VIEW`, `ADD`, `EDIT`. Data is campus-wide.

**Screens** (Doc module sidebar, "Masters" group; built with the `master-crud-pattern` skill):

- `/doc/legal-entities`, `/doc/streams`, `/doc/groups` — standard list + add + edit.
- `/doc/categories` — master categories list; opening one shows its sub categories, and a sub
  category shows its nested categories. Add, rename, reorder, deactivate at each level.

**Tests** (written with the change, run only when approved): service rules above (depth limit,
duplicate sibling name, deactivate with active children), repository integration tests, one e2e
flow per screen, permission catalogue test.

## 6. Seed data

Seeded by the migration with `INSERT IGNORE`. Spelling from the sources is corrected. **(MV)**
marks rows that came from MediVault. Indented `→` rows are nested categories (level 3).

**Legal entities:** `QMT` Quilon Medical Trust · `RMT` Royal Medical Trust ·
`QSSH` Quilon Super Speciality Hospital & Institute Pvt. Ltd.

**Streams:** Trust / Company common · Academic (institution required) · Hospital related · Legal documents

**Groups:** Renewal documents (validity required) · Permanent documents · Occasional documents

**Categories:**

```
01 Trust Constitution & Governance
   Trust deeds · Amendments · Trustee details · Resolutions · Minutes · Trustee ID proof
   (MV) Trust registration certificate · Society registration certificate
        · Company incorporation certificate · Bye-laws · Board meeting resolutions
        · Governing council composition · Appointment letters / authorizations

02 Academic Administration, Institutional Establishment & Recognition
   Formation · Establishment · Recognition · Affiliation · Admission approvals
   · Seat approvals · Examinations · Student records and batch-wise lists
   · Essentiality certificate · Consent of affiliation · Letter of permission
   · Provisional affiliation · Show cause from inspection
   (MV) Affiliation orders
          → Indian Nursing Council · Kerala University of Health Sciences
          → Kerala Nursing & Midwives Council
        · Government order: seat enhancement · Cadaver - Anatomy · NOC
        · NAAC accreditation certificate

03 Land & Property
   Ownership · Title deeds · Survey records · Encumbrances · Land tax
   · Powers of attorney · Possession certificate · Topography drawing · Sketches
   (MV) Land documents → Land name / property address

04 Buildings & Infrastructure
   Building approvals · Occupancy · Fire safety · Structural records · Building tax
   · Ownership certificates · MEP drawing · Fire drawing · Approved drawing
   · Completion certificates · Photographs
   (MV) Building documents → Building name / building address
        · Building drawings

05 Fixed Assets & Equipment
   Medical equipment · Manufacturing units · WTP · STP asset ownership
   · AMC · CMC · Warranty · Guarantee · User manuals

06 Finance, Banking & Taxation
   Loans · Mortgages · Guarantees · Taxation · Statutory filings · Audited balance sheet
   (MV) Financial reports
          → Audited financial statements · Utilization certificates (govt grants)
          → PAN · GST · Bank compliance documents
        · Statutory returns → Income tax returns · GST returns
        · Bank guarantee · FCRA registration · CSR registration
        · Professional tax registration

07 Human Resources & Labour
   Employee contracts · Labour compliance · Service matters · Employee records
   · ESI registration · PF registration · NALS · Labour notices
   (MV) Labour welfare registrations · Manpower, ESI, PF and labour contracts

08 Litigation, Arbitration & Legal Proceedings
   Court cases · Notices · Judgments · Arbitration · Plaints · Orders
   · Affidavits · Exhibits

09 Contracts & Agreements
   Vendor agreements · Leases · MOUs · Service contracts · AMC agreements
   · Third-party tie-ups
   (MV) MOU with affiliated university · MOU with hospitals / clinics
        · MOU with equipment suppliers · MOU with govt bodies / NGOs
        · Contracts / purchase / lease agreements · Hospital agreements

10 Inspections & Audits
   Regulatory inspections · Audit reports · Observations · Non-compliances
   · Queries · Corrective actions

11 Hospital & Clinical Compliance
   Hospital registrations · Clinical licences · Biomedical waste approval
   · Spirit licence · MTP licence · Panchayat registration · D&O licence
   · Petroleum licence · Centre of excellence licences and certificates
   (MV) Clinical establishment certificate · Hospital registration certificate
        · Radiology equipment & AERB approval · Blood bank licence · Pharmacy licence
        · NABH / NABL certificates · ISO certifications · PNDT Act registration
        · Equipment registration / licence
        · Fire & safety certificate (hospital)            (D4: also "Fire safety" in 04)
        · Environmental & safety                           (D2)

12 Insurance & Risk Management
   Property · Professional indemnity · Liability · Insurance claims
   (MV) Property → Building insurance policies

13 Government Correspondence & Orders
   Government orders · Official notices · Regulatory communications
   (MV) Notifications

14 General Administration & Statutory Records
   Policies · Standard operating procedures (SOP) · Statutory registers
   · Administrative authorizations
   (MV) Critical & operational protocols                   (D2)

15 Vehicles
   RC · Insurance · Pollution · Fitness · Tax · Photographs · Purchase bills
   · Service records · FASTag · Driver details
   (MV) Insurance → Vehicle insurance policies             (D3)
        · Contract carriage · Permit
```

Merged duplicates (one row, not two): "RC Book" = RC, "Pollution certificate" = Pollution,
"Fitness certificate" = Fitness, "Insurance certificate" = Insurance (all category 15);
"Essentiality certificate" and "Letter of permission" (category 02); "Trust deed" = Trust deeds
(category 01); "Biomedical waste authorization" = Biomedical waste approval, "Licence /
registration" = Clinical licences (category 11).

## 7. Not in this slice

- The `documents` / `document_versions` tables, the upload form, search, viewer wiring.
- Rack, location and custodian masters (physical storage of the paper original).
- Course master for the Academic stream.
- Document approval (the M3 engine; deferred until this module exists).
- Migrating MediVault's existing documents.

## 8. Assumptions to confirm

1. Prefixes `RMT` and `QSSH` for the other two entities (editable on the screen afterwards).
2. The Academic stream's "institution" is one of the eight CHAMS organizations, not a new master.
3. The merged duplicates listed at the end of §6.

## 9. Checklist

- [x] Plan approved (2026-11-19); screen design approved from the mockup
- [x] Migration `0029_create_document_masters.sql`: four tables and permissions. The lists are loaded by `npm run db:seed` (`database/seeds/document-masters.js`), not by the migration
- [x] Permission catalogue + `nav.js` entries
- [x] Legal entities, streams, groups: repository, service, actions, validation, pages (`src/features/doc-master/`)
- [x] Categories: tree repository, service rules, three-level screen (`src/features/doc-category/`)
- [x] Unit, integration and e2e tests written (not run yet — waiting for approval to run)
- [x] `npm run lint`, `npm run build`
- [x] `Version.MD` entry; M5 line in the phase file
- [x] On the database: `npm run db:migrate`, then `npm run db:seed` (done 2026-11-19: 3 trusts, 4 streams, 3 groups, 15 + 156 + 14 categories)

## 10. Built differently from the plan above

- **Permission codes** are `DOC.CATEGORY.*`, `DOC.ENTITY.*`, `DOC.STREAM.*`, `DOC.GROUP.*` (not `DOCUMENT_CATEGORY.*`
  and so on), so that a role holding only one of them can open the Doc module (its codes start with `DOC.`).
- **URLs:** the three short masters share one set of pages at `/doc/masters/legal-entities`, `/doc/masters/streams`
  and `/doc/masters/groups`, because they have the same shape (code, name, one switch). Categories are at `/doc/categories`.
- **Codes of streams and groups** are typed by the user (like the trust code) and can be edited later.
- **Column `level_no`** instead of `level`. **`category_no`** is issued from `document_sequences` and, since migration
  `0030`, also has a unique key per campus, so two master categories can never share a number. It is empty on levels 2
  and 3; those rows are not affected by the key.
- **Seed data** is loaded by the seed script, as the master pattern requires, so the migration holds no business lists.
- **Deactivating** a trust, stream or group is always allowed for now: nothing references them until documents exist.
