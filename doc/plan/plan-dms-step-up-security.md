# Global Two-Factor Switch and Document Step-Up Security — Implementation Plan (Parts 1–2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** An admin switch for login two-factor, an OTP gate on the Document module, per-open OTP for secure documents, per-user document rights and one-time / time-limited grants — all enforced on the server.

**Architecture:** Extend what exists: `mfaStatus` gets a global mode; `otpService` gets a *purpose* so the same SMS/TOTP machinery serves login, module unlock and per-file opens; `fileService.requestAccess` stays the single choke point and gains the unlock / rights / grant / secure-OTP checks.

**Tech Stack:** Next.js 16 server actions, mysql2 (no ORM), zod, shadcn/ui, vitest (unit + integration). No new dependency in this plan (geoip and the WhatsApp adapter belong to Part 3).

**Spec:** `doc/plan/design-dms-step-up-security.md`. Part 3 (watermark UUID/IP/location, email/WhatsApp send, geoip package) is a **separate plan**, written once the gateway provider is named.

## Global Constraints
- Controller (action) → Service → Repository; business rules only in services (CLAUDE.md rule 4).
- Every state change: `withTransaction()` + `auditService.record()` in it; audit never holds secrets or OTP codes.
- Schema, auth and permission changes each need approval — **this plan is the request**; migrations below are numbered after the current last file `0033`.
- Authorization on the server per record; hiding UI is never authorization.
- **Tests are written, not run**, and **no `git add`/`commit`** unless asked (CLAUDE.md). Finish with `npm run lint` + `npm run build`, tick `doc/plan/phase-1-platform-foundation.md`, add a `Version.MD` entry.
- Login page design (`src/app/login/`) must not change. shadcn components only; `.env.example` kept in sync.

## Review Focus
- User in mode "everyone" with no mobile and no authenticator → must land in TOTP enrolment, never locked out.
- Mode "off" while a role is in `MFA_REQUIRED_ROLES` or a user enabled TOTP → requirement really off, audited.
- OTP issued for login must not unlock documents, and a document OTP must not mark the session `mfa_verified`.
- Secure-file OTP is single-use: a second open, another file id, or another session with the same code is refused.
- Unlock expired mid-view (15 min) → next file request is refused server-side, not just hidden in UI.
- A `ONCE` grant used by two concurrent requests → exactly one succeeds.
- Existing users who hold `DOC.DOCUMENT.VIEW` before the migration keep view access (backfill), nobody gains download/print/send.

## File Structure
Create: `database/migrations/0034_create_app_settings.sql`, `0035_doc_unlock_and_otp_purpose.sql`, `0036_create_document_user_rights.sql`, `0037_create_document_access_grants.sql`; `src/features/auth/{repositories/appSettingsRepository.js,services/appSettingsService.js,pages/security-settings-page.js}`; `src/features/document/{repositories/documentAccessRepository.js,services/documentAccessService.js,actions/document-access-actions.js,pages/doc-unlock-page.js,pages/document-access-page.js}`; `src/app/(portal)/(settings)/settings/security/page.js`; `src/app/(portal)/(doc)/doc/unlock/page.js`; `src/app/(portal)/(doc)/doc/access/page.js`.
Modify: `src/lib/auth/mfa-status.js`, `src/lib/auth/current-user.js`, `src/features/auth/services/{authService,otpService}.js`, `src/features/auth/repositories/otpRepository.js`, `src/features/file/services/fileService.js`, `src/constants/{nav.js,permission-catalogue.js}`, `src/app/(portal)/(doc)/layout` (or doc page gate), `.env.example`.

---

### Task 1: Global two-factor mode (Part 1)
**Files:** Create migration `0034` (`app_settings`: `setting_key VARCHAR(80) PK, setting_value VARCHAR(255), updated_by BIGINT UNSIGNED NULL FK users, updated_at DATETIME(3)`), `appSettingsRepository.js`, `appSettingsService.js`; modify `mfa-status.js`, `current-user.js`, `authService.js`, `permission-catalogue.js`; Test `src/lib/auth/test/mfa-status.test.js`, `src/features/auth/test/app-settings-service.test.js`.

**Interfaces:**
- Produces: `appSettingsRepository.get(key, conn?) → string|null`, `set({key,value,updatedBy}, conn)`; `appSettingsService.getMfaMode() → "OFF"|"ROLES"|"EVERYONE"` (default `"ROLES"`, 5 s cache on `globalThis`), `appSettingsService.saveMfaMode(actor, {mode}) → {ok:true}`, `getDocUnlockMinutes() → number` (key `doc.unlock_minutes`, default 15, allowed 1–120) and `saveDocUnlockMinutes(actor,{minutes})` (used by Task 2).
- `mfaStatus({..., globalMode = "ROLES"})`: `OFF` → `mfaRequired:false, mfaPending:false`; `EVERYONE` → required for all; `ROLES` → today's rule unchanged. `mfaState` rule unchanged (`ENROL` when nothing is set up).
- New permission `SETTINGS.SECURITY.MANAGE` (SUPER_ADMIN/ADMIN only); services call `requirePermission`.

