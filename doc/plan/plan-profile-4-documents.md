# Employee Profile 4 — Documents and Photo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are **written but not run** until the user approves; every "run" step says which command to hand to the user. The gates you run yourself are `npm run lint` and `NODE_ENV=production npx next build --webpack`. **Migrations are written but never applied by you**; show each to the user and wait. Plans live in `doc/plan/`. Do **not** use python (not installed): edit files with the Edit tool or node.

**Goal:** The **Documents** section (certificates, ID proofs, appointment and experience letters, other) and the **profile photo** in the header, both stored through the shared file engine — virus-scanned, encrypted, opened only through one-time links after a server-side permission check.

**Architecture:** Three new file-engine purposes (`PROFILE_PHOTO`, `PROFILE_DOCUMENT`, `PROFILE_ID_DOCUMENT`) registered in `src/features/file/constants/file-constants.js`; one table `person_documents` links a person to a stored file (`source_module = 'PERSON'`, `source_id = person_id`, no foreign key — rule 8, validated by the service). `profileDocumentService` is the owner service and delegates every byte to `fileService`. ID-proof documents use the purpose that requires the **sensitive** right and are **view-only**.

**Tech Stack:** Next.js 16 (JavaScript), React 19, shadcn/ui, zod, `mysql2/promise`, vitest, Playwright. **No new npm package.**

**Spec:** [`design-employee-profile.md`](./design-employee-profile.md) (approved 2026-11-22). **Correction to the design:** the file engine has no "SENSITIVE" level — only `SENSITIVITY.NORMAL` and `SENSITIVITY.VIEW_ONLY` plus a per-purpose `permission`; so "ID proof = sensitive" is implemented as a purpose whose `permission` is `HR.SENSITIVE.VIEW` with `VIEW_ONLY`. **Prerequisite:** Plan 1 built and applied. Plans 2 and 3 are not required. Read `src/features/file/services/fileService.js` (`upload`, `claim`, `requestAccess`, `openDownload`, `describe`, `remove`), `src/features/file/constants/file-constants.js` (`FILE_PURPOSES`, the `DOCUMENT` purposes) and how `src/features/document/**` uses them (the closest precedent) first.

## Global Constraints

