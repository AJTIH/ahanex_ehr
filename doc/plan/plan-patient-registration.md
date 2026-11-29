# Plan — Clinic Foundation (P0) and Patient Registration (P1)

Status: **draft for approval** · 2026-11-28 · Nothing is built until this is approved.
Source: `design_templates/basic_clinic_management_system_requirements.md` §3.1, §5, §6, §7, §8.
Related: `design-clinic-rest-bootstrap.md` / `plan-clinic-rest-bootstrap.md` (strip of the CHAMS copy — see P0-A).

Legend: `[ ]` to do · `[x]` built · `[~]` built, not verified against a database.

## 1. Goal

A receptionist can search for a patient, register a new one (auto UHID, duplicate warning), edit the record, and open one
patient record that every later visit, bill and prescription links to. This is the first clinic module; it also lays the
foundation the next modules (OP visits, procedures/billing, pharmacy, inventory) reuse.

**Non-goals:** visits/revisits, consultation, billing, pharmacy, stock, reports (each gets its own plan). No merge-patients tool
(P1 only *detects* duplicates). No offline use. No patient-facing portal.

## 2. What already exists and is reused (do not rebuild)

| Need | Reuse |
| --- | --- |
| Login, sessions, 2FA, RBAC, data scopes | existing auth; `requirePermission`, `resolveScope` |
| Audit | `auditService.record()` in the same transaction |
| UHID numbering | `sequenceService.nextCode()` (`document_sequences`, `SELECT … FOR UPDATE`) — never `MAX()+1` |
| Patient photo | shared file engine (virus-scanned, encrypted, one-time links) — not a column |
| Master screens | `master-crud-pattern` skill (categories, relations) |
| Departments / doctors (later modules) | existing org masters (or CHAMS views after P0-A) |

## 3. Open decisions — need an answer, marked with my default

