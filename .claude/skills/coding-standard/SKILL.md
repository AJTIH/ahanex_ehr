---
name: coding-standard
description: Condensed checklist of this repo's coding, API, form, Next.js, UI, security, git, testing, and PWA standards (distilled from doc/development/*.md). Use this whenever writing, editing, or reviewing application code in this repo — new components, API routes, Server Actions, forms, services/repositories, migrations-adjacent app code, or commits — even if the user doesn't mention "standards" explicitly. Also use before saying a feature is complete, to run the Definition of Done checklist. Push through this rather than guessing project conventions from scratch.
---

# CHAMS — Coding Standard

Condensed from `doc/development/*.md`. This is a fast-reference checklist, not a
replacement for the source docs — when a rule here needs the full rationale, code example, or an
edge case, open the linked file. Don't re-derive project conventions from general React/Next.js
knowledge; this repo's rules are sometimes stricter or different (e.g. `else` is allowed, no fixed
line-count limits, offline mutations are explicitly banned, authorization is checked on the server per record).

Layering for all code: **Controller (API route or Server Action) → Service (business rules) →
Repository (DB access only)**. See `doc/architecture/data-flow.md` and `folder-structure.md` for
where a new file belongs — check those before creating a file in an unfamiliar location.

**Folder rule:** every feature owns its own `repositories/`, `services/` and `validations/` folders:
`src/features/<domain>/{actions,components,pages,repositories,services,validations}/`. Auth code lives in
`features/auth/` (authService, passwordService, the session/user/permission/rate-limit/password-reset
repositories, auth-validation) and `lib/auth/` imports it from there. The top-level `src/repositories/`,
`src/services/` and `src/validations/` are for **common** code used by every domain only (today the audit
engine: `auditService`, `auditRepository`) — never put a single domain's code there. Import with the full
alias, e.g. `@/features/user/services/userService`.

## 1. JavaScript & React basics
Full detail: `doc/development/coding-standard.md`

- `const` by default, `let` only on reassignment, never `var`. Strict equality only.
- Descriptive names; verb-led functions (`createTask`, not `process`/`handle`/`doSomething`).
- No fixed line-count limit on functions — one clear responsibility, split only when a function is
  genuinely hard to understand/test/reuse. Don't artificially chop a clear 8-line function into five.
- Prefer early returns over nested `if`. `else` is fine for two genuinely parallel branches — don't
  force early-return gymnastics just to avoid it.
- Extract magic numbers/strings into named constants, especially domain enum values (task status and
  priority, approval decisions, document status, employment status, etc.) — centralize per-domain in `constants/`, see
  `doc/database/naming-standard.md`. Don't bother with pointless constants (`const ZERO = 0`).
- `async`/`await` everywhere, never `.then()/.catch()`. No try/catch that only rethrows —
  only wrap when you actually handle, transform, log, or add context.
- Functional components only. Keep business logic out of components — push it into a hook +
  service call, not 300 lines of API calls/calculations/formatting inline in a component.
- Derive values instead of duplicating them in state (`const total = qty * price`, not a
  `useEffect` that calls `setTotal`). `useEffect` is for real side effects only (subscriptions,
  imperative DOM/native APIs, syncing with something outside React).

## 2. API layer
Full detail: `doc/development/api-standard.md`

- Standard success shape: `{ success: true, data }` (add `pagination` for lists). Standard error
  shape: `{ success: false, message, code }` — `code` is the stable machine-readable field clients
  branch on; `message` is human-readable; field errors go under `errors` from a zod `flatten()`.
- Validate at the boundary with a `zod` schema from the feature's `validations/` folder — one schema per
  resource/operation. Validation = shape/type only ("quantity is a positive number"); business
  rules ("assignee belongs to the department") belong in the service layer, not the schema.
- Never let a raw `ZodError` or raw DB/internal error reach the client. Never silently swallow an
  error (empty `catch {}`). Full error goes to the server log; a stable `message`/`code` goes to
  the client.
- Standard HTTP status codes: 200/201 success, 400 validation, 401 unauthenticated, 403
  unauthorized, 404 not found, 409 conflict, 500 only for genuinely unexpected failures.
- Log levels `DEBUG/INFO/WARN/ERROR`. Never log passwords, tokens, API keys, card data, or other
  sensitive auth data.

## 3. Forms
Full detail: `doc/development/form-standard.md`

