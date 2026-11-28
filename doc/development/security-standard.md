# Security Standard

Version: 2.1 — implements concept-document §10 (Security and Audit Requirements)

## 1. Core rules

```
- Never commit passwords, API keys, database or Oracle credentials.
- Never expose server secrets to the client.
- Validate all external input (see api-standard.md).
- Validate and sanitize uploaded files.
- Use authentication for every protected route, API and Server Action.
- Use authorization for every protected business operation — on the server, for the specific record.
- Never trust role / permission / scope information sent by the client.
- Log security events (login success/failure, lockout, password change/reset, session revoke,
  permission change, sensitive-data access, document download).
- Do not log passwords, hashes, tokens, or sensitive personal data.
- Do not expose SQL/database errors to users (see api-standard.md).
```

> **Authentication answers "Who are you?" Authorization answers "What may you do, and on which
> campus / department / record?"**

Every protected operation checks both. Hiding a button is never authorization. Permission codes are
`MODULE.ACTION` (e.g. `USER.EDIT`, `TASK.ASSIGN`, `DOCUMENT.DOWNLOAD`, `HR.SENSITIVE.VIEW`,
`PAYROLL.RUN`); see [`../database/naming-standard.md`](../database/naming-standard.md).

## 2. Authentication (implemented)

- **DB-backed sessions** (`user_sessions`): the cookie holds a random token; only its **SHA-256 hash**
  is stored. A fresh token is issued at every login (no session fixation). The cookie is `httpOnly`,
  `SameSite=Lax`, `Secure` in production.
- **Two expiries**: a sliding **idle** window (`SESSION_IDLE_MINUTES`, default 30) and a hard
  **absolute** lifetime (`SESSION_ABSOLUTE_HOURS`, default 12). The DB row is authoritative; the cookie's
  own lifetime only bounds it. "Keep me signed in" off → browser-session cookie.
- **Revocation**: logout, password change, password reset and admin action revoke sessions
  (`revoked_at`, `revoked_reason`). Disabled / locked users are rejected on every request by
  `getCurrentUser()` — `src/proxy.js` is only an optimistic cookie gate.
- **Passwords**: Argon2id (`@node-rs/argon2`, 64 MiB / 3 iterations, at most 4 hashes in flight) over
  `HMAC-SHA256(NFKC(password), PASSWORD_PEPPER)`; stored as `pp1$` + the Argon2 string. A database-only
  leak cannot be cracked without the pepper (a server secret in `.env`, backed up off the server - lose it
  and peppered passwords stop working). Hashes made before the pepper (no `pp1$` prefix) or with weaker
  parameters still verify and are **re-hashed silently at the next successful login**
  (`passwordNeedsRehash`; a failed upgrade never blocks the sign-in). A dummy verification runs for unknown
  users so timing does not reveal account existence.
- **Password policy**: zod (`passwordSchema`) enforces 10-128 characters with upper, lower and digit;
  `validatePasswordPolicy()` adds what a schema cannot - no username / e-mail name inside the password, no
  entry from the offline common-password list (`lib/auth/common-passwords.js`), no NUL byte. It runs in
  change, reset and admin user creation. **Password history**: the new password may not equal the current
  one or any of the last `PASSWORD_HISTORY_DEPTH` (5) - hashes kept in `password_history`, written in the
  same transaction as the change or reset.
- **Lockout & rate limiting**: `LOGIN_MAX_FAILURES` (5) consecutive failures lock the account for
  `LOGIN_LOCK_MINUTES` (15); per-IP and per-user login limits, plus reset / change-password / two-factor
  limits, are stored in `rate_limits` keyed by **hashed** identifiers. One generic message for every login
  failure. **Client IP** (`lib/security/client-ip.js`): `X-Forwarded-For` is believed only when
  `TRUST_PROXY=true` (the app is reachable solely through a reverse proxy that sets it; extra proxies in
  `TRUSTED_PROXY_IPS`). Otherwise the IP is `unknown`, audit rows say so and per-IP limits are skipped (the
  per-user / per-e-mail limits still apply) - never let all visitors share one "unknown" bucket.
