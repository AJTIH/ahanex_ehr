# Document Step-Up Security — Part 3 Implementation Plan (watermark and sending)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans-lite (or subagent-driven-development). Steps use checkbox syntax.

**Goal:** Every file view carries a traceable watermark (view UUID, user, role, time, IP, approximate location, device) that is also stored; a user with the right can send a document link to another user by e-mail or WhatsApp.

**Architecture:** The server builds the watermark and the view record inside the same transaction that issues the open link (`fileService.requestAccess`), and returns the watermark lines to the viewer. Sending is a notification: it carries a link, never the file, and the recipient must sign in, unlock Documents and pass every existing check (permission, rights, grant, per-file OTP). WhatsApp goes through one adapter file with a mock driver, like `src/lib/sms/`.

**Tech Stack:** Next.js server actions, mysql2, nodemailer (existing), `geoip-lite` (new, **approved by the owner 2026-11-19**, offline database), vitest.

**Spec:** `doc/plan/design-dms-step-up-security.md`; builds on `doc/plan/plan-dms-step-up-security.md` (Parts 1–2, built).

## Global Constraints
- Same as Parts 1–2: Controller → Service → Repository; one transaction + audit row per state change; server-side authorization; tests written, not run; no `git add`/`commit`; `npm run lint` + `npm run build` at the end; update `Version.MD` and the phase checklist.
- Migrations continue after `0037`. No secrets or full OTPs in audit rows; WhatsApp gateway credentials only in `.env` (and `.env.example`).
- A watermark cannot stop a screenshot; it makes a leak traceable (design, non-goals).

## Open points (need the owner before the tasks that depend on them)
1. **Designation.** A user account is not linked to an employee (CLAUDE.md rule 1; no link exists yet), so a user's *designation* cannot be looked up. **My default: show the user's role name(s) (e.g. "Administrator") labelled "Role".** A real designation needs the HR link decided first.
2. **Recipients.** My default: **internal users only**, chosen from a list, using the e-mail / mobile on their own record (never a typed address, so a file cannot be mailed to an outsider). External recipients would need a different, riskier design.
3. **WhatsApp gateway provider** (name, API docs, account). Task 3 builds the adapter and mock only; the real driver is one file once this is known.
4. **IP and location.** The IP is `unknown` unless `TRUST_PROXY=true` (existing rule). On an internal network the location is "Internal network"; only public IPs get a city/country. Confirm that is acceptable.

## File Structure
Create: `database/migrations/0038_create_document_view_log.sql`, `0039_create_document_shares.sql`; `src/lib/security/view-context.js`; `src/features/document/{repositories/documentViewRepository.js,services/documentViewService.js,repositories/documentShareRepository.js,services/documentShareService.js,actions/document-share-actions.js,components/document-share-dialog.jsx}`; `src/lib/whatsapp/{whatsapp-sender.js}`.
Modify: `src/features/file/services/fileService.js`, `src/app/api/files/[id]/access/route.js`, `src/features/file/components/{file-viewer-dialog.jsx,stored-file-actions.jsx}`, `src/lib/mail/mailer.js`, `.env.example`, `package.json` (geoip-lite).

---

### Task 1: View context and watermark record
**Files:** Create migration `0038` (`document_view_log`: `id`, `view_uuid CHAR(36) UNIQUE`, `file_id`, `user_id`, `session_id`, `role_names VARCHAR(200)`, `ip VARCHAR(45)`, `location VARCHAR(120)`, `device VARCHAR(160)`, `user_agent VARCHAR(255)`, `created_at DATETIME(3)`; append-only), `view-context.js`, `documentViewRepository.js`, `documentViewService.js`; modify `fileService.js`, access route; Tests `src/lib/security/test/view-context.test.js`, `src/features/document/test/document-view-service.test.js`, integration `document-view-repository.test.js`.

**Interfaces:**
- `describeClient({ ip, userAgent }) → { ip, location, device }` in `view-context.js` (pure): `device` = browser + OS from the user agent by simple patterns, "Unknown device" otherwise; `location` = `"Internal network"` for private/loopback/`unknown` IPs, else "City, Region, Country" from `geoip-lite`, else `"Unknown location"`. Never throws.
- `documentViewService.record(actor, file, conn) → { viewUuid, lines: string[] }` — generates `crypto.randomUUID()`, reads role names from `actor`, inserts the row, and returns the watermark lines: (1) `View <uuid>`, (2) `<displayName> · <roles>`, (3) `<UTC+05:30 time>`, (4) `IP <ip> · <location>`, (5) `<device> · <hostname>`.
- `fileService.requestAccess` calls `documentViewService.record` inside its transaction **only for `docGate` purposes** and returns `watermark: string[]`; the audit summary for the open gains `view <uuid>`.

