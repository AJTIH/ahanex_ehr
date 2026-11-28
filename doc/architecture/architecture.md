# Architecture

Version: 2.0 — aligned to *Centralized Hospital Management Platform — Initial Project Concept v0.2 (BIS addition)*
(`doc/Project_doc/`)

## 1. Purpose

This document defines the high-level system architecture shared by every application in CHAMS
(Next.js web app, Node.js server-side logic, the later React Native/Expo mobile app). It exists so a
new contributor — human or AI — can understand *where things belong* before writing code.

Ahanex (code name CHAMS) is the **Unified Healthcare & Campus Platform**: a centralized platform for the
**non-clinical** operations of a hospital campus — people, departments, work, assets, facilities,
records and management reporting. It integrates with the hospital's EHR/HIMS **read-only**; it never
writes to it.

Coding style lives in [`../development/coding-standard.md`](../development/coding-standard.md). This
document only covers structure and responsibility boundaries.

> The concept document is a *direction*, not an approved specification. Where a detail is
> undecided it is listed in [`../plan/open-questions.md`](../plan/open-questions.md) — do not guess.

## 2. Technology stack

- **Next.js** (App Router; web app + Server Actions + route handlers)
- **React**
- **Tailwind CSS v4** — CSS-first config (tokens are CSS custom properties + `@theme inline` in
  `src/app/globals.css`) — see [`../development/ui-standard.md`](../development/ui-standard.md) and
  [`../development/ui-theme.md`](../development/ui-theme.md)
- **shadcn/ui** (Radix UI, `radix-nova` style) — components are generated into
  `src/components/ui/`, not installed as a black-box package
- **MySQL 8** via `mysql2/promise` — no ORM (see
  [`../database/database-standard.md`](../database/database-standard.md))
- **zod** — all input validation; **React Hook Form** (+ `@hookform/resolvers`) for complex forms
- **Argon2id** (`@node-rs/argon2`) peppered password hashing, **DB-backed sessions**, **TOTP two-factor** (Node
  `crypto`; `qrcode` draws the enrolment QR on the server), **nodemailer** for reset mail
- **Recharts** for dashboards
- **File storage:** `busboy` (streaming multipart), `file-type` (real type from bytes), `ssh2-sftp-client` (separate
  storage server over SFTP); encryption uses Node's built-in `crypto`; virus scan uses Windows Defender's command line
- **React Native / Expo** — the later mobile app, a thin client over the same server logic
- **JavaScript only** — no TypeScript, no class-based code. Functional style throughout.

Deliberately **not** in the stack yet (add only when a module needs it, with approval — see
[`../ai/ai-development-rules.md`](../ai/ai-development-rules.md)):

| Technology | Concept-doc position | Introduce when |
| --- | --- | --- |
| Redis | "only where useful" — cache, rate limiting, queues; never the primary store for business records | measured need (today rate limits and sessions live in MySQL) |
| Background jobs (BullMQ or a worker) | needed for recurring tasks, escalations, expiry reminders, BIS extraction | first scheduler feature (Phase 1 task engine) |
| Socket.IO / real-time | not required by the concept | a module needs live updates |
| ExcelJS / PDFKit | reports | first export requirement |
| Read replica | "introduce after measuring load" | load tests justify it |
| PWA / offline | not in the concept | never for writes; see [`../development/pwa-standard.md`](../development/pwa-standard.md) |

## 3. Core development principles

- **KISS · DRY · YAGNI · SOLID (functional) · Separation of concerns · Single responsibility**
- **Explicit over implicit · Readability over cleverness · Maintainability over premature optimization**

> **Code should be easy for another developer to understand six months later.** When a specific
> rule and this principle conflict, this principle wins.

## 4. One server, multiple clients

The web app and the mobile app **must not duplicate business logic**. Both are thin clients over the
same service layer.

```
Web App ───────┐
               ├── Controllers (Server Actions / route handlers) ─── Services ─── Repositories ─── MySQL
Mobile App ────┘
```

