# Ahanex — Unified Healthcare & Clinic Solution

**Ahanex** (formerly CHAMS — the repo, package, database and cookie names keep the `chams` code name) is the unified healthcare & clinic solution: a centralized
platform for the **non-clinical** operations of the clinic — people, departments, work, assets,
facilities, records and management reporting — integrated (read-only) with the clinic EHR/HIMS.
Timezone default **Asia/Kolkata** (assumption — `doc/plan/open-questions.md` P3).

This file is the entry point for every human or AI contributor. Read it first, then the documents it
links to. Detailed rules live in `doc/`; this file only holds what must never be forgotten.

Source of scope: `doc/Project_doc/Centralized_Hospital_Management_Platform_Initial_Concept_v0.2_BIS.docx`
— a **concept for discussion, not an approved specification**. Don't turn an open point into a rule.

## Stack

Next.js 16 (App Router, JavaScript only — no TypeScript, no classes) · React 19 · Tailwind CSS v4 ·
shadcn/ui (`radix-nova`) · MySQL 8 via `mysql2/promise` (no ORM) · zod · React Hook Form · DB-backed
sessions + peppered Argon2id (`@node-rs/argon2`) + TOTP two-factor (`qrcode`) · nodemailer · Recharts · file engine (`busboy`, `file-type`, `ssh2-sftp-client`,
`pdfjs-dist` viewer) · BIS (`oracledb` read-only, `node-cron` in `worker/`) · `cn` class merging ·
React Native/Expo for the later mobile app. Redis, queues, Socket.IO, ExcelJS/PDFKit are **not installed yet** — add each only when a module needs
it and with approval. Details: [`doc/architecture/architecture.md`](doc/architecture/architecture.md).

## Commands

`npm run dev` · `npm run build` · `npm run lint` · `npm run db:migrate` · `npm run db:seed`
Tests: `npm test` (unit + component) · `npm run test:integration` (MySQL) · `npm run test:e2e` (Playwright) ·
`npm run test:all` (lint → unit → integration → build → e2e). Integration/e2e use the throwaway `chams_test`
database, never the real one and never Oracle (`doc/development/testing-standard.md`).
Setup: copy `.env.example` → `.env`, create a MySQL 8 database, `db:migrate`, `db:seed`
(first admin is forced to change the password at first login).

## Document map

| Topic | File |
| --- | --- |
| Architecture, shared engines, one-server-many-clients | `doc/architecture/architecture.md` |
| Where files live | `doc/architecture/folder-structure.md` |
| Request lifecycle, layer duties | `doc/architecture/data-flow.md` |
| BIS (Oracle EHR → MySQL analytics) | `doc/architecture/bis-architecture.md` |
| SQL, transactions, platform data rules | `doc/database/database-standard.md` |
| Table / column / index naming | `doc/database/naming-standard.md` |
| How schema changes are made | `doc/database/migration-standard.md` |
| JS/React style, API shape, forms, Next.js, UI, theme, security, git, testing, DoD | `doc/development/*.md` |
| Rules for AI coding agents + task workflow | `doc/ai/*.md` |
| **Active plan** (what to build now) | `doc/plan/phase-1-platform-foundation.md` |
| Later phases + BIS track | `doc/plan/phase-roadmap.md` |
| Unanswered business questions | `doc/plan/open-questions.md` |
| Domain facts from the concept | `doc/plan/domain-notes-hospital.md` |
| Source material from the business | `doc/Project_doc/` |
| Design references | `design_templates/` (screens), `design_theme/` (CSS themes) |
| Condensed skills | `.claude/skills/coding-standard`, `.claude/skills/master-crud-pattern` |

## Core architectural rules (load-bearing)

1. **A user account is not an employee.** `users` = login identity, status, lockout, password state.
   Person / candidate / employee master data is separate and linked explicitly. A candidate who is hired
   keeps one person record — no duplicate profiles.
2. **Build shared engines once, then connect modules to them:** identity & access, organization/master data,
   **task**, **document**, **notification**, **audit**. Each engine has one owner
   service; other modules call it inside their own transaction and never write its tables. Engines stay
   generic; each module keeps its own business rules and data.