| # | Question | Default used in this plan |
| --- | --- | --- |
| D1 | Single clinic or multi-branch (requirements §8.1)? | One `campus` (the code's name for the clinic/branch); all patient rows carry `campus_id`; UHID series per campus. Multi-branch later = more campus rows, no schema change. |
| D2 | Is this repo the stripped Clinic app, or do we strip it first (P0-A)? | Strip is a separate, already-approved-in-principle plan; P1 does **not** depend on it and can be built on the current code. |
| D3 | UHID format | `<prefix><zero-padded number>`, prefix configurable, e.g. `UH0000001`, never restarts yearly. Needs the clinic's real format. |
| D4 | Is age entered or computed? | Store `date_of_birth` plus an `dob_is_estimated` flag; **age is computed**, never stored. If only age is known, the form turns it into an estimated DOB (1 Jan of the birth year). |
| D5 | Patient categories | Master list, seeded with General, Senior citizen, Staff, Insured (clinic to confirm). |
| D6 | Government ID (Aadhaar etc.) | **Not collected** in P1 (not in the requirements; sensitive). Add only on request, with its own permission. |
| D7 | Who may see allergy / medical history | Same people who can view the patient; doctors can edit clinical fields, reception cannot (see §6). |

## 4. P0 — Clinic foundation (before the module)

### P0-A  Base strip (separate plan, not repeated here)
Execute `plan-clinic-rest-bootstrap.md` if/when the clinic is to be its own project. P1 below works either way.

### P0-B  Clinic domain foundation  `[~]` (built 2026-11-28 except the masters and docs below; lint + build clean, tests written not run; re-run `npm run db:seed`)

Built differences: added `PATIENT.DEACTIVATE` (the matrix says only admin deactivates); numbering constants live in `src/features/patient/constants/patient-constants.js` (UHID prefix becomes an app setting with the masters step); no migration was needed for P0-B.
- [x] **Module registration**: add the **Clinic** module to the hub (`src/constants/nav.js`), `CLINIC.ACCESS` gate, module layout calling `requireModuleAccess()`, landing page `/clinic`.
- [x] **Permission catalogue**: add a "Clinic → Patients" menu in `src/constants/permission-catalogue.js` with `PATIENT.ACCESS`, `PATIENT.VIEW`, `PATIENT.ADD`, `PATIENT.EDIT`, `PATIENT.CLINICAL.EDIT` (allergy + medical history), `PATIENT.PHOTO.EDIT`. Seed in `database/seed.js` (idempotent).
- [x] **Seed roles** from requirements §7 as editable defaults: Receptionist (ACCESS/VIEW/ADD/EDIT, no clinical edit), Doctor (VIEW + CLINICAL.EDIT), Administrator (all). Permissions stay configurable, not hard-coded.
- [~] **Numbering**: register document types `PATIENT_UHID` (and reserve `OP_VISIT`, `INVOICE`, `PAYMENT` for later) in `document_sequences` usage; UHID prefix/width as an app setting.
- [x] **Feature folder skeleton** `src/features/patient/{actions,components,pages,repositories,rules,services,validations,test,integration}` and route group `src/app/(portal)/clinic/…`.
- [~] **Shared clinic masters** (built 2026-11-28: feature `src/features/clinic-master` — Doc-master shape, migration `0086`, seed `database/seeds/clinic-masters.js`, rights `CLINIC.CATEGORY.*` / `CLINIC.RELATION.*`; screens live under Clinic → Masters (`/clinic/masters/...`), not Settings, like the Doc masters; **run `npm run db:migrate` then `npm run db:seed`**; UHID prefix setting still to do) (master-crud-pattern): `patient_categories`, `relationships` (emergency-contact relation: Spouse, Parent, Child, Sibling, Friend, Other) — Settings → Clinic settings.
- [x] Docs: `doc/plan/domain-notes-clinic.md` (UHID, visit, bill vocabulary) and record D1–D7 answers in `open-questions.md`.

**Exit:** a seeded user with the Receptionist role sees the Clinic module and an empty Patients menu; a user without it gets 403 server-side.

## 5. P1 — Patient registration

### 5.1 Schema (one migration, next free number — was `0086`, now `0087` because the masters took `0086`; renumbered if P0-A collapses the baseline)

Conventions per `naming-standard.md`. Rows are never deleted; patients are deactivated. Money not involved.

**`patients`** (the requirements call it `patient_master`; I use the repo's plural naming — your call)
`id`, `campus_id` FK, `uhid` (unique per campus, indexed), `full_name`, `full_name_search` (normalized lowercase, indexed), `date_of_birth` DATE, `dob_is_estimated` BOOL, `gender` ENUM('MALE','FEMALE','OTHER'), `mobile_no` (normalized digits, indexed), `alt_mobile_no` NULL, `email` NULL, `category_id` FK, `photo_file_id` NULL (file engine), `medical_history` TEXT NULL, `is_active`, `registered_at`, `created_by/updated_by`, `created_at/updated_at` (UTC `DATETIME(3)`).
Indexes: `(campus_id, uhid)` unique, `(campus_id, mobile_no)`, `(campus_id, full_name_search)`, `(campus_id, date_of_birth)`.

**`patient_addresses`** — `patient_id` FK, `line1`, `line2`, `city`, `district`, `state`, `pincode`, `is_current` (one current address; history kept by new row, rule 7).

**`patient_emergency_contacts`** — `patient_id` FK, `contact_name`, `relationship_id` FK, `mobile_no`, `is_primary`.

**`patient_allergies`** — `patient_id` FK, `allergen`, `reaction` NULL, `severity` ENUM('MILD','MODERATE','SEVERE') NULL, `is_active`, `noted_by`, `noted_at`. Append-style: a resolved allergy is deactivated, not deleted (clinical safety).

**Masters:** `patient_categories`, `relationships` (`code`, `name`, `is_active`; codes unique).

Medical history is a single text field in P1 (requirements only ask to "maintain" it); structured problem lists are a later decision.

### 5.2 Services / rules (business logic only in services)
- `patientService.register(actor, input)` — one transaction: authorize (`PATIENT.ADD`, campus scope) → validate → duplicate check → issue UHID via `sequenceService` → insert patient/address/contact/allergies → `auditService.record('PATIENT.REGISTERED')`. A rollback gives the UHID number back.
- `patientService.update(actor, id, input)` — audited with changed field **names** (not values) for sensitive fields; clinical fields require `PATIENT.CLINICAL.EDIT`.
- `patientService.search(actor, {q, page})` — UHID exact, mobile (digits, prefix ok), name (token prefix match). Paginated (rule 16), min 3 characters for name, bounded results, campus-scoped.
- `patientService.findDuplicates(input)` (rules/duplicate-rules.js, pure and unit-tested):
  - **Strong:** same normalized mobile **and** similar name (case/space-insensitive, or one name contains the other's tokens) → warns, blocks save until the user explicitly confirms "register anyway" (the confirmation is audited).
  - **Possible:** same name + same DOB, or same mobile with a different name (a family sharing a phone is legitimate — warn only).
  - Never silently merges. Duplicates are shown with UHID, name, age, mobile (last 4 digits masked for users without VIEW on contact details? — not needed, same permission).
- `patientService.setPhoto` — through the file engine; JPEG/PNG, size limit; opened by one-time link after a permission check.
- `deactivate/reactivate` — `PATIENT.EDIT`, reason required, audited. No hard delete.
- **Read audit:** opening a patient record writes a lightweight `PATIENT.VIEWED` audit event (medical data — rule 3).

### 5.3 Screens (follow the Add-user template and `ui-standard.md`; strict shadcn, light/dark, mobile)
1. **Patients list** `/clinic/patients` — search box (UHID / name / mobile) as the primary control, Active/Inactive tabs, paginated table (UHID, name, age/gender, mobile, category, last updated), "Register patient" button.
2. **Register patient** `/clinic/patients/new` — single Card: personal details (name, DOB or age, gender, category), contact (mobile, alt, email), address, emergency contact, photo upload. Live **duplicate panel** appears after name + mobile (or DOB) are entered; sticky Save/Cancel with saving overlay. Success → patient page with UHID shown prominently and a print/PDF-free "registration slip" later.
3. **Patient record** `/clinic/patients/[id]` — header (photo, name, UHID, age/gender, category, **allergy alert badge**), tabs: Overview · Contacts & address · Allergies & history · (placeholder tab "Visits" for the next plan).
4. **Edit patient** — same form; clinical tab editable only with `PATIENT.CLINICAL.EDIT`.
5. **Settings → Clinic settings**: Patient categories, Relationships (master pattern), UHID prefix.

### 5.4 Validation
zod schemas per form: name required (2–120), gender required, DOB not in the future and not > 120 years, mobile = Indian 10 digits (normalized; configurable country code later), pincode 6 digits, email optional/valid, photo type/size via the file engine.

### 5.5 Security
Server-side permission + campus scope on every action and route; clinical fields behind their own permission; no PHI in audit values, logs or URLs (UHID in the URL is fine, name/mobile are not); search is rate-limited by the existing mechanisms; photo only via one-time links; generic errors.

### 5.6 Tests (write all, **run none until approved** — CLAUDE.md)
- Unit: duplicate rules, mobile/name normalization, age/DOB estimate, zod schemas.
- Component: patient form, duplicate panel.
- Integration (MySQL `chams_test`): UHID uniqueness under concurrent registration (two parallel transactions), rollback returns the number, permission/scope denial audited, search pagination bounds, allergy deactivate keeps the row.
- E2E: register → duplicate warning → confirm → search by UHID/mobile/name → edit → deactivate. Not run without your approval.

## 6. Permission matrix (defaults, editable in Roles)

| Action | Admin | Receptionist | Doctor | Billing / Pharmacist |
| --- | --- | --- | --- | --- |
| Open Patients menu / search / view | ✔ | ✔ | ✔ | ✔ view only |
| Register / edit demographics | ✔ | ✔ | — | — |
| Allergies & medical history edit | ✔ | — | ✔ | — |
| Photo upload | ✔ | ✔ | — | — |
| Deactivate | ✔ | — | — | — |

## 7. Build order (each step ends lint + build; tests written, not run)

1. P0-B module registration, permissions, seed, numbering, skeleton.
2. Masters: patient categories + relationships (+ UHID setting).
3. Migration `0086` + repositories + normalization/duplicate rules (unit tests).
4. `patientService` register/update/search/deactivate + audit.
5. List + search screen.
6. Register/edit form with duplicate panel.
7. Patient record page, allergies/history tab, photo via file engine.
8. Test code, `Version.MD` entry, tick this checklist, update `open-questions.md`.

Migration and seed changes, new permissions and the file-engine use all need your approval before they are applied; **no new npm packages** are expected.

## 8. Risks / things to watch
- Wrong or missing UHID format would force renumbering — confirm D3 before the migration is applied.
- Shared family mobile numbers make mobile-only duplicate blocking wrong; hence warn-only.
- If P0-A (strip + migration collapse) happens later, the migration number and `chams_*` names change; keep this migration self-contained.
- Search on `LIKE '%x%'` would not scale — name search is token **prefix** on an indexed normalized column.

## 9. Checklist
- [~] D1–D7: defaults used and recorded in `open-questions.md` (section Clinic); D3 (UHID format) still needs the clinic's answer
- [x] P0-B foundation (module, permissions, roles, numbering constants, masters, domain notes; the UHID prefix app setting waits for D3)
- [~] P1 schema + masters (migration `0087` + repositories + rules built 2026-11-28; the plan said `0086`, which the masters took; run `npm run db:migrate`)
- [~] P1 services + rules (built 2026-11-28: `patientService` register / checkDuplicates / update / search / get / setActive / medical history / allergies, zod schemas, search-query rule; photo (`setPhoto`) comes with the patient record screen; no server actions yet)
- [~] P1 screens (list + search built 2026-11-28: `/clinic/patients`; register form built 2026-11-28: `/clinic/patients/new` with the live duplicate panel, without photo or allergies (those belong to the record page); record page built 2026-11-28: `/clinic/patients/[id]` with header + allergy alert, Overview / Contacts & address / Allergies & history / Visits tabs, allergies and history editing, deactivate / reactivate; edit form built 2026-11-28: `/clinic/patients/[id]/edit` (same form as register, prefilled; demographics, address and the primary emergency contact; no duplicate panel); **follow-ups built 2026-11-28: the patient photo as a plain upload (migration `0088`, `/api/patients/[id]/photo`), reactivating a resolved allergy, clearing the emergency contact, a warn-only duplicate check on edit, and the Numbering master (UHID prefix, 1-2 letters)**; e2e spec `e2e/patients.spec.js` written, not run)
- [x] Tests written (unit, component, integration for every step) — **none run yet; waiting for your approval**
- [x] lint + build, `Version.MD` updated (after every step; last: edit form)