- **Password reset**: single-use token (hash stored, `RESET_TOKEN_MINUTES` expiry), generic response
  whether or not the account exists, all sessions revoked on use. With `SMTP_HOST` empty (development)
  the link is logged to the server console only. An administrator can also issue a **set-password link**
  (`purpose = INVITE`, `INVITE_TOKEN_HOURS` = 48): e-mailed to the user, or shown once for someone without a
  mailbox; it replaces earlier open links, only its hash is stored, and the audit row never holds the token.
- **First login**: seeded / admin-created accounts have `must_change_password`; the user is sent to
  `/change-password` before anything else (after the second factor, if one is due).
- **Two-factor authentication (TOTP)**: an authenticator app (RFC 6238, 6 digits / 30 s, one step of
  drift). Required for the role codes in `MFA_REQUIRED_ROLES` (default `SUPER_ADMIN,ADMIN`; empty = off);
  anyone who has enabled it is always asked. The secret is AES-256-GCM encrypted and the 8 recovery codes
  are stored as keyed hashes, both from `MFA_ENCRYPTION_KEY` (back it up off the server - lose it and every
  user re-enrols). Each time-step is accepted once (replay guard in `user_mfa.last_used_step`); a recovery
  code works once; attempts are rate-limited and audited. A session that owes the second factor
  (`user_sessions.mfa_verified_at` is NULL) is **half signed in**: `requireUser()` redirects to `/mfa` and
  `requireUserOrThrow()` refuses with `MFA_REQUIRED`; only `/mfa` and sign-out opt out. An administrator
  with `USER.EDIT` can reset a user's two-factor (their sessions end; never on your own account).
  Not yet available to API clients: `POST /api/auth/login` leaves a privileged session half signed in and
  there is no API verify endpoint - add one with the mobile app.
- **SMS OTP sign-in (second factor, per user)**: an administrator ticks **Allow OTP sign-in** on the Add / Edit user
  form (needs a 10-digit mobile number in `users.mobile`; off by default, so nobody is affected until it is
  switched on). After the password the user is half signed in (same mechanism as TOTP) and `/mfa` shows a **Send
  code** button; nothing is texted by merely opening the page. The code is 6 random digits (`crypto.randomInt`),
  valid 5 minutes, single use, at most 5 wrong tries per code, 60 s before a resend, 5 sends per hour and 10 checks
  per 15 min per user (`OTP_SEND`, `OTP_VERIFY`). Only a keyed HMAC of the code (bound to the user) is stored in
  `user_otp_challenges`, tied to the session it was sent for; a code from another session or user never works. It
  is sent only to the number on file - never to a number the caller supplies - and a send failure discards the
  code (fail closed). If the user also has an authenticator app, TOTP stays the default and "Send me an SMS code
  instead" is offered; a user with OTP but no authenticator uses SMS alone (no TOTP enrolment). Audited as
  `OTP_SENT` / `OTP_SEND_FAILED` / `OTP_FAILED` / `OTP_VERIFIED` with the number **masked** (`••••••3210`) - never
  the code or the full number. Turning OTP on revokes nothing: the user's open sessions start owing the code at
  their next request. The gateway call is `src/lib/sms/sms-sender.js`; its URL carries the account password, so it
  is never logged or returned. Settings live in `.env` (`SMS_*`, see `.env.example`); `SMS_DRIVER=mock` is for
  tests only and is refused in production. SMS is weaker than an authenticator app (SIM-swap, interception): keep
  TOTP for privileged roles.
- **Sessions screen**: `/account/sessions` lists the user's own live sessions and lets them end the others.
  Administrators with `SESSION.VIEW` / `SESSION.REVOKE` see everyone's live sessions at `/settings/sessions` and can end
  one (never their own; audited). Token hashes are never selected or shown.
