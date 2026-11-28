# Design — Employee profile (one screen, per-section save)

Status: **decisions complete, awaiting the owner's approval of this document** · 2026-11-22 · Nothing is built until it is approved.
Chosen by the product owner on 2026-11-22: **one production-grade profile screen with a Save per section; one table per section attached to the person (Option A)**; relatives are hospital patients (MRD number).
Builds on: Wave 1 lookup masters (`design-hrm-masters-and-numbering.md`), Wave 2 employments (applied), the two-key sensitive-data rule (`security-standard.md` §5/§6, `src/lib/auth/sensitive.js`), the file engine.

## Intent and why

Today an employee record holds a name, contact and placement. HR needs the full person record in one place: personal details, addresses,
relatives who are hospital patients, qualifications and registrations (licensing audits), experience, languages, statutory and bank
details, and documents. The old system (`medi_hrm`) holds this data in about eight tables; the 18 lookup masters already exist. The profile
belongs to the **person** for life, not to an Emp No term (CLAUDE.md rule 1).

## Goals

1. One scrolling profile screen: a header card (photo, name, Emp ID / Emp No, designation, department, status chips) like the owner's
   `Profile_design_1`, a section navigation (sticky on desktop, a select on mobile), and one card per section, each with **its own Save**
   (its own transaction, audit row and "Saved" confirmation).
2. Sections: **Personal · Contact and addresses · Relatives (hospital patients) · Qualifications · Registrations · Experience · Languages ·
   Statutory and bank (sensitive) · Verification · Documents**.
3. Typed tables, one per section, keyed by `person_id` (Option A). Repeating sections (qualifications, registrations, experience, relatives)
   are lists with add / edit / remove-by-deactivate.
4. **Sensitive data** (PAN, Aadhaar, passport, licence no., bank account, PF/ESI/UAN/NPS/LWF numbers) uses the existing two keys
   (role right `HR.SENSITIVE.VIEW` within scope + the user's own `sensitive_access`), is **encrypted at rest** (AES-256-GCM, the same method
   as the MFA secrets, from a new key), is shown **masked** (`••••1234`), and every reveal or change writes an audit row naming the record
   and the field kind, never a value.
5. Production basics: plain-English validation, an unsaved-changes warning per section, skeleton loading, clear server errors, light/dark,
   mobile width, accessible labels (shadcn `Field`), pagination/bounds on lists, every change audited in the same transaction.

## Non-goals / anti-goals

- **Not in this slice:** importing the old data into these tables (its own slice, with HR reviewing spelling first), employee self-service
  and the mobile app, medical and disciplinary records, salary/payroll data, expiry alerts and reports, live lookup of MRD numbers.
- **No live call to the hospital (Oracle) system** — it is a production database read only by the nightly worker (rule 14). A relative's MRD
  number is entered by HR and stored as "not yet verified"; a later BIS dataset can verify it.
- No sensitive value in any log, audit row, URL, notification or error message; no file stored in a column (files go through the file engine).
- No change to login, sessions or the authorization code.

## Constraints

CLAUDE.md rules 1 (person ≠ user), 2 (one owner service per engine; files via the file engine), 3 (server-side per-record authorization
with scope; sensitive fields have their own permission and audited access), 5-7 (one transaction, audit in it, append-only where history
matters), 8 (polymorphic file link validated), 14, 16; **strict shadcn** and theme tokens; schema changes and **new environment variables**
need approval (migration shown first); tests written, **not run**, until approved; no new npm package.

## Approaches considered (owner picked A)

- **A. One typed table per section on the person — chosen.** Typed, validated, indexable; per-section transaction and audit; sensitive data physically separate.
- B. One generic attribute table: untyped, no real validation or indexes, awkward to encrypt only the sensitive values. Rejected.
- C. Every field as a column on `persons`: ordinary and sensitive data share a row, wide list reads, per-section saves fight over one record. Rejected.

## Design

### Data (new; each migration shown to the owner before applying)
- `person_profiles(person_id PK/FK, date_of_birth, gender, marital_status, spouse_or_guardian, blood_group_id, religion_id, nationality_id,
  phone, notice_period_days, remarks, ...)` — one row per person; `persons.full_name/mobile_no/email` stay where they are.