- Decision:
  - **Master-data, admin and business-record forms** → React Hook Form + `zodResolver`, submitted in
    `useTransition` with `await unwrapAction(someAction(data))` (reference: `features/role/components/role-form.jsx`,
    `features/user/components/user-form.jsx`; masters follow the `master-crud-pattern` skill exactly).
  - **Sign-in and password screens** (plain `FormData`) → `useActionState` + a Server Action returning
    `{ error, fieldErrors }` (reference: `features/auth/components/forgot-password-form.js`).
  - Repeating groups, multi-step, conditional fields → React Hook Form + `useFieldArray`.
- Client-side validation is UX only — the same (or equivalent) `zod` schema must re-run
  server-side on every submission path. A client can always bypass the browser.
- Form components never touch the database directly — they call a Server Action or API route;
  business logic stays in services, DB ops stay in repositories.
- Every form must explicitly represent: loading/submitting, success, error, field-level
  validation, **and offline** (see §7) — a submit button that doesn't disable while pending, or a
  failure that fails silently, is a defect under this standard.
- Build every field from shadcn's **`Field`** component (`src/components/ui/field.jsx`: `Field`,
  `FieldLabel`, `FieldError errors={[errors.x]}`, `FieldDescription`, `FieldSet`/`FieldLegend`) wrapping a
  shadcn control (`Input`, `Textarea`, `Select`, `Checkbox`, `RadioGroup` — the last three inside a
  `Controller`). Never a hand-written `FieldError` helper, `<p role="alert">` per field, or a native
  `<select>` / `<input type="checkbox|radio">`. Layout as the `master-crud-pattern` skill shows. shadcn's
  older `Form` wrapper is not used — `Field` replaces it.

## 4. Next.js Server/Client boundary
Full detail: `doc/development/nextjs-standard.md`

- **Every file is a Server Component by default.** Add `'use client'` only to a file that itself
  needs `useState`/`useEffect`/event handlers/browser-only APIs/`useActionState`/`useFormStatus`/
  `useOptimistic` — never to a whole page/layout for one interactive element. Extract just the
  interactive piece into its own small leaf Client Component instead.
- `'use client'` pulls everything that file imports/renders into the client bundle — keep it on
  small leaf files. Only `NEXT_PUBLIC_`-prefixed env vars are visible client-side; server secrets
  (`process.env.DB_PASSWORD`, etc.) stay in Server Components/Actions/repositories.
- Prefer a Server Action (`'use server'`) over client `fetch()` to an API route for web-app form
  submissions — but it's still a Controller: authenticate inside every Server Action through
  `runAction(actor => …)` (`src/lib/auth/run-action.js`; don't rely on the page boundary alone), call
  exactly one service function, no business logic in the action itself. The **service** zod-validates
  (`features/<domain>/validations/`) and checks the permission + data scope, so the action and the
  matching API route share one path. Anything reachable from a Server Action must also be reachable via
  a normal API route, since the mobile app can't call Server Actions.
- Return expected validation/business failures as data, never `throw` them: `runAction` turns them into
  `{ __actionError }` and the client's `unwrapAction()` rethrows them as a normal `Error` (a thrown
  action message is replaced by a generic one in production builds). `useActionState` auth forms return
  `{ error, fieldErrors }`. Reserve `throw` for genuinely unexpected failures.
- Before adding `'use client'`, check: does *this file* use state/effects, attach an event
  handler, read a browser API, or need `useActionState`/`useFormStatus`/`useOptimistic`? If none,
  don't add it — extract the piece that does.

## 5. UI components
Full detail: `doc/development/ui-standard.md`, theme tokens in `doc/development/ui-theme.md`

- **Strict shadcn rule.** shadcn/ui (Radix + Tailwind) is the only component library. Order of choice:
  1. a shadcn component already in `src/components/ui/`;
  2. a shadcn component not generated yet — check the registry (`npx shadcn view <name>`); if its
     `dependencies` are all installed, generate it (`npx shadcn add <name>`);
  3. only if shadcn has no such component, an alternative built from shadcn parts in
     `src/components/common/` — say why in a comment.
  **Before installing any npm package — including one a shadcn component pulls in — stop and ask the
  user.** Never hand-write a primitive (Button/Dialog/Select/Table/RadioGroup/...) shadcn provides,
  and don't add business logic or behaviour switches to a generated `components/ui/` file.
