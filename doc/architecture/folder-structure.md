# Folder Structure

Version: 2.0

This describes the `src/` layout of the Next.js application. Reuse existing folders and patterns
rather than inventing parallel structures.

```
src/
├── app/                     Next.js routes only — every page.js is a thin re-export
│   │                         (`export { default, metadata } from "@/features/<domain>/pages/..."`);
│   │                         no business logic, forms or Server Actions live directly under app/
│   ├── (hub)/               route group: post-login module picker (/modules) and /account
│   ├── (portal)/            route group (no URL segment): the signed-in shell (sidebar + topbar).
│   │                         layout.js calls requireUser(); one folder per module route
│   │                         (/dashboard, /users, /roles, /tasks, /documents, /hr ...)
│   ├── login/ forgot-password/ reset-password/ change-password/ mfa/   pre-auth / credential pages
│   ├── api/auth/            real route handlers (login, logout, me, reset ...) — REST only where a
│   │                         client other than the web UI needs it (e.g. the mobile app)
│   ├── page.js              landing → redirects to /modules (module picker) or /login
│   └── error.js · global-error.js · not-found.js · forbidden.js · unauthorized.js · loading.js
│
├── features/                One folder per business domain — everything the domain owns except routing:
│   │                           actions/       "use server" Server Action files
│   │                           components/    forms/tables/buttons specific to the domain
│   │                           pages/         page content that app/'s page.js re-exports
│   │                           repositories/  SQL only
│   │                           services/      business rules
│   │                           validations/   zod schemas
│   │                           hooks/ constants/ utils/ test/   only when the domain needs one
│   │
│   │   Built (Phase 1 — platform foundation):
│   ├── auth/ (login, sessions, password, two-factor)  user/  role/  modules/  dashboard/  settings/
│   ├── file/ (shared file engine: upload, scan, SFTP storage, one-time links, viewer)
│   ├── bis/ (Oracle → analytics fetch settings/run screens; fetch logic in services/, jobs in worker/)
│   │
│   │   Planned (see doc/plan/ — create a folder only when its phase starts):
│   ├── organization/ (organizations, campuses, buildings, floors, rooms, departments, designations)
│   ├── notification/  audit/ (viewer)  task/  document/
│   ├── hr/ (manpower, requisition, recruitment, candidate, onboarding, employee, probation,
│   │        attendance, leave, training, separation)  payroll/ (scope pending validation)
│   ├── asset/ ticket/ request/ maintenance/ incident/ quality/ audit-assessment/ meeting/ ...
│   └── bis/ (dashboards over the analytics schema; extraction lives in worker/ — see bis-architecture.md)
│
├── components/
│   ├── ui/                  shadcn/ui primitives — generated via `npx shadcn add <name>`, not hand-written
│   ├── common/              shared composites (data-table.jsx, searchable-select, skeletons, brand-logo ...)
│   ├── layout/              app shell: app-sidebar, dashboard-topbar, topbar-search
│   └── theme/               next-themes provider + toggle, colour-scheme provider + switcher
│
├── services/                Common services used by every domain — today only auditService
├── repositories/            Common repositories — today only auditRepository
├── validations/             Common zod schemas (empty until a schema is shared by several domains)
│
├── lib/
│   ├── db/                  mysql.js (pool) · transaction.js (withTransaction)
│   ├── auth/                session · tokens · password · rate-limit · authorization · current-user
│   ├── api/handler.js       route-handler wrapper (error → JSON envelope)
│   ├── storage/             file engine plumbing: storage drivers (sftp / local), AES-256-GCM file-crypto,
│   │                         virus scanners, busboy upload-parser, type-detect, one-time download-token
│   ├── logger/ mail/        structured logger; SMTP mailer
│   └── errors.js · action-result.js · notify.js · utils.js
│
├── constants/               nav.js (single source of truth for navigation) · color-themes · icon-accents
├── hooks/                   shared React hooks
├── domain/                  (create when needed) pure business functions with no I/O — easy to unit test
└── proxy.js                 Next.js request gate: redirects when the session cookie is absent
                             (optimistic only — the DB session is always verified server-side)

database/
├── migrations/              NNNN_description.sql — numbered, append-only (see migration-standard.md)
├── migrate.js               applies pending migrations, records them in schema_migrations
└── seed.js                  idempotent: organization, campus, permissions, roles, first admin

worker/                      background processes (`npm run bis:worker`, node-cron): today the BIS fetch
                             scheduler + `oracle-connection-test.js`; later recurring tasks, escalations, reminders
e2e/                         Playwright specs (*.spec.js), global setup/teardown, support/ helpers
test-support/                shared test helpers: test-database (chams_test), actors, integration-db, dom
                             (unit/component tests live in features/<domain>/test/, real-DB tests in
                             features/<domain>/integration/ — see testing-standard.md)
doc/                         standards, plans and source material (this folder)
.claude/skills/              condensed coding skills for AI agents
public/brand, public/illustrations     logos and login artwork
```

## Rules

- A feature's UI, rules and SQL all live under `features/<domain>/`. Don't scatter one domain across
  unrelated folders. `app/` holds nothing but routing.
- A domain's "owner" is its service file, not a route: several routes can share one service
  (e.g. `organization` backs campuses / buildings / rooms / departments) — don't split a shared service
  to make it 1:1 with routes.
- **Shared engines have exactly one owner.** Only `task` writes task tables; only `document` writes
  document tables; only `auditService` writes `audit_events`.
  Other modules call those services inside their own transaction.
- Each feature owns its own `repositories/`, `services/` and `validations/` (e.g. `features/auth/` holds
  authService, passwordService, the session / user / permission / rate-limit / password-reset
  repositories and auth-validation; `lib/auth/` imports them from there). The top-level `src/services/`,
  `src/repositories/` and `src/validations/` are for **common** code used by every domain (today the
  audit engine) — put something there only when it genuinely has no single owner.
- `components/ui/` stays free of business logic — a `Button` doesn't know what a "ticket" is.
- `domain/` holds pure functions only (no `await`, no I/O).
- Don't create a new top-level folder for a single file; don't pre-create empty folders.

## File naming

- Services / repositories: camelCase (`authService.js`, `userRepository.js`); validations are
  kebab-case (`auth-validation.js`). Stay consistent within a folder.
- React components: kebab-case file names in this codebase (`users-table.jsx`) exporting PascalCase
  components (`UsersTable`).
- Constants: one file per domain — `task-constants.js` (statuses, priorities), `hr-constants.js`
  (employment status/category), `document-constants.js` (sensitivity, status), `system-constants.js`.