- `person_addresses(id, person_id, kind ENUM('PERMANENT','PRESENT'), line1, line2, pincode, state_id, district_id, locality_id)` —
  `UNIQUE(person_id, kind)`; free text kept, master ids optional.
- `person_relatives(id, person_id, relation, name, sex, age, mobile, address, mrd_number, mrd_verified TINYINT, is_active)` — hospital-patient relatives.
- `person_qualifications(id, person_id, education_level_id, course_id, specialization_id, board_id, university_id, year, mark_or_grade, pass_fail, is_active)`.
- `person_registrations(id, person_id, registration_council_id, registration_no, valid_until, renewal_challan_no, renewal_valid_until, is_active)`.
- `person_experience(id, person_id, institution, is_own_hospital, designation, from_on, to_on, total_years, is_active)` — no previous salary (owner decision 2026-11-22).
- `person_languages(person_id, language, can_read, can_write, can_speak)` — five fixed languages plus an "other" the owner may add (master-driven if wanted).
- `person_verifications(person_id, required, status, remarks, second_level_required, second_level_status, second_level_remarks)`.
- Restricted: `person_statutory(person_id PK, pan_enc, aadhaar_enc, passport_enc, licence_enc, pf_status, pf_no_enc, uan_enc, esi_status, esi_no_enc, nps_*, lwf_*)`
  and `person_bank(person_id PK, bank_id, branch, account_no_enc, ifsc, salary_type)`; each `*_enc` is AES-256-GCM (`iv:tag:cipher`, base64) from the new key `PROFILE_ENCRYPTION_KEY`; a `last4` column per encrypted number is stored in clear for masking.
- Photo and documents: file-engine purposes `PROFILE_PHOTO` and `PROFILE_DOCUMENT` (registered in `features/file/constants`), linked with `source_module = 'PERSON'`, `source_id = person_id`.
- Rights: `HR.PROFILE.ACCESS|VIEW|EDIT` (scope-aware by organization/department like `HR.EMPLOYEE.*`), `HR.PROFILE.DOCUMENT` for documents; sensitive sections additionally need the two existing keys.

### Services (one owner each; every method authorizes on the server and audits in the same transaction)
`profileService` (profile + addresses + languages + verification), `relativeService`, `qualificationService` (qualifications + registrations),
`experienceService`, `statutoryService` and `bankService` (sensitive: `requireSensitive`, `auditSensitiveRead`, encrypt/decrypt in one small
`profileCrypto` module with the key from `PROFILE_ENCRYPTION_KEY`, failing closed when the key is missing), `profileDocumentService`
(delegates to `fileService`). Repositories hold SQL only. The employee page loads a profile summary; each section's data loads with its
own query so a user without sensitive access never loads the restricted tables.

### Screen
Header card, section navigation, section cards in the shadcn pattern (`Card`, `Field`, `FieldLabel`, `FieldError`, `Select` from the
masters, date fields, `Switch`/`Checkbox`), repeating sections as compact tables with an add/edit dialog, masked sensitive values with a
"Reveal" action (requires both keys, writes a `SENSITIVE_READ` row), a "profile completeness" chip in the header (informational only).
The existing employee form stays for registration and placement; the profile opens from the employee page.

## Left to the builder
Exact column names/types beyond the above, table/index names, right codes, the screen's finer layout, test names, migration numbering,
how lists are paginated, and `Version.MD` / checklist updates.

## Decided by the owner (2026-11-22: "go with all your recommendations")
1. **Aadhaar:** the full number is stored **encrypted**, shown masked, two-key access.
2. **New secret:** `PROFILE_ENCRYPTION_KEY` in `.env` (32 random bytes, base64) is agreed; the owner backs it up **off the server** (lose it and these
   values are unreadable). `.env.example` carries a fixed dev/test key only.
3. **Previous salary** is **left out** of the experience list.
4. **Who may edit a profile:** HR users with `HR.PROFILE.EDIT` in their scope only; employee self-service later.
5. **Required fields:** none beyond today's registration; the header shows an informational completeness chip.