- Tailwind v4, CSS-first — no `tailwind.config.js`; all tokens live in `src/app/globals.css`. No
  CSS-in-JS, no second component library, no per-component inline style overrides.
- Use theme CSS variables (`bg-primary text-primary-foreground`), never a hardcoded hex or
  Tailwind arbitrary color (`bg-[#3874ff]`) — that's what makes `.dark` mode work for free.
- Interactive shadcn components (`Dialog`, `Select`, ...) already ship `'use client'` — that's
  expected and doesn't violate §4; import them directly into a Server Component page/section
  rather than promoting the whole page to client.
- `lucide-react` is the only icon set — don't add a second one.
- Don't bypass a shadcn primitive with a hand-rolled `<div>`-based widget (custom dropdown via
  `onClick`/`useState` instead of `Select`) — that silently reintroduces accessibility bugs Radix
  already solved.
- Every data table uses **TanStack Table** through the shared `src/components/common/data-table.jsx`
  wrapper over shadcn's `Table` primitives — never a hand-rolled `<table>`. Column defs are plain
  data (not business logic); keep cell formatting (currency, dates, badges) inside a column's
  `cell` renderer, not pre-formatted in the service/repository layer.

## 6. Security
Full detail: `doc/development/security-standard.md`

- Never commit passwords, API keys, DB credentials, or any other secret. Read config via
  `process.env.X`, never hardcode. Keep `.env.example` in sync (names only, no real values) when a
  new env var is introduced.
- Authentication ("who are you") and authorization ("what are you allowed to do") are checked
  separately on every protected operation — being logged in never implies being authorized for a
  specific action (task assignment, approval decisions, document download, sensitive HR fields, payroll runs, etc. each
  have their own permission, plus a data scope: own record / department / campus / organization). Never trust role/permission info sent by the client.
- File uploads and downloads use the shared file engine only (`fileService`, register a purpose, `<FileUpload>` from
  `components/common/file-upload.jsx`): scanned, encrypted, on the separate storage server, opened through one-time
  links. Viewing / downloading / deleting can be switched off in Settings → File storage (`fileSettingsService`, global or per
  purpose) and the server enforces it. See `production-engineering` §5b and `security-standard.md` §5.
- Validate all external input, sanitize uploaded files, use parameterized queries only (no
  string-concatenated SQL), never expose SQL/internal errors to a client, log security events but
  never log passwords/tokens.
- Before adding any new dependency: can existing functionality solve it? Is it actively
  maintained, compatible with Next.js/React/Expo, reasonable bundle size, reputable? Add only with
  a clear reason — **flag a new dependency explicitly to the user rather than adding it
  unilaterally**, per `doc/ai/ai-development-rules.md` and this repo's own CLAUDE.md.

## 7. PWA / offline
Full detail: `doc/development/pwa-standard.md`

- CHAMS is **not a PWA** and has no offline mode. **No offline transactions, ever** — no background
  sync, offline write queue, optimistic offline mutation or IndexedDB mutation store. Every mutating
  operation requires a live round-trip to the server.
- A mutating form's offline state (required by §3 above) must say the action needs a connection and
  disable submission (`useOnlineStatus()`) — never imply success, retry silently or hang.
- If installability is ever added: cache the shell, never the data; any API route, Server Action or
  page rendering live business data is network-only. It is a dependency decision (§6).

## 8. Git
Full detail: `doc/development/git-standard.md`