- [ ] **Step 1: Write failing tests** — in `mfa-status.test.js`: `OFF` with `roleCodes:["ADMIN"], requiredRoles:["ADMIN"]` → `mfaRequired === false`; `EVERYONE` with empty roles → `mfaRequired === true, mfaState === "ENROL"`; omitted `globalMode` behaves as `ROLES`. In the service test: `saveMfaMode` rejects `"MAYBE"` (zod), rejects an actor without the permission, writes one audit event with old and new mode.
- [ ] **Step 2: Run** `npx vitest run src/lib/auth/test/mfa-status.test.js` (only when approved) — expected FAIL.
- [ ] **Step 3: Implement** the migration, repository, service (audit `SETTINGS_UPDATED`, summary names modes only), `mfaStatus` change, and pass `globalMode: await appSettingsService.getMfaMode()` at both call sites (`current-user.js:24`, `authService.js:86`).
- [ ] **Step 4: Run tests** — expected PASS.

### Task 2: Settings → Security page
**Files:** Create `security-settings-page.js`, `settings/security/page.js`; modify `nav.js` (Settings group, one entry); Test `src/features/auth/test/security-settings-page.test.jsx`.
**Interfaces:** Consumes `appSettingsService` (Task 1). Produces server actions `saveMfaModeAction(data)`, `saveDocUnlockMinutesAction(data)` in `src/features/auth/actions/security-actions.js` (`runAction` → one service call → `revalidatePath("/settings/security")`).
- [ ] **Step 1: Test** — page renders three radio choices (Off / Required roles only / Everyone) with the current mode checked, plus a number field for unlock minutes; choosing "Off" shows a warning text before saving.
- [ ] **Step 2: Implement** with shadcn `RadioGroup`, `Field`, `Alert` (generate missing shadcn parts; ask before any new npm package they would pull in).
- [ ] **Step 3: Verify** test passes; page 403s for a user without the permission.

### Task 3: OTP purpose + document unlock (Part 2a)
**Files:** Migration `0035`: `user_otp_challenges` ADD `purpose ENUM('LOGIN','DOC_UNLOCK','DOC_FILE') NOT NULL DEFAULT 'LOGIN'`, `file_id BIGINT UNSIGNED NULL`, `verified_at DATETIME(3) NULL`; `user_sessions` ADD `doc_unlocked_until DATETIME(3) NULL`. Modify `otpRepository.js`, `otpService.js`, `current-user.js` (expose `docUnlockedUntil`), `src/lib/auth/session` query; Create `documentAccessService.js` (unlock part), `doc-unlock-page.js`, route `doc/unlock`; Test `otp-service.test.js`, `document-access-service.test.js`, integration `otp-repository.test.js`.

**Interfaces:**
- `otpService.send(user, { purpose = "LOGIN", fileId = null } = {})`, `otpService.verify(user, input, { purpose = "LOGIN", fileId = null } = {})` — existing callers unchanged. For `purpose !== "LOGIN"` a code may go to the user's mobile when one is on file (does **not** require `otp_enabled`); if the user has TOTP enrolled they may enter an authenticator code instead. A verified non-LOGIN challenge **never** sets `mfa_verified_at`.
- `documentAccessService.unlock(actor, {code}) → {unlockedUntil}` — verifies a `DOC_UNLOCK` code, sets `user_sessions.doc_unlocked_until = UTC_TIMESTAMP(3) + INTERVAL minutes`, audits `DOC_UNLOCKED`.
- `requireDocUnlocked(actor)` in `src/lib/auth/authorization.js`: throws `errors.forbidden("Enter your one-time code to open Documents.", {code:"DOC_LOCKED"})` unless `actor.docUnlockedUntil > now`.
- `documentAccessService.lock(actor)` clears it (button in the Doc topbar; also cleared on logout/session revoke automatically since it lives on the session row).
- [ ] **Step 1: Tests** — unlock with a correct code sets the window ≈ configured minutes; wrong code increments attempts and refuses; a `DOC_UNLOCK` code cannot satisfy `LOGIN` verify and vice-versa; expired window → `requireDocUnlocked` throws; verifying a doc code leaves `mfa_verified_at` unchanged.
- [ ] **Step 2: Implement** migration + repository filters on `purpose`; every `otpRepository` finder gains a `purpose` argument defaulting to `'LOGIN'`.
- [ ] **Step 3: Gate** — `requireDocUnlocked` is called first in every `documentService` method, `fileService.requestAccess/openDownload/upload` for purposes `DOCUMENT*`, and the `(doc)` layout redirects to `/doc/unlock` when locked (UX only; services are the authority). Unlock page uses the existing OTP form components with `purpose` passed through.
- [ ] **Step 4: Run tests** — PASS.