## Answers from the builder check (2026-11-22) — my calls, please check
- **Scope of a person (check Q1) — security boundary, please confirm.** A profile is scoped by the person's **current employment term**
  (the ACTIVE term; if none, the most recent term): its organization and department decide who may view or edit it, exactly as
  `HR.EMPLOYEE.*` does today. HR in organization A therefore cannot open a person who now works in organization B, and keeps no access
  to someone who moved away. A user holding the right campus-wide sees everyone. A person with no employment at all (a candidate) is
  visible only to campus-wide users and is out of scope for this slice.
- **Who has a profile (Q2).** Only persons who have or had an employment. The profile opens from the employee page; ex-employees are
  viewable by users whose scope covers their last term.
- **Key handling (Q3).** Stored format is versioned: `v1:iv:tag:cipher` (a key id prefix, so a rotation can re-encrypt in place). A fixed
  dev/test key goes in `.env.example` and the test setup; production sets its own. For **duplicate detection** (the same PAN or Aadhaar on
  two persons) the table also stores a keyed hash (`HMAC-SHA256` with the same key) of the normalised number — exact-match duplicate
  check only, no search by number; a duplicate is refused with a message that names no value.
- **Reveal (Q4).** The masked view (last four) and the reveal both need **both keys**; without them the card shows "Restricted".
  Loading a section's masked values writes one `SENSITIVE_READ` row per load; **Reveal** returns the full value for that request only and
  writes its own audit row. No extra step-up in this slice (the document step-up OTP can be added later).
- **Sensitive edit (Q5).** Editing statutory/bank needs `HR.PROFILE.EDIT` in scope **and** both keys; old and new values are audited as
  masked last-four only. Bank-change approval by a second person: see the question below.
- **Languages (Q6).** Five fixed languages from the old layout (Malayalam, Hindi, English, Tamil, Arabic) plus one free-text "Other";
  stored one row per language (`language_code`, read/write/speak), not a master.
- **Relatives (Q7).** The list holds the employee's relatives **registered as hospital patients**; `mrd_number` is required (it is the
  point of the section). `date_of_birth` is stored (optional) and age is derived; an `approx_age` column holds the age of rows whose
  date of birth is unknown. No benefit rule attached now; `mrd_verified` stays 0 until a BIS dataset exists.
- **Concurrency and history (Q8).** Each section save carries the row/section `updated_at`; a stale save is refused with "changed by
  someone else, reload". Removing a list item is `is_active = 0` with the old and new values in the audit row; separate history rows
  are not kept (rule 7 applies where history matters, e.g. placements; here the audit trail is the history).
- **Documents (Q9).** A `person_documents(id, person_id, kind, file_id, note, is_active)` table with a fixed kind list (Certificate,
  ID proof, Appointment letter, Experience letter, Other); ID proof documents are stored with the file engine's SENSITIVE level (both
  keys to open). Files are linked to the person's campus (every person has one), so the file engine's campus check applies. No retention
  rule yet (still an open business question).

6. **Bank-account changes:** one authorised HR user, fully audited with masked old and new values, is enough for now; a second
   approver is added when the approval engine is built.
7. **Scope of a person** (the security boundary in "my calls") is **confirmed**: the person's current employment term decides.
8. **My veto-able calls stand:** duplicate PAN/Aadhaar detection through a keyed hash; every sensitive section shows "Restricted"
   unless the user holds both keys.

## Correction found while planning (2026-11-22)
The file engine has no "SENSITIVE" file level (only `NORMAL` and `VIEW_ONLY`, plus a per-purpose right). ID-proof documents are therefore stored
under a purpose whose opening right is `HR.SENSITIVE.VIEW` and are `VIEW_ONLY`; the profile service enforces the two-key rule as well. Behaviour
for the user is as designed ("Restricted" without both keys). The master services also require their own view right, so the profile form gets its
select options from a new no-check `hrMasterService.listActive` (the calling screen has authorized the user).

Build plans: `plan-profile-1-foundation.md` (migration 0048), `plan-profile-2-lists.md` (0049), `plan-profile-3-sensitive.md` (0050, new
`PROFILE_ENCRYPTION_KEY`), `plan-profile-4-documents.md` (0051).