- Branches: `feature/*`, `bugfix/*`, `hotfix/*` off `main`/`develop`.
- Conventional, type-prefixed commit messages (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`)
  that explain *why* without needing the diff open — never `update`/`changes`/`final2`.
- One logical change per commit where practical; new commits over amending/force-pushing shared
  history; never commit secrets.
- **This repo's own convention (overrides nothing above): the user commits
  manually — never run `git add`/`git commit` unless explicitly asked in this conversation.**

## 9. Testing
Full detail: `doc/development/testing-standard.md`

Don't chase 100% coverage. Prioritize, in order: authentication, authorization (permission + data scope),
approval/workflow routing, task-engine rules, document access control, sensitive-field protection,
database transactions, then HR/KPI/BIS calculations. Shared engines (task, document, approval, audit) compound a bug across every module, so they get
tests first; calculations (leave accrual, probation dates, SLA due times, recurrence, KPI results,
BIS formulas) deserve pure-function unit tests in `domain/`, and
multi-step transactional operations deserve a test that the transaction rolls back cleanly on
partial failure, not just that the happy path works. Don't over-test generic `components/ui/`
primitives or thin controllers that just validate-and-delegate (test the service instead).

Four commands: `npm test` (Vitest unit + jsdom component tests in `test/` folders, repositories mocked),
`npm run test:integration` (real MySQL, `integration/` folders), `npm run test:e2e` (Playwright against a
production build), and `npm run test:all` (lint → unit → integration → build → e2e). Integration and e2e
use the throwaway `chams_test` database, rebuilt from migrations + seed and dropped after; never point a
test at `DB_NAME` or at Oracle. Helpers: `test-support/actors.js` (`makeActor`, `fakeWithTransaction`),
`integration-db.js`, `dom.js` (no jest-dom). Every new service function needs permission-denied (incl.
wrong campus), validation, audit-row-in-same-transaction and not-found/duplicate tests; every new screen
needs form + table component tests and, for a new flow, an e2e spec; every data-changing migration needs a
backfill integration test. A guard test must be seen to fail once with the guard removed. Details:
`testing-standard.md` "Tooling and commands" and "Conventions".

## 10. Definition of Done
Full detail: `doc/development/definition-of-done.md`

Before calling a feature complete, confirm each applicable item — not just "works on my machine":

```
[ ] Requirement understood and traced to the active phase plan (doc/plan/)
[ ] Database changes completed (database-standard.md, naming-standard.md, migration-standard.md)
[ ] Validation implemented at the boundary (§2)
[ ] Authentication + authorization on the server, including data scope for the record (§6);
    authorization tests added
[ ] Business logic in the service layer, not the controller or UI
[ ] Audit event recorded in the same transaction for every state-changing operation
[ ] Sensitive fields protected and access audited, where applicable
[ ] API / Server Action follows the standard response shape (§2, §4)
[ ] UI uses shadcn/ui + theme tokens; works in light and dark and at mobile width
[ ] Error handling implemented — no swallowed errors, no leaked internal errors
[ ] Loading, empty and offline states implemented
[ ] Lists are paginated / bounded
[ ] Logging implemented where required — no secrets, no sensitive personal data
[ ] Tests added for critical logic (§9)
[ ] No console errors; `npm run lint` and `npm run build` succeed
[ ] Unit, integration and e2e test code written — NOT run until the user approves or runs it manually
    (`testing-standard.md` "Test policy"; list the tests added and the commands in the hand-off)
[ ] No hard-coded secrets; .env.example in sync
[ ] No unnecessary dependencies added (any new dependency was approved)
[ ] Phase plan checklist updated; Version.MD updated for user-visible changes
[ ] Documentation updated (and doc/plan/open-questions.md if a business rule was assumed)
```

## Repo-specific reminders (from the root CLAUDE.md)

- A **user account is not an employee**; the person/employee master is separate and linked explicitly.
- Shared engines (task, document, approval/workflow, notification, audit) have **one owner each** —
  other modules call the owner's service inside their own transaction; they never write its tables.
- `source_module` + `source_id` links have **no DB foreign key** — the service must validate the
  referenced record exists and the actor may link to it.
- Append-only: `audit_events`, approval actions, status histories, document versions, KPI snapshots.
  Correct with a new row, never UPDATE/DELETE. Effective-date department/designation/manager changes.
- **The Oracle EHR is PRODUCTION and strictly READ-ONLY** — never write, delete, update, lock or change
  anything in it. All access goes through `withOracleReadOnly()` (`src/lib/bis/oracle-readonly.js`), which
  enforces a SELECT-only guard and a READ ONLY transaction; never open a raw `oracledb` connection elsewhere.
- Money `DECIMAL`, never float; timestamps UTC `DATETIME(3)`; document numbers from
  `document_sequences` inside a transaction, never `MAX()+1`.
- Multi-step writes are one DB transaction via `withTransaction()`.
- Files live in protected storage; every download is authorized server-side.
- BIS reads Oracle **read-only**, extracts into a separate MySQL analytics schema, off the web request path.
- AI is decision support only — never a direct writer of operational data.
- Don't "improve" unrelated code while implementing a feature, and don't add a dependency, change
  the DB schema, or touch auth/authorization logic without flagging it explicitly first.
- Open business questions live in `doc/plan/open-questions.md` — ask, don't guess.