- Everything in Plan 1's Global Constraints applies (person current-term scope, `HR.PROFILE.*`, audit in the same transaction, strict shadcn UI, no secrets in logs). **A URL never grants access**: files open only through the file engine's one-time 60-second link after a server-side check; the check for ID proofs requires **both keys** (`requireSensitive(actor, "HR.SENSITIVE.VIEW")`).
- New right `HR.PROFILE.DOCUMENT` (view and upload of ordinary profile documents), scope-aware, granted to `SUPER_ADMIN` and `ADMIN`. Viewing the Documents section needs `HR.PROFILE.VIEW`; seeing the ordinary document list needs `HR.PROFILE.DOCUMENT`; ID proofs additionally need both sensitive keys (without them the row shows "Restricted" and no file name or size).
- Purposes: `PROFILE_PHOTO` — extensions `png jpg jpeg webp`, max 5 MB, `permission: "HR.PROFILE.VIEW"`, `uploadPermission: "HR.PROFILE.EDIT"`, **NORMAL**; `PROFILE_DOCUMENT` — extensions `pdf png jpg jpeg webp docx`, max 25 MB, `permission: "HR.PROFILE.DOCUMENT"`, `uploadPermission: "HR.PROFILE.DOCUMENT"`; `PROFILE_ID_DOCUMENT` — same extensions, `permission: "HR.SENSITIVE.VIEW"`, `uploadPermission: "HR.PROFILE.DOCUMENT"`, `VIEW_ONLY`. Document kinds (fixed list): `CERTIFICATE`, `ID_PROOF`, `APPOINTMENT_LETTER`, `EXPERIENCE_LETTER`, `OTHER`; kind `ID_PROOF` always uses `PROFILE_ID_DOCUMENT`, every other kind `PROFILE_DOCUMENT`.
- Files are never deleted (the file engine's `deletable: false` convention for records): "Remove" sets `person_documents.is_active = 0`; the file stays and is no longer listed by default. **No retention rule** (still an open business question; recorded in `doc/plan/open-questions.md` as already open).
- The person's campus is the file's campus (every person has `campus_id`), so the file engine's campus-level check applies.
- At most 50 active documents per person (a bound, plain message). A photo replaces the previous one (the old photo's row/file stays, inactive).

## Review Focus

1. **ID proofs without both keys:** the list shows "Restricted" with no name/size, requesting access or opening a link is refused, even for a user who holds `HR.PROFILE.DOCUMENT`. → Tasks 2, 3.
2. **Another person's file:** passing a `fileId` or `documentId` that belongs to a different person (or to no person) to add/remove/open is refused; a file uploaded for one person cannot be attached to another. → Task 2.
3. **Wrong type or infected file:** a `.exe` renamed `.pdf`, an EICAR test file and an over-size file are refused by the engine and leave no `person_documents` row. → Task 2.
4. **Photo swap:** uploading a second photo makes it the current one, the header shows it, the old stays inactive; a non-image is refused. → Task 4.
5. **View without edit:** a VIEW-only user sees the section without Upload/Remove and the server refuses forged calls. → Tasks 3, 4.

## File Structure

```
database/migrations/0051_create_person_documents.sql      person_documents + right HR.PROFILE.DOCUMENT
src/features/file/constants/file-constants.js             + three purposes
src/features/profile/repositories/documentRepository.js
src/features/profile/services/profileDocumentService.js
src/features/profile/actions/document-actions.js
src/features/profile/components/{section-documents,profile-photo}.jsx
```
Modified: `profile-header.jsx` (real photo), `profile-page.js`, `profile-nav.jsx`, `permission-catalogue.js`, tests, `e2e/profile.spec.js`.

---

### Task 1: Migration 0051, purposes and right

**Files:** Create `database/migrations/0051_create_person_documents.sql`; Modify `src/constants/permission-catalogue.js` (`HR.PROFILE.DOCUMENT` + menu), `src/features/file/constants/file-constants.js` (the three purposes — read how `DOCUMENT`/`DOCUMENT_SECURE` are declared and whether the purposes also need entries elsewhere, e.g. the files settings page or `fileSettingsService`); Test `src/features/profile/integration/documents-schema.test.js`, `src/features/file/test/file-purposes.test.js` (extend if present).

**Interfaces — Produces:** `person_documents(id, person_id FK, kind ENUM('CERTIFICATE','ID_PROOF','APPOINTMENT_LETTER','EXPERIENCE_LETTER','OTHER'), file_id BIGINT UNSIGNED NOT NULL (the `stored_files` id; no FK is required but add one if `stored_files` is a real table in the same schema — check), title VARCHAR(150) NULL, note VARCHAR(300) NULL, is_photo TINYINT(1) DEFAULT 0, is_active TINYINT(1) DEFAULT 1, audit columns)`; index `(person_id, is_active)`; `HR.PROFILE.DOCUMENT` in the migration (`INSERT IGNORE permissions` + `role_permissions` for `SUPER_ADMIN`, `ADMIN`) and the catalogue.

- [x] **Step 1: Write tests (do not run):** the table exists; kind CHECK; FK to persons; `ADMIN` holds the new right, `VIEWER` not; the three purposes exist with exactly the extensions, sizes, permissions and sensitivity in Global Constraints.
- [x] **Step 2: Write the migration, catalogue and constants** (header comment per the standard).
- [ ] **Step 3: GATE — show the migration to the user and wait.** Then `npm run db:migrate && npm run db:seed`. `npm run lint`.

---

### Task 2: The document service

**Files:** Create `documentRepository.js`, `profileDocumentService.js`, extend `list-validation.js` or create `document-validation.js`; Test `test/profile-document-{validation,service}.test.js`, `integration/document-repository.test.js`.

**Interfaces — Produces:**
- `profileDocumentService.list(actor, personId, { includeInactive })` — `requireProfileAccess(VIEW)`; for every row, ordinary kinds need `HR.PROFILE.DOCUMENT` in scope (else the list omits them and reports `hiddenCount`); `ID_PROOF` rows need `requireSensitive` — without both keys the row is returned as `{ id, kind: "ID_PROOF", restricted: true }` with **no title, note, file name or size** (Review Focus 1); bounded 50 + metadata from `fileService.describe(ids)`.
- `add(actor, personId, { kind, title, note, fileId })` — `HR.PROFILE.DOCUMENT` in scope (+ `requireSensitive` for `ID_PROOF`); the file must have been uploaded for the matching purpose **by this actor for this person** (`fileService.claim(actor, conn, [fileId], { fromPurpose, purpose, sensitivity, source: { module: "PERSON", id: personId } })` — read how `document` does it and mirror it); the 51st active row refused; inserts `person_documents`; audit `CREATE` (`entityType: "person_documents"`, kind and row id, **no file name**).
- `deactivate(actor, personId, documentId)`; `requestAccess(actor, personId, documentId, { mode })` → delegates to `fileService.requestAccess` **after** the same checks and after confirming the document belongs to `personId` (Review Focus 2); `setPhoto(actor, personId, { fileId })` — `HR.PROFILE.EDIT`; claims a `PROFILE_PHOTO` file, marks previous photo rows `is_photo = 0, is_active = 0`, inserts the new row with `is_photo = 1`; `getPhoto(actor, personId)` → `{ documentId } | null` for the header (needs `HR.PROFILE.VIEW`; the image itself is served by the file engine's one-time link).

- [x] **Step 1: Write tests (do not run):** `authorizationCases` for each method (VIEW/DOCUMENT/EDIT, scoped: other organization refused); **Review Focus 1:** each missing-key combination for `ID_PROOF` → restricted row without any metadata, `requestAccess` refused; **Review Focus 2:** a document or file id of another person refused; the same file cannot be claimed twice; **Review Focus 3:** engine refusals (mock `fileService.claim`/`upload` rejecting) leave no row; the 51st document refused; photo swap marks the old row inactive in the same transaction; audit rows contain kind and ids only; integration — real SQL for list/insert/deactivate and the photo swap.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/features/profile src/features/file`.

---

### Task 3: The Documents section

**Files:** Create `actions/document-actions.js` (`addDocumentAction`, `deactivateDocumentAction`, `openDocumentAction` — returns the one-time link, plus the upload path: look at how the Doc module's forms upload (`POST` route vs server action) and reuse the same mechanism with the new purposes), `components/section-documents.jsx`; Modify `profile-page.js`, `profile-nav.jsx`; Test `test/section-documents.test.jsx`.

**Interfaces — Produces:** `SectionDocuments` renders a `ProfileSection`-styled `Card` (no section Save: it acts per row) with a table (kind `Badge`, title, uploaded date, size, scan status), an **Upload** button (hidden without `HR.PROFILE.DOCUMENT`) opening a `Dialog` (kind `Select`, title `Input`, note `Textarea`, file picker, upload progress, clear error from the engine), **Open** (requests a one-time link, opens it in a new tab) and **Remove** (confirm); restricted ID-proof rows show a lock icon and "Restricted" only; "Show removed" `Switch`; empty state.

- [x] **Step 1: Write tests (do not run):** restricted rows render no title/file name; Upload/Remove absent when read-only (Review Focus 5); the dialog requires a kind and a file; an engine error message is shown; Remove asks for confirmation; Open calls the action and opens the returned link.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint`; vitest command to the user.

---

### Task 4: The photo in the header

**Files:** Create `components/profile-photo.jsx`; Modify `components/profile-header.jsx`; Test `test/profile-photo.test.jsx`, extend `e2e/profile.spec.js`.

**Interfaces — Produces:** `ProfilePhoto` (client): shows the current photo through a one-time link (requested on render via an action, re-requested when it expires; an `Avatar` with initials while loading or when none), and — with `HR.PROFILE.EDIT` — a small "Change photo" control (file picker restricted to `png jpg jpeg webp`, preview, upload, `notifySaved`). The header passes `canEdit`, `personId` and the current `documentId`.

- [x] **Step 1: Write tests (do not run):** initials when no photo; the control is absent when read-only; a non-image file is refused client-side with the plain message (the server also refuses — Review Focus 4); after success the new image replaces the old; e2e — upload a photo, see it in the header after reload, replace it, upload a `.txt` and see the refusal, upload and open an ID-proof document as an administrator with the sensitive switch, and see "Restricted" for a user without it (Review Focus 1).
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint` and `NODE_ENV=production npx next build --webpack`; hand the user the vitest and e2e commands.

---

### Task 5: Close-out

- [x] **Step 1:** `Version.MD` (feat(hr): employee profile documents and photo — certificates, ID proofs (restricted to users with sensitive-data access), letters, and the profile photo through the secure file engine; right `HR.PROFILE.DOCUMENT`; migration `0051`) and the Phase 1 checklist line; pending: migration gate, tests not run, retention rule still open.
- [x] **Step 2:** tick this plan's boxes; lint and build pass; hand the user `npm test`, `npm run test:integration`, `npx playwright test e2e/profile.spec.js`.
- [ ] **Step 3:** ask for an independent review (`/code-review`) of the whole profile feature (Plans 1-4) before the old-data import slice is planned.