- **Audit trail screen** (`/settings/audit`, `AUDIT.VIEW`): reads `audit_events` inside a date window of at most 90 days
  (default 7), 50 rows a page, with bound-parameter filters (event type, record type, actor, description; `LIKE`
  wildcards typed by a person are escaped). The repository can only insert and read: there is no update or delete path.
  Before / after values are fetched one entry at a time. The screen shows what is stored, and what is stored never holds
  passwords, hashes, tokens or sensitive values.
- **Access review** (`/settings/access-review`, `REVIEW.VIEW`, administrator roles): who holds which role, where and for
  which scope, with the sign-in options. It lists flags only - no password hash, mobile number or sensitive data.
- **Session cookie**: `httpOnly`, `SameSite=Lax`, `Secure` in production; with `COOKIE_SECURE=true` (HTTPS
  declared) the name gets the `__Host-` prefix, HSTS is sent and `upgrade-insecure-requests` is added. A
  plain-http LAN install keeps the unprefixed name (browsers reject `__Host-` over http).

## 3. Authorization

- **RBAC**: `users` → `user_role_assignments` (role + campus scope) → `roles` → `role_permissions` →
  `permissions`. Checked by `requirePermission()` / `requirePagePermission()` in `src/lib/auth/authorization.js`.
- **Permission catalogue**: every permission is listed once in `src/constants/permission-catalogue.js` (code
  `MENU.ACTION`: Access, View, Add, Edit, Run, plus named rights such as Revoke); the seed and the role editor both read
  it. **Access** (`USER.ACCESS`, `ROLE.ACCESS`, `FILE.ACCESS`, `BIS.FETCH.ACCESS`) only opens a menu: it shows the
  sidebar / Settings / search entry and lets the page render. It is never enough to read or change data - the service
  still checks View / Add / Edit / Run per operation, so hiding a menu is convenience and the server check is the control.
- **Scopes on assignments** (`user_role_assignments.scope_type` / `scope_id`): a role is held for the whole campus
  (`CAMPUS`), one organization, one department, or the user's own records (`SELF`). `hasPermission` /
  `requirePermission` mean campus-wide only - a scoped assignment never satisfies them, so it cannot widen existing
  administration checks. Data owned by an organization, department or person is read through
  `src/lib/auth/scope.js`: `requireScope(user, code)` (audited denial) returns the scope, then `scopeSql(scope, columns)`
  adds the parameterised `WHERE` to the list query, or `scopeAllows(scope, record)` checks one record. A record in a
  department is covered by an organization scope when the query also knows its organization. There is no foreign key on
  `scope_id`: the assigning service checks that the organization / department exists, is active and is on the campus.
- **Sensitive employee data needs two keys** (bank details, government IDs, medical and disciplinary records, salary):
  (1) a role holding `HR.SENSITIVE.VIEW` / `PAYROLL.VIEW`, within a scope that covers the record, and (2) the user's own
  switch `users.sensitive_access` ("Allow sensitive-data access"). A role alone opens nothing and the switch alone opens
  nothing. Only a Super Administrator or Administrator held for the whole campus may change the switch (the form hides it
  from everyone else and the service refuses and audits the attempt). Services that return these fields call
  `requireSensitive()` and write one `SENSITIVE_READ` audit row per read with `auditSensitiveRead()` - the row names the
  record and the kind of data, never a value (`src/lib/auth/sensitive.js`). The two rights are never given to the Viewer
  role or a new role by default.
- **Data scope** (own record / own department / campus / organization) is enforced in the **service and
  repository query** — the WHERE clause is scoped, not filtered afterwards in JS.
- **Grant ceiling**: a user may only grant permissions they hold themselves; the `SUPER_ADMIN` role is
  locked so the system can never be left without an administrator.
- **Sensitive fields** (salary, bank, government IDs, medical, disciplinary) need their own permission,
  independent of general employee access, and each read is audited.