3. **Authorization is enforced on the server, per record.** Every protected operation checks authentication
   *and* a specific permission *and* the data scope (own record / own department / campus / organization).
   Hiding UI is never authorization. Sensitive fields (salary, bank, government IDs, medical, disciplinary)
   have their own permissions and audited access.
4. **Layering:** Controller (Server Action / route handler) → Service (business rules, authorization,
   audit) → Repository (SQL only). Business logic never in UI, validation schemas, or repositories.
5. **Multi-step writes are one DB transaction** via `withTransaction()` — task creation with
   assignees, employee activation, document publish, role changes, number issuance.
6. **Audit trail:** every state-changing operation records an `audit_events` row via `auditService.record()`
   in the **same transaction**; audit rows are append-only and never contain secrets or sensitive values.
7. **Append-only history, effective dating.** Task status history, document versions, KPI
   snapshots are never updated/deleted — correct with a new row. Department, designation, manager, shift and
   employment changes are effective-dated rows.
8. **Polymorphic links have no FK.** A task/document link (`source_module` + `source_id`) must be validated by
   the service: the record exists and the actor may link to it.
9. **Approvals are one fresh, small engine (rebuilt 2026-11-24; definition side redone by `doc/plan/plan-approval-workflow-v2.md`).** Workflows are built by hand per document kind
   (employee profile, probation confirmation, contract renewal); a kind is added by one entry in `src/features/approval/constants/document-kinds.js`.
   Two kinds of workflow per document: **ORGANIZATION** (one active per organization) and **DEPARTMENT** (a list of departments; a department is in one active
   workflow per document); the department one wins; no match = sent without approval, **except Probation confirmation, which has an "Approval required" switch (Settings → Approval workflows): ON = HR can only "Send for approval - probation" (review / extend / confirm are locked) and the approval authority sets the confirmation date or extends on the request; no workflow = refused with "No workflow created"; OFF = HR acts directly**. Versions are Draft / Published / Retired, a published version never changes.
   Stages have a type (Approval / Review / Acknowledgement) and a completion rule (any one / all / a set number). It is **not** a general engine for
   other modules: a module that needs a human decision either becomes a new document kind (with approval) or records it itself (who, when, audited).
10. **Money is `DECIMAL`**, never float (`decimalNumbers: false` on the pool). Timestamps are UTC
    `DATETIME(3)`; dates without time are `DATE`.
11. **Document numbers** come from `document_sequences` inside a transaction (`SELECT … FOR UPDATE`), never `MAX()+1`.
12. **Files are not columns.** Files go through the shared file engine only: virus-scanned (fails closed),
    encrypted, kept on a separate SFTP storage server, opened through one-time 60-second links after a
    server-side permission check at the file's campus; a URL never grants access (`security-standard.md` §5).
13. **Authentication = DB-backed sessions.** Cookie token stored only as SHA-256; idle (30 min) + absolute
    (12 h) expiry; revocation on logout/password change/reset/admin; peppered Argon2id (`PASSWORD_PEPPER`) with a password
    policy and history; TOTP two-factor for the roles in `MFA_REQUIRED_ROLES`, and SMS OTP for users an administrator
    allowed it (a session that owes either is half signed in); lockout + rate limiting (per-IP only when `TRUST_PROXY=true`); generic login errors.
    `src/proxy.js` is an optimistic gate (cookie check, CSP nonce, headers) — `getCurrentUser()` is
    authoritative. Details: `security-standard.md` §2, §6.
14. **BIS is read-only against Oracle — a PRODUCTION system: never write, delete or change anything in it.** Only SELECTs, only through `withOracleReadOnly()` (SELECT-only guard + READ ONLY transaction).
    Extraction runs server-side/worker-only into a **separate MySQL
    analytics schema**, idempotent, watermarked, reconciled; never in a web request; credentials never in
    the browser. Starts only after auth/sessions/authorization/audit are in place.
15. **AI is decision support only.** Summaries, forecasts and explanations are reviewable output; they
    never write operational data directly.
16. **Operational lists are paginated** and bounded by date; no unbounded queries.
17. **No offline mutations.** CHAMS is not a PWA; every write needs a live server round trip.

