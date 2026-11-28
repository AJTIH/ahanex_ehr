# Design — Global two-factor switch and Document-system step-up security

Status: **DRAFT — awaiting approval. No code is written until this is approved.**
Date: 2026-11-19 · Source: conversation with the owner · Size: project (three parts)

## Intent and why
The Document module holds files that must not be reachable by anyone who merely has a login. The owner wants
(1) an administrator switch for two-factor on the whole application login, and (2) a second, stricter gate on
the Document module: an OTP after login to enter it, a fresh OTP for secure files, per-user view / print /
download / send rights, one-time and time-limited access, and a traceable watermark on everything shown.
Sending a file to WhatsApp is a special right that only a super-rights user (SUPER_ADMIN/ADMIN) can grant, per user.

## Goals
- Admin can turn login two-factor on or off for the whole application (Part 1).
- Entering the Document module needs an OTP even when already signed in; unlock lasts a short window (Part 2).
- Files are marked secure / not secure. Secure files need a fresh OTP on every open (Part 2).
- Per-user rights, all off by default: view, print, download, send by email, send by WhatsApp (Part 2).
- Per-file, per-user grants: open once, or valid until a date/time. Checked on the server on every open (Part 2).
- Every viewed page is watermarked with a view UUID, user name, designation, time, IP, device/system info and
  approximate location; each view is audited with the same UUID (Part 3).
- Email and WhatsApp sending of a **secure one-time link**, not the file; recipient passes the same gate (Part 3).

## Non-goals / anti-goals
- Not preventing screenshots or photos of the screen; the watermark makes a leak traceable, nothing more.
- Not a separate login system for documents; no weakening of existing session/lockout rules.
- Not attaching files to WhatsApp/email: the file never leaves the system unprotected.
- Anti-goal: any path where a URL, a hidden button or a cached OTP grants access without a server check.

## Constraints (from CLAUDE.md)
Server-side per-record authorization; layering controller → service → repository; one transaction + audit row
per state change; files only via the shared file engine; new dependency, schema change and auth change each need
approval (this document is that request). Tests are written, not run, until approved. IP location on an internal
network is approximate (needs a decision, see open points).

## Approaches considered
**Global switch / OTP gate:** (a) extend existing auth, settings and file service — **chosen**; (b) separate
document login — rejected: duplicates session handling and doubles the attack surface.
**WhatsApp:** (A) Meta Cloud API; (B) **local gateway provider — chosen by the owner**; (C) wa.me click-to-chat —
rejected, the server can't send or track it. B means a paid third-party account; the message carries only a
secure link. The provider is kept behind one adapter (`src/lib/whatsapp/`) like `src/lib/sms/`, with a mock for
tests, so changing provider later is one file.

## Design (my calls unless stated)
**Part 1 — Global switch.** A setting `auth.mfa_global` (off / roles-only / everyone) in the existing settings
mechanism; `mfaStatus` consults it. Default stays today's behaviour (roles-only). Audited change, ADMIN-only.

**Part 2 — Gate and access.**
- `user_sessions` gains `doc_unlocked_until` (nullable DATETIME). Unlock = OTP via existing `otpService`
  (SMS, or TOTP if enrolled); sets it to now + `DOC_UNLOCK_MINUTES` (default 15). Every document action requires it.
- `documents`/file record gains `is_secure` (default 0). A secure open requires a fresh OTP challenge consumed
  by that single open (one-time, bound to user + file + session).
- New `document_user_rights` (user_id, can_view, can_print, can_download, can_send_email, can_send_whatsapp,
  granted_by, timestamps). `can_send_whatsapp` is writable only by SUPER_ADMIN/ADMIN.
- New `document_access_grants` (file, user, mode `ONCE|UNTIL`, expires_at, used_at, granted_by) — append-only;
  a use or revocation is a new row/flag, never an edit of history.
- `fileService.loadAuthorizedFile` becomes the single choke point: authenticated + permission + scope + unlocked
  + rights + grant + (secure → fresh OTP). Right-click/download blocking already exists in `protected-surface`.

**Part 3 — Watermark and sending.**
- Each view creates a `document_view_log` row with a UUID; the viewer draws it repeatedly with name,
  designation, timestamp, IP, user-agent/platform and location text. Location = IP lookup against an offline
  database (no per-view call to an outside service) — **new dependency, needs approval**.
- Send: creates a one-time, expiring link row (60-second open rule unchanged for the file itself); email via
  existing nodemailer; WhatsApp via the gateway adapter; both audited and rate-limited.

## Left to the builder
Exact table/column names under `doc/database/naming-standard.md`, migration numbering (next is 0034+), UI
layout within shadcn/master pattern, OTP message wording, test fixtures.

## Decisions from the owner (2026-11-19)
- 3: offline IP-geolocation package approved (e.g. `geoip-lite`; final choice at build time).
- 2: gateway provider not chosen yet; Parts 1–2 start without it, Part 3 sending waits for it.
- 4: 15-minute unlock window confirmed, admin-configurable.
- 1: not answered — proceeding with my default (**"everyone" forces two-factor for all users**); say so if wrong.

## Open points for the owner (superseded by the decisions above)
1. Global switch: does "everyone" **force** two-factor for all users, or only change the default for roles not
   already required? (My default: force when set to "everyone".)
2. Which gateway provider (name, account, API docs)? Needed before Part 3 sending is built; Parts 1–2 don't wait.
3. Approve one new dependency for offline IP geolocation (e.g. `geoip-lite`), or show IP only?
4. Unlock window length (default 15 min) and whether admin can change it.