A calculation, validation or workflow rule that must exist on web and mobile belongs in the
**service layer** — never re-implemented in the React app and the Expo app.

## 5. Layered architecture

```
Next.js route handlers / Server Actions        (Controller)
        ↓
   Service layer      (business rules, workflow, authorization, audit, calls repositories)
        ↓
  Repository layer     (SQL only)
        ↓
      mysql2 pool → MySQL 8
```

Detail: [`data-flow.md`](./data-flow.md) and
[`../database/database-standard.md`](../database/database-standard.md).

## 6. Domain principle: shared engines, then modules

> **Build shared engines once — identity/master data, tasks, documents, permissions,
> audit and notifications — then connect business modules to them.** (Concept §1)

```
PLATFORM CORE
  Identity & access (users, roles, permissions, data scopes, sessions)
  Organization / campus / building / floor / room hierarchy · departments · designations
  Master data: person / candidate / employee · vendor · asset references
  Audit · Notification
        │
        ├── Task engine        (one task model; tickets, incidents, maintenance, audits, meetings link to it)
        ├── Document engine    (metadata, versions, access, review, expiry, entity links)
        │
        ├── HR lifecycle       (requisition → recruitment → onboarding → employee → separation)
        ├── Phase 2 operations (assets, tickets, requests, maintenance, incidents, quality, audits, meetings, buildings/rooms)
        ├── Phase 3 campus services (vehicles, porter, feedback, training, licences)
        └── Phase 4 intelligence (MIS, KPI, ROI, AI summaries)

BIS (Business Intelligence System) — separate analytics store fed read-only from the Oracle EHR
```

Six foundations belong to no single module and **must not be re-implemented inside one**:

1. **Identity & access** — a *user account is not an employee record*; login, role, permission and
   data scope are separate from the person/employee master.
2. **Task engine** — one task lifecycle (assignees, status history, due dates, recurrence, source
   links). Other modules create tasks or link to them; they do not build their own task tables.
3. **Document engine** — one metadata/version/access/expiry model; files live on a separate, encrypted, virus-scanned storage server (`stored_files` + `src/lib/storage`, see security-standard §5),
   not in relational columns.
4. **Audit** — append-only `audit_events` written in the same transaction as the change.
5. **Notification** — one service with in-app / email / SMS adapters, templates, preferences, history.

"Overly generic engines" is a named risk (concept §14): engines stay reusable, but each module keeps
its own business rules and domain data.

## 7. Authorization model

Permissions are enforced **on the server**, never only by hiding UI.

- **Role-based permissions** (`MODULE.ACTION` codes) held through `user_role_assignments`.
- **Data scope** (concept §10): own record · own department · campus · organization-wide. Today an
  assignment is scoped to a **campus**; department / own-record scopes are added by the plan in
  [`../plan/phase-1-platform-foundation.md`](../plan/phase-1-platform-foundation.md) before HR data exists.
- **Sensitive fields** (salary, bank, government IDs, medical, disciplinary) are protected by their
  own permissions, independent of general employee access.
- **Segregation of duties**: an approver cannot approve their own request unless an explicit,
  recorded exception permission applies.

## 8. BIS boundary

The BIS reads the Oracle EHR **read-only**, extracts on a schedule into a **separate MySQL analytics
schema**, and serves role-protected dashboards. Oracle credentials never reach the browser. Planned
after authentication, sessions, authorization and audit are in place. Full rules:
[`bis-architecture.md`](./bis-architecture.md).

## 9. Related documents

- [`../plan/`](../plan/) — phase plans (what to build now) and open questions
- [`folder-structure.md`](./folder-structure.md) — where files live
- [`data-flow.md`](./data-flow.md) — request lifecycle and layer responsibilities
- [`bis-architecture.md`](./bis-architecture.md) — BIS / Oracle extraction architecture
- [`../development/`](../development/) — coding, Next.js, UI, forms, API, security, testing, git, DoD
- [`../database/`](../database/) — SQL, naming and migration standards
- [`../ai/ai-development-rules.md`](../ai/ai-development-rules.md) — rules for AI coding agents