## UI rules

Use shadcn/ui and the theme tokens (`src/app/globals.css`, `doc/development/ui-theme.md`) — no hard-coded
hex in feature components. **Strict shadcn:** use the shadcn component whenever one exists (generate it if
its dependencies are installed); build an alternative from shadcn parts only when shadcn has none. Form
fields use shadcn `Field`/`FieldLabel`/`FieldError`. **Ask before installing any npm package**, including
one a shadcn component would pull in (`doc/development/ui-standard.md`). **Employees are identified by Emp No only: never display, label or search by the Emp ID** (`employments.emp_id` is an internal key; `doc/development/ui-standard.md` §11). Works in light and dark and at mobile width. **The login page design
(`src/app/login/`) is approved and must be kept** — change only on explicit request. Navigation lives in
one file: `src/constants/nav.js`. **Post-login flow:** login → `/modules` (module picker: CRM,
HRM, BIS, Doc, Settings — shown per `*.ACCESS` permission) → module landing with its own sidebar.

## Working rules for AI agents

- Follow [`doc/ai/ai-development-rules.md`](doc/ai/ai-development-rules.md) and
  [`doc/ai/ai-task-workflow.md`](doc/ai/ai-task-workflow.md).
- **Flag and get approval before:** adding a dependency, changing the DB schema, touching auth /
  authorization, removing existing functionality, or deleting/moving existing folders.
- Do not invent tables, columns or business rules that are not in the docs or the active phase plan —
  say so and propose them; record assumptions in `doc/plan/open-questions.md`.
- Don't "improve" unrelated code while implementing a feature.
- **Git: the user commits manually.** Never run `git add` / `git commit` unless asked in the conversation.
  (A tracked `pre-push` hook bumps the version/build number — see `scripts/`.)
- Never log or commit secrets; keep `.env.example` in sync.
- **Never open a browser or run Playwright / e2e on your own** (no MCP browser tools, no screenshots of the app, no `npm run test:e2e`) unless the user asks in the conversation (`doc/development/testing-standard.md`).
- **Tests: write them all, run none until approved.** Write the unit, integration and e2e test code for every change, but
  do **not** run `npm test`, `test:integration`, `test:e2e` or `test:all` unless the user approves or runs them manually.
  Report what was added and the command to run it (`doc/development/testing-standard.md` "Test policy").
- Before finishing a task: `npm run lint` and `npm run build`, update the active phase checklist, and
  record user-visible changes in `Version.MD` (Keep a Changelog). The version and build number shown in the app come from the
  newest `## [x.y.z] … (build N)` heading in `Version.MD` (`src/lib/app-version.js`, wired in `next.config.mjs`); keep that
  heading format, and restart / rebuild to see a new release in the UI.

## Plan workflow

The user writes (or approves) one plan file per phase in `doc/plan/` before the phase starts. An agent
reads the active phase file, builds only what it lists, and updates the checklist when done. Current state:

- `doc/plan/plan-approval-workflow.md` — the approval workflow (fresh build, 2026-11-24); `doc/plan/plan-approval-workflow-v2.md` — its definition side redone (organization / department workflows, drafts and publishing).
- `doc/plan/phase-1-platform-foundation.md` — **Phase 1, active**: M0 scaffold/login/auth is built (DB
  verification pending); next M1 identity completion → M2 organization → M4 tasks → M5 documents → M6 HR.
- `doc/plan/phase-roadmap.md` — Phases 2–4 and the BIS track (outline only).

## Open business questions (do not guess)

Exact HR/payroll scope and statutory rules, attendance devices,
document storage/retention/e-signature, legacy migration, volume/availability targets,
pilot department, brand colour, and all BIS metric definitions (sale, margin, request conversion, dates).
Decided: one campus (the clinic / branch; the code keeps the `campus` name) with eight organizations inside it, `campus → organization → department` (Q1); sensitive-field access is a per-user switch only SUPER_ADMIN/ADMIN can set (Q6);
two-factor for SUPER_ADMIN and ADMIN by default (P4).
Full list: [`doc/plan/open-questions.md`](doc/plan/open-questions.md). Ask before designing them.