### Task 4: Per-user document rights (Part 2b)
**Files:** Migration `0036` `document_user_rights(user_id PK FK, can_view, can_print, can_download, can_send_email, can_send_whatsapp TINYINT(1) DEFAULT 0, updated_by, updated_at)` **plus a backfill**: insert `can_view=1` for every user currently holding `DOC.DOCUMENT.VIEW`; create `documentAccessRepository.js` (rights part), extend `documentAccessService.js`, `document-access-actions.js`, `document-access-page.js` (`/doc/access`, permission `DOC.ACCESS.MANAGE`); modify `fileService.js`, `permission-catalogue.js`; Tests unit + integration.

**Interfaces:**
- `documentAccessService.getRights(userId) → {canView,canPrint,canDownload,canSendEmail,canSendWhatsapp}` (missing row → all false).
- `documentAccessService.saveRights(actor, userId, rights)` — needs `DOC.ACCESS.MANAGE`; **`canSendWhatsapp` may only be changed when the actor holds role SUPER_ADMIN or ADMIN** (else `errors.forbidden`); audit old → new values.
- `fileService.requestAccess(actor, id, {mode})` additionally requires `canView` for `mode:"view"` and `canDownload` for `mode:"download"`, ANDed with the existing global file-action switches and view-only sensitivity. `canPrint` is returned to the viewer as a prop; the viewer keeps printing blocked unless it is true (watermarked canvas print only).
- [ ] **Step 1: Tests** — user with no row is refused view; `canDownload:false` refused download but allowed view; non-admin saving `canSendWhatsapp:true` refused; backfill leaves a VIEW-holder able to view and unable to download (integration).
- [ ] **Step 2: Implement**; access page is a master-style list of users with five `Switch`es (follow `master-crud-pattern`).
- [ ] **Step 3: Run tests** — PASS.

### Task 5: Grants and secure-file OTP (Part 2c)
**Files:** Migration `0037` `document_access_grants(id, document_id, user_id, mode ENUM('ONCE','UNTIL'), expires_at DATETIME(3) NULL, used_at DATETIME(3) NULL, revoked_at DATETIME(3) NULL, granted_by, created_at)` (rows never deleted); extend repository/service/actions/page; modify `fileService.requestAccess`, secure-document open UI to prompt for the code; Tests unit + integration.

**Interfaces:**
- `documentAccessService.grant(actor, {documentId, userId, mode, expiresAt}) → {id}`; `revoke(actor, grantId)`; both need `DOC.ACCESS.MANAGE` and audit. `UNTIL` requires a future `expiresAt`.
- `documentAccessRepository.consumeGrant({documentId,userId}, conn) → boolean` — for `ONCE`: `UPDATE … SET used_at = UTC_TIMESTAMP(3) WHERE … AND used_at IS NULL AND revoked_at IS NULL` and returns `affectedRows === 1`; for `UNTIL`: succeeds while `expires_at > UTC_TIMESTAMP(3)` and not revoked.
- **Assumption to confirm:** grants apply to **secure documents only**; a non-admin opener needs `DOC.DOCUMENT.SECURE` (existing) **and** a live grant. SUPER_ADMIN/ADMIN are exempt.
- Secure open: UI calls `otpService.send(user,{purpose:"DOC_FILE",fileId})`, then `documentAccessService.verifyFileOtp(actor,{fileId,code})` (marks the challenge `verified_at`); `requestAccess` for purpose `DOCUMENT_SECURE` consumes it with `UPDATE … SET used_at … WHERE verified_at IS NOT NULL AND used_at IS NULL AND file_id=? AND session_id=?` inside the same transaction as the grant consume, then issues the 60-second link.
- [ ] **Step 1: Tests** — two concurrent `ONCE` consumes → exactly one true; expired `UNTIL` refused; revoked refused; secure open without a verified code refused; same code reused refused; code for file A refused for file B; non-admin with `SECURE` right but no grant refused; every refusal is audited and leaks no document title.
- [ ] **Step 2: Implement** as above in one `withTransaction`.
- [ ] **Step 3: Run tests** — PASS.

### Task 6: E2E, docs, wrap-up
**Files:** `e2e/security-global-mfa.spec.js`, extend `e2e/documents.spec.js`; update `doc/plan/phase-1-platform-foundation.md`, `Version.MD`, `.env.example` (`DOC_UNLOCK_MINUTES` default only if env fallback is wanted).
- [ ] **Step 1:** write e2e: admin sets "Everyone" → a plain user is sent to MFA enrol; opening `/doc/documents` redirects to `/doc/unlock`; a secure file shows the code prompt. Use the mock SMS (`mockSms`) — never a real gateway.
- [ ] **Step 2:** `npm run lint` and `npm run build`; report the test commands for the user to run (`npm test`, `npm run test:integration`, `npm run test:e2e`).

## Self-review
Spec coverage: global switch (T1–2), module OTP + 15 min configurable (T2–3), secure/not-secure + per-open OTP (T3, T5), per-user view/print/download/send rights and admin-only WhatsApp grant (T4), one-time/time-based grants (T5), right-click/download blocking (already present, unchanged). Part 3 items deliberately excluded. Names (`requireDocUnlocked`, `consumeGrant`, `getMfaMode`) are used consistently across tasks.