- **Segregation of duties**: no self-approval; an exception needs an explicit permission and a recorded
  justification.

## 4. Audit

`audit_events` is append-only and written in the same transaction as the change via
`auditService.record()`. It records actor, action, entity, time, outcome and change metadata, **never**
secrets or full sensitive values. Failed logins are recorded outside any business transaction.

## 5. Files and uploads

Validate type, extension, size and scan content; store outside the public web root with generated
names; serve only through an authorized download endpoint or short-lived signed links. A document's
existence or URL must never grant access.

Implemented by the shared file engine (`src/features/file/`, `src/lib/storage/`). Every module uses it; none
writes files or `stored_files` itself.

- **Separate storage server.** Encrypted bytes live on a different machine reached over **SFTP**
  (`STORAGE_DRIVER=sftp`). The server's host key is **pinned** (`SFTP_HOST_FINGERPRINT`) so an impostor is
  refused before the password is sent; the account is chrooted to one folder with no shell. The `local` driver
  and the mock scanner exist for development/tests only and are **refused in production**.
- **Encrypted at rest.** AES-256-GCM, a fresh data key per file wrapped by the master key
  (`FILE_ENCRYPTION_KEY`), authenticated 64 KB chunks (tampering, reordering or truncation is detected before any
  byte is released). Whoever reaches only the storage server sees ciphertext. **Back the master key up off the
  server — losing it makes every file unreadable.** Rotate with `FILE_ENCRYPTION_KEY_ID` + `FILE_ENCRYPTION_OLD_KEYS`.
- **Upload pipeline, failing closed:** permission → scanner health check (uploads are refused while the scanner
  is off) → stream to a quarantine folder outside the project with size/count limits → type decided from the
  file's **own bytes** (the client's MIME and a renamed extension are ignored) → **virus scan** (Windows Defender
  in production) → encrypt → storage server → `stored_files` row + audit row in one transaction. Anything that is
  not an explicit CLEAN is a refusal; the unencrypted quarantine copy is always deleted.
