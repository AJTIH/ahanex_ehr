# Employee Profile 3 — Statutory and Bank (sensitive) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are **written but not run** until the user approves; every "run" step says which command to hand to the user. The gates you run yourself are `npm run lint` and `NODE_ENV=production npx next build --webpack`. **Migrations are written but never applied by you**; show each to the user and wait. Plans live in `doc/plan/`. Do **not** use python (not installed): edit files with the Edit tool or node. **A new environment variable (`PROFILE_ENCRYPTION_KEY`) is part of this plan: it is approved in the design; the owner creates and backs up the production value.**

**Goal:** The **Statutory** (PAN, Aadhaar, passport, licence, PF, UAN, ESI, NPS, LWF) and **Bank** (bank, branch, account number, IFSC, salary type) sections of the profile: encrypted at rest, masked on screen, behind the existing two-key rule, with audited reveal, duplicate PAN/Aadhaar detection and a per-section Save.

**Architecture:** A small `profileCrypto` module (AES-256-GCM, versioned values `v1:iv:tag:cipher`, keyed HMAC for duplicate detection, masking) modelled on `src/lib/storage/file-crypto.js` and the MFA secret encryption. Two restricted tables hold the encrypted values plus a clear `last4` for masking. Services call `requireSensitive` (role right **and** the user's `sensitive_access` switch) and `auditSensitiveRead`; values leave the server only through an explicit, audited **Reveal**.

**Tech Stack:** Node `crypto` (built in), Next.js 16 (JavaScript), React 19, shadcn/ui, zod, React Hook Form, `mysql2/promise`, vitest, Playwright. **No new npm package.**

**Spec:** [`design-employee-profile.md`](./design-employee-profile.md) (approved 2026-11-22: full Aadhaar encrypted; `PROFILE_ENCRYPTION_KEY` agreed; bank change by one authorised user, audited; duplicate detection by keyed hash; sensitive sections show "Restricted" without both keys). **Prerequisites:** Plan 1 built and applied (`profileAccess`, `ProfileSection`, optimistic lock, page). Plan 2 is **not** required. Read `doc/development/security-standard.md` §5/§6 and `src/lib/auth/sensitive.js` first.

## Global Constraints

- **Two keys, always:** every read **and** every save of these sections needs `requireSensitive(actor, "HR.SENSITIVE.VIEW")` (role right in scope + `users.sensitive_access`) **and** `HR.PROFILE.VIEW` / `HR.PROFILE.EDIT` for the person's scope (Plan 1 `requireProfileAccess`). Without both keys the section renders **"Restricted"** and **no value, no last-four, and no query of the restricted tables** reaches the browser or even the page's server code.
- **No sensitive value anywhere but the encrypted column and an explicit Reveal response:** never in audit rows (field **names** and masked last-four only), logs, URLs, notifications, error messages, test snapshots, or `console` output. Reveal returns the plain value in the action result for that request only; it is not cached and not stored client-side beyond component state that clears on navigation or after 60 seconds.
- **Encryption:** `PROFILE_ENCRYPTION_KEY` = 32 random bytes, base64. Stored format `v1:<iv b64>:<tag b64>:<cipher b64>` (the `v1` prefix is the key id so a later rotation can re-encrypt in place). A missing or malformed key **fails closed** (`profileCrypto` throws; the sections show a safe error; nothing is saved in plain text). `.env.example` carries a **fixed development/test key**; the test setup sets the same. `last4` columns hold the last four characters in clear for masking (`••••1234`); a value shorter than four characters stores what exists.
- **Duplicate detection:** PAN and Aadhaar also store `*_hash` = `HMAC-SHA256(key, normalised value)` hex (normalised: upper-case, spaces/hyphens removed). A save whose hash exists on **another person** is refused with `errors.conflict("This number is already recorded for another person.")` — naming no value and no person. No search by number exists or is added.
- **Formats:** PAN `^[A-Z]{5}[0-9]{4}[A-Z]$`; Aadhaar 12 digits (spaces allowed on input), not starting 0 or 1; passport `^[A-Z][0-9]{7}$`; IFSC `^[A-Z]{4}0[A-Z0-9]{6}$`; account number 6–20 digits; UAN 12 digits; PF/ESI numbers ≤ 30 chars alphanumeric with `/ -`; NPS/LWF numbers ≤ 30.
- Optimistic lock per section (Plan 1); old and new values are audited as **masked last-four only** (and booleans/status as they are); bank changes need no second approver (owner decision).
- UI strict shadcn, theme tokens, light/dark/mobile; the section is a `ProfileSection`.

## Review Focus

1. **A user with only one key** (role right without the switch, or the switch without the role right, or the role right for another organization): gets "Restricted", the restricted tables are never read, and a forged save is refused. → Tasks 3, 4.
2. **No leak:** audit rows, error messages and thrown errors for a bad PAN, a duplicate Aadhaar and a failed decrypt contain no value; the value appears only in the Reveal result. → Task 3.
3. **Key trouble:** missing key, malformed key, a ciphertext with an unknown version prefix or a flipped byte (auth tag failure): fail closed with a generic error, never return garbage or plain text. → Task 1.
4. **Duplicates:** the same PAN with different spacing/case on two persons is refused; the same person re-saving their own number is not; a deactivated person's number still blocks. → Task 3.
5. **Stale save and double reveal:** a stale section save is refused; each Reveal writes its own audit row. → Task 3.

## File Structure

```
src/lib/profile/profile-crypto.js                           encrypt / decrypt / hash / mask (no I/O)
database/migrations/0050_create_person_sensitive.sql        person_statutory, person_bank
src/features/profile/repositories/sensitiveRepository.js
src/features/profile/services/{statutoryService,bankService}.js
src/features/profile/validations/sensitive-validation.js
src/features/profile/actions/sensitive-actions.js
src/features/profile/components/{sensitive-field,section-statutory,section-bank}.jsx
.env.example                                                PROFILE_ENCRYPTION_KEY (dev/test value)
```
Modified: `profile-page.js` (loads these sections only for users who pass `requireSensitive`), `profile-nav.jsx`, test setup, `doc/plan/runbook-*` note on the key.

---

### Task 1: The crypto module

**Files:** Create `src/lib/profile/profile-crypto.js`; Modify `.env.example`, the vitest setup that sets env for unit/integration tests (find where `MFA_ENCRYPTION_KEY` is set in tests and add the profile key the same way); Test `src/lib/profile/test/profile-crypto.test.js`.

**Interfaces — Produces (pure functions; key read from `process.env.PROFILE_ENCRYPTION_KEY` per call, injectable `env` for tests):** `encryptValue(plain, env?): string` (`v1:…`), `decryptValue(stored, env?): string` (throws the `PROFILE_CRYPTO` `AppError` on a missing/invalid key, unknown version, or failed auth), `hashValue(plain, env?): string` (HMAC-SHA256 hex of the normalised value), `normalise(kind, plain)` (PAN/Aadhaar/passport upper-case without spaces/hyphens), `last4(plain): string`, `maskValue(last4Value, length?): string` (`"••••1234"`), Failures throw `new AppError("Profile encryption is not available.", { code: "PROFILE_CRYPTO", status: 500 })` from `@/lib/errors` (the repo's error class; the "no classes" rule is about React class components). The message is always generic: it never contains a value, a key or a ciphertext.

- [x] **Step 1: Write tests (do not run):** round trip for each kind; two encryptions of the same value differ (random IV) and both decrypt; `hashValue("abcde1234f")` equals `hashValue(" ABCDE-1234-F ")` (normalised) and differs for a different value; a flipped byte in the cipher or tag, a `v9:` prefix, a missing key, a 31-byte key and a non-base64 key each throw the safe error whose message contains no value; `last4`/`maskValue` for short values; **no function logs or includes the plain text in an error message** (assert on the thrown message).
- [x] **Step 2: Implement** with `node:crypto` (`createCipheriv('aes-256-gcm')`, 12-byte IV, 16-byte tag, `createHmac('sha256')`); copy the base64 key parsing and validation approach from `src/lib/storage/file-crypto.js` `loadKeyring`.
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/lib/profile`. Tell the user how to create the production key (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`) and that it must be backed up **off the server**.

---

### Task 2: Migration 0050 — the restricted tables

**Files:** Create `database/migrations/0050_create_person_sensitive.sql`; Test `src/features/profile/integration/sensitive-schema.test.js`.

**Interfaces — Produces:**
- `person_statutory(person_id PK FK, pan_enc VARCHAR(255) NULL, pan_last4 CHAR(4) NULL, pan_hash CHAR(64) NULL, aadhaar_enc …, aadhaar_last4, aadhaar_hash, passport_enc, passport_last4, licence_enc, licence_last4, pf_status TINYINT(1), pf_no_enc, pf_no_last4, uan_enc, uan_last4, esi_status TINYINT(1), esi_no_enc, esi_no_last4, nps_status TINYINT(1), nps_no_enc, nps_no_last4, lwf_status TINYINT(1), lwf_no_enc, lwf_no_last4, created_at, updated_at DATETIME(3) ON UPDATE, created_by, updated_by)`; `UNIQUE (pan_hash)` and `UNIQUE (aadhaar_hash)` (NULLs do not collide).
- `person_bank(person_id PK FK, bank_id NULL FK banks, branch VARCHAR(150) NULL, account_no_enc, account_no_last4, ifsc VARCHAR(11) NULL, salary_type VARCHAR(30) NULL, audit columns)`.
- No new rights (the existing `HR.SENSITIVE.VIEW` and `HR.PROFILE.*`).

- [x] **Step 1: Write the integration test (do not run):** the tables exist; two persons with the same `pan_hash` fail with `ER_DUP_ENTRY`, two NULL hashes succeed; an FK to a missing person fails.
- [x] **Step 2: Write the migration** (header comment per the standard).
- [ ] **Step 3: GATE — show the migration to the user and wait.** Then `npm run db:migrate`. `npm run lint`.

---

### Task 3: Statutory and bank services

**Files:** Create `sensitiveRepository.js`, `sensitive-validation.js`, `statutoryService.js`, `bankService.js`; Test `test/sensitive-validation.test.js`, `test/{statutory,bank}-service.test.js`, `integration/sensitive-repository.test.js`.

**Interfaces — Produces:**
- `statutoryService.get(actor, personId)` → `{ restricted: boolean, updatedAt, fields: { pan: { present, last4 }, aadhaar: {…}, passport, licence, pf: { status, present, last4 }, uan, esi, nps, lwf } }` — runs `requireProfileAccess(VIEW)` **then** `requireSensitive`; on a missing key it returns `{ restricted: true }` **without reading** the restricted table (so call `requireSensitive` first and catch `FORBIDDEN` only for this mapping; any other error propagates); on success writes one `auditSensitiveRead({ entityType: "person_statutory", entityId: personId, fields: ["statutory"] })`.
- `statutoryService.reveal(actor, personId, field)` (`field` ∈ `pan|aadhaar|passport|licence|pf_no|uan|esi_no|nps_no|lwf_no`) → `{ value }`; both keys; its own `auditSensitiveRead` row naming the **field kind** (`["statutory:pan"]`) — never the value; refuses unknown fields.
- `statutoryService.save(actor, personId, input)` — `HR.PROFILE.EDIT` in scope **and** `requireSensitive`; `{ pan, aadhaar, passport, licence, pfStatus, pfNo, uan, esiStatus, esiNo, npsStatus, npsNo, lwfStatus, lwfNo, expectedUpdatedAt }` where each number is **optional: `undefined` = keep, `""` = clear, a string = replace** (so an unchanged masked field is never re-sent); validates formats; encrypts; computes `last4` and (PAN/Aadhaar) the hash; duplicate hash on another person → conflict; optimistic lock; one audit row `UPDATE` with **changed field names and masked old → new last-four**.
- `bankService.get / reveal / save` with the same contract (`account_no`; `bankId` from `hrMasterService.listActive(actor,"banks")`, active-or-unchanged; `ifsc`, `branch`, `salaryType` are not encrypted but are still returned only with both keys).

- [x] **Step 1: Write tests (do not run):** validation formats with accepted/refused examples for each rule in Global Constraints (PAN `ABCDE1234F` ok, `ABCDE12345` refused; Aadhaar `2345 6789 0123` ok, `0123…` refused; IFSC `SBIN0001234` ok; account 5 digits refused); service with mocked repo/crypto — **Review Focus 1:** each single-key combination (no switch; no role right; role right for another organization; VIEW but not EDIT) → `get` returns `restricted` and never calls the repository, `save` throws forbidden and never calls it; **Review Focus 2:** audit entries and thrown errors never contain the plain values (search the serialized calls); **Review Focus 4:** duplicate hash on another person → conflict message without value, same person re-saving is fine, formatting variants hash equal; keep/clear/replace semantics; **Review Focus 5:** stale save refused, each reveal audits separately; decrypt failure → generic error, no partial data; integration — encrypted columns are not plain text in the database (read the raw column and assert it starts with `v1:` and does not contain the value), unique hash, optimistic lock.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/features/profile src/lib/profile` and `npm run test:integration`.

---

### Task 4: The Statutory and Bank sections

**Files:** Create `actions/sensitive-actions.js` (`saveStatutoryAction`, `saveBankAction`, `revealStatutoryAction`, `revealBankAction`), `components/{sensitive-field,section-statutory,section-bank}.jsx`; Modify `profile-page.js`, `profile-nav.jsx`; Test `test/{sensitive-field,section-statutory,section-bank}.test.jsx`, extend `e2e/profile.spec.js`.

**Interfaces — Produces:** `SensitiveField` (client): props `{ id, label, present, last4, canEdit, onReveal(field), onChange }` — shows `••••1234` (or "Not recorded"), an **eye** `Button` ("Reveal") that calls `onReveal`, shows the plain value for 60 seconds then re-masks (clears on unmount), and a replace/clear control; an untouched field submits `undefined` (keep). `section-statutory` / `section-bank` render a `ProfileSection`; when the service says `restricted` the card shows a shadcn `Alert` "Restricted — ask an administrator for sensitive-data access" and **nothing else**. The page loads these two sections only after the service call (never preloads restricted data for users who lack the keys).

- [x] **Step 1: Write tests (do not run):** `SensitiveField` — masked by default, reveal shows the value then re-masks after 60 s (fake timers), unmount clears it, untouched submits keep; sections — restricted state shows only the alert (no inputs, no last-four), read-only without EDIT, conflict message with Reload, duplicate message shown; e2e — an administrator with the switch on sees masked values, saves a PAN, reveals it, the audit page shows `SENSITIVE_READ` rows with no value; a user without the switch sees "Restricted"; the same PAN on a second person is refused with the generic message.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint` and `NODE_ENV=production npx next build --webpack`; hand the user the vitest and e2e commands.

---

### Task 5: Close-out

- [x] **Step 1:** `Version.MD` (feat(hr): employee profile statutory and bank — PAN, Aadhaar, passport, licence, PF/UAN/ESI/NPS/LWF and bank details encrypted at rest, masked, two-key access with audited reveal, duplicate PAN/Aadhaar refused; **new setting `PROFILE_ENCRYPTION_KEY`**; migration `0050`) and the Phase 1 checklist line; pending: owner creates and backs up the production key **before** anyone saves a value; migration gate; tests not run.
- [x] **Step 2:** add a short "profile encryption key" section to an existing runbook or `doc/plan/` note (what it protects, how to create, back up, and that losing it makes the values unreadable); tick this plan's boxes; lint and build pass; hand the user `npm test`, `npm run test:integration`, `npx playwright test e2e/profile.spec.js`.
- [ ] **Step 3:** ask for an independent **security** review (`/security-review`) of the whole change before the feature is used with real data.