- [ ] **Step 1: Tests (RED)** — `describeClient`: `10.1.2.3`, `192.168.0.9`, `127.0.0.1`, `unknown` → `"Internal network"`; a public IP with the geoip module mocked → `"Kochi, KL, IN"`; Chrome-on-Windows, Safari-on-iPhone and empty user agents map to readable devices; garbage input never throws. `documentViewService.record`: UUID v4 shape, five lines, the first contains the UUID, no line is longer than 120 characters, row inserted with the caller's `conn`, two calls give different UUIDs. `fileService`: a document file's access response carries `watermark`; another module's file does not and writes no view row; a refused open writes no view row.
- [ ] **Step 2: Implement** migration, repository (`insertView(row, conn)`), `view-context.js` (new dependency `geoip-lite`: ask for the install command to be run or run it only with approval), service, and the `requestAccess` wiring + route passthrough.
- [ ] **Step 3: Viewer** — `FileViewerDialog` gets `watermarkLines` and repeats all five lines in the existing diagonal pattern (replacing the `viewerName · time` stamp for document files; other modules keep the old stamp). `StoredFileActions` passes `info.watermark`.
- [ ] **Step 4:** write the tests above plus a viewer test (all five lines rendered; the UUID is in the DOM; nothing clickable). Do not run them.

### Task 2: Send a link by e-mail
**Files:** Migration `0039` (`document_shares`: `id`, `document_id`, `sent_by`, `recipient_user_id`, `channel ENUM('EMAIL','WHATSAPP')`, `status ENUM('SENT','FAILED')`, `created_at`; append-only); `documentShareRepository.js`, `documentShareService.js`, `document-share-actions.js`, `document-share-dialog.jsx`; modify `mailer.js`, document detail page, `document-validation`-style schema in `document-access-validation.js`; Tests unit + integration + component.

**Interfaces:**
- `sendMail({ to, subject, text }) → Promise<boolean>` — now returns `true` when delivered (still never throws); existing callers ignore the value.
- `documentShareService.send(actor, { documentId, recipientUserId, channel })` — requires `requireDocUnlocked`, the actor's `DOC.DOCUMENT.VIEW`, `assertFileRight(actor, "sendEmail" | "sendWhatsapp")`, a document in the actor's campus; **the recipient must be an active user in the same campus who could open it** (holds `DOC.DOCUMENT.VIEW`, and `DOC.DOCUMENT.SECURE` if the document is secure) — otherwise refuse so nothing is sent about a document the recipient cannot open; sends the link `<APP_URL>/doc/documents/<id>` with the document **number and title only** (no file, no content); stores one `document_shares` row (`SENT` / `FAILED`) and one audit row; rate limit 20 sends per user per hour (`DOC_SHARE`).
- `documentShareService.recipients(actor, { documentId, q })` — bounded (20) search of eligible users by name.
- [ ] **Step 1: Tests (RED)** — refused without the send right, when locked, for a recipient who lacks the document right or the secure right, for a document of another campus; the message contains the number and title and the link but never a file name, size or content; the address used is the recipient's own record, never input; a mail failure records `FAILED` and returns a clear error; audit row has no address; rate limit reached → 429.
- [ ] **Step 2: Implement** as above; dialog is a shadcn `Dialog` with a recipient search and a channel `Select` showing only channels the actor holds.
- [ ] **Step 3:** tests written, not run.

### Task 3: WhatsApp adapter (provider pending)
**Files:** `src/lib/whatsapp/whatsapp-sender.js`; `.env.example`; Tests `src/lib/whatsapp/test/whatsapp-sender.test.js`.
**Interfaces:** `sendWhatsapp({ mobile, text }, { env, fetchImpl }) → Promise<void>` (throws `WhatsappError`); `WHATSAPP_DRIVER=mock|<provider>`; the **mock** driver appends to `WHATSAPP_MOCK_FILE` and is refused in production unless `ALLOW_INSECURE_TEST_BACKENDS=1` (same rule as SMS). `documentShareService` calls it for channel `WHATSAPP` using the recipient's `users.mobile`.
- [ ] **Step 1: Tests (RED)** — mock driver writes the message and number; production refuses the mock; an unknown driver throws; missing credentials throw a clear error naming the variable (never its value).
- [ ] **Step 2: Implement** the mock driver and the dispatcher. **The real provider driver is added when the owner names the provider; until then WhatsApp sending stays off in production** (the right can be set, sending reports "WhatsApp gateway is not configured").
- [ ] **Step 3:** tests written, not run.

### Task 4: E2E, docs, wrap-up
- [ ] `e2e/doc-watermark.spec.js`: open a document's file → five watermark lines visible, UUID matches a `document_view_log` row, a second open gives a different UUID; Viewer without the send right sees no Send button and the server refuses a forced request; send by e-mail to an eligible user → mock mail recorded, audit row, none for an ineligible one.
- [ ] `npm run lint`, `npm run build`; `Version.MD`, phase checklist, `.env.example`; list the test commands.

## Review Focus
- IP is `unknown` behind a proxy without `TRUST_PROXY=true`: watermark must still render ("IP unknown"), not break.
- Forged `X-Forwarded-For` must not change the watermark when `TRUST_PROXY` is off.
- A long display name or user agent must not overflow the watermark or the DB column (truncate).
- Sending to a user who cannot open the document must not reveal that the document exists beyond what the sender already sees.
- Mail/WhatsApp failure must never mark a share `SENT`, and must never leak provider error text to the user.

## Self-review
Covers design Part 3: UUID/user/role/time/IP/location/device watermark (T1), email and WhatsApp send of a link with the admin-only WhatsApp right already enforced by Part 2 (T2–3). Designation and external recipients are explicit open points with defaults, not silent assumptions.