- **No standing URL, ever.** The browser asks `POST /api/files/:id/access`; the server checks the permission **at
  the file's campus**, writes an audit row and returns a link valid for **60 seconds, once, for that user and
  session only**. The download route re-checks the permission, decrypts while streaming and answers with
  `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, a sandboxing CSP and `attachment` disposition.
  The storage server's address and credentials never reach the browser.
- **What this does and does not stop.** Anyone permitted to open a file can capture the bytes their own browser
  receives; a blob URL does not change that (it only keeps a reusable address out of the page). The controls
  above stop everyone who is *not* permitted, make every access traceable, and limit a leaked link to one use.
  For `VIEW_ONLY` files the viewer adds an on-screen watermark (user and time) and no Download button — a
  deterrent that makes leaks attributable, not DRM.
- **Viewer (images and PDFs).** A large modal. **PDFs are drawn page by page on `<canvas>` with pdf.js** — never in the
  browser's own PDF frame, whose Download/Print/Save buttons cannot be switched off. There is no text layer, no
  Print/Save/Open control, and the bytes go to pdf.js as an in-memory array, never a URL. A Download button appears
  only when downloading is allowed and the file is not `VIEW_ONLY`. The whole modal blocks right-click, drag,
  text selection, copy/cut and the shortcuts for Save, Print, Copy, Select-all, View-source and PrintScreen, and
  printing produces a blank page (`ProtectedSurface`). Not preventable by any web page: screenshots, photographing the
  screen, screen recording, and developer tools on the user's own browser — hence the watermark and the audit trail.
- **File options (Settings → File storage, table `file_settings`).** Viewing, downloading and deleting can each be
  switched off **globally** (`purpose = '*'`) and, later, **per module** (a row with that module's purpose code overrides the
  global one; resolution is purpose → global → on). The server enforces them on every request: `requestAccess`,
  `openDownload` (so a link issued before a switch was turned off stops working) and `remove`. Hiding a button is only a
  convenience. Every change is audited (`FILE_SETTINGS_CHANGED`) in the same transaction. A module calls
  `fileSettingsService` — it never reads `.env` for these.
- **Storage location is editable, secrets are not.** The driver, SFTP host/port/folder and local folder are set on the same
  page (database value over `.env`). The **SFTP password, host-key pin and encryption key stay in `.env` only** — never stored
  in the database, never sent to the browser (the page shows only "set / not set"). *Test connection* does a real
  write/read/delete on unsaved values and returns a safe message. The location is **locked while any stored file exists**
  (the bytes live at the old location); moving files is a separate, not yet built, step. Changing the SFTP host also
  needs `SFTP_HOST_FINGERPRINT` updated, or the pinned host key refuses the connection (by design).
- `proxy.js` does not cover `/api/files/upload`: when the proxy runs, Next.js buffers request bodies in memory
  and silently truncates them past 10 MB. The route authenticates itself against the database session, and
  state-changing file routes also reject cross-site requests (`assertSameOrigin`).

## 6. Application security

Parameterized SQL only; zod validation at every boundary; React escapes output (never use
`dangerouslySetInnerHTML` with user data); do not add state-changing GET routes; only same-site relative
redirect targets (`safeRedirectPath`); rate limiting on auth endpoints; secrets only from the environment.

- **CSRF / cross-site requests**: same-site cookies, Next.js' own Origin check for Server Actions, and
  `assertSameOrigin` (`lib/api/same-origin.js`) as defence in depth - it runs in `withApi` for every
  non-GET route handler and in the auth actions / `runAction` for Server Actions. It rejects
  `Sec-Fetch-Site` values other than same-origin/none and an `Origin` that is not this host (`Host`,
  `X-Forwarded-Host` or the `APP_URL` host). Requests with neither header (scripts, native clients) pass -
  they still need a valid session.
- **Headers**: `src/proxy.js` issues a per-request nonce and sets the CSP (`script-src 'self' 'nonce-...'
  'strict-dynamic'`, `object-src 'none'`, `frame-ancestors 'none'`, `form-action 'self'`; `blob:` allowed for
  images and workers because of the file viewer, `'wasm-unsafe-eval'` for pdf.js), `Referrer-Policy`
  (`no-referrer` on `/reset-password`) and `Cache-Control: no-store` on pages. `next.config.mjs` adds the
  constant headers (`nosniff`, `X-Frame-Options`, COOP, Permissions-Policy, HSTS when `COOKIE_SECURE=true`) to
  every response. The root layout reads `x-nonce` and passes it to the inline theme scripts - a new inline
  `<script>` must do the same. All of it lives in `lib/security/headers.js`.

## 7. Operational security

Encrypted transport (TLS) in every environment beyond localhost; least-privilege database accounts
(the web app's DB user cannot DROP/ALTER; the BIS extraction user is separate); protected, **restore-tested**
backups; monitoring and an incident-response procedure. Retention, deletion and disclosure rules for
personal data are open questions to settle with legal/HR.

## 8. BIS / Oracle

Oracle credentials never reach the browser or client JavaScript. Use a dedicated **read-only** Oracle
account limited to approved views/columns, server-side or worker-only, with audited credential rotation.
See [`../architecture/bis-architecture.md`](../architecture/bis-architecture.md).

## 9. Environment variables

```javascript
// Never
const DB_PASSWORD = "MyPassword123";
// Always
const dbPassword = process.env.DB_PASSWORD;
```

`.env` is git-ignored; `.env.example` lists every variable name with no real values and is kept in
sync whenever a variable is added.

## 10. Dependency approval

Before adding a package: check whether existing functionality solves it; whether it is actively
maintained; compatibility with Next.js / React / Expo; bundle size; security reputation. AI agents must
not add a dependency unilaterally — see [`../ai/ai-development-rules.md`](../ai/ai-development-rules.md).
