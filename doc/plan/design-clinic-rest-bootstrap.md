# Design — Ahanex Clinic & Ahanex Rest bootstrap

Status: **draft for approval** · 2026-11-20 · Nothing is built until this is approved.

## Intent and why

The business wants two more applications on the same platform foundation as Ahanex (CHAMS):

- **Ahanex Clinic** (`D:\000-Ahanex-Clinic`) — clinic module.
- **Ahanex Rest** (`D:\000-Ahanex-Rest`) — restaurant module, including a **diet** module linked to the hospital EHR.

Both need what CHAMS already proved: login, users/roles/permissions, all security features, the approved layout
and themes, the basic database tables, and the read-only Oracle EHR link. Rest has a separate owner, separate
developers and separate dev/production servers. Clinic needs its own schema but must read HR employees from CHAMS
on the same MySQL server.

## Goals

1. Two new, independently runnable Next.js projects that start from CHAMS's security + UI foundation.
2. Each has: login, sessions, TOTP + SMS OTP, lockout, password policy/history, roles/permissions, audit, theme/layout, base tables.
3. Each has the Oracle read-only link (SELECT-only guard, worker, separate MySQL analytics schema), configured per app.
4. Clinic users are Clinic's own accounts, each linked to a CHAMS employee, validated against CHAMS read-only views.
5. Rest shares nothing at runtime with CHAMS or Clinic except the Oracle EHR (read-only).

## Non-goals / anti-goals

- No clinic or restaurant/diet features in this work — foundation only.
- No single sign-on and no shared login with CHAMS.
- No shared npm package / monorepo (see Approaches).
- No writes to Oracle, ever. No writes by Clinic to the CHAMS schema.
- Failure even if "it works": copied secrets, a shared cookie name, or Clinic reading CHAMS base tables directly.

## Constraints

- All CHAMS rules carry over (server-side authorization, layering, audit in-transaction, append-only history, etc.).
- Adding any npm dependency, changing the CHAMS schema (the views), and anything touching auth needs approval first.
- The user commits manually; no `git add/commit`, no remotes created.
- Tests are written but not run until approved.
- Oracle 11.2.0.4 needs thick-mode `oracledb` with Oracle Instant Client on every server that runs the worker.

## Approaches considered

**Project structure**
- **A. Copy and strip (chosen).** Copy CHAMS into each folder, remove CHAMS-only modules, rename. Fast, fully independent, fits separate owners/servers. Cost: security fixes must be applied to each copy by hand.
- B. Shared base package/monorepo. One place for security fixes, but needs new tooling and a shared release process, and conflicts with Rest having a separate owner and developers.
- C. Add them as modules inside Ahanex. Rejected by the user (separate owners and servers).

**Clinic reads CHAMS employees**
- **A. Read-only published views (chosen).** CHAMS gets `v_clinic_*` views; Clinic connects with a MySQL user that has SELECT on those views only.
- B. CHAMS API — cleaner but more work, not requested.
- C. Copy employees into Clinic — goes stale, duplicates data.

**Identity:** Clinic has its **own `users` table**; each user links to a CHAMS employee id. (User's decision.)

## Design

### What is kept in both projects (my call: derived from the current migrations)
- Identity/security tables: users, roles, permissions, sessions, password history, MFA/SMS OTP, OTP challenges, app settings, audit events, document sequences, stored files + file settings (file engine; if either app does not need files, the builder can drop it).
- Auth code, `proxy.js`, security libs, mail/sms/whatsapp libs, layout, themes, login page (kept as approved), shared UI components, test setup.
- Organization masters (campus/organization/department/designation, buildings/locations) — **my call: keep**, because permission data-scoping depends on them. See open items for Clinic.
- BIS: `src/lib/bis`, `worker/`, analytics migrations, `/settings/bis-fetch`. Datasets start empty; dataset definitions come later.

### Removed from both (CHAMS-specific)
Documents/DMS (migrations 0029–0039, step-up security), approval engine (0033), tasks, employees (0031), HR screens, CHAMS-specific nav/modules and their tests.

### Renaming (per project)
| | Clinic | Rest |
| --- | --- | --- |
| package | `medinex-clinic` | `medinex-rest` |
| MySQL app db | `medinex_clinic` | `medinex_rest` |
| MySQL test db | `medinex_clinic_test` | `medinex_rest_test` |
| analytics db | `medinex_clinic_bis` | `medinex_rest_bis` |
| session cookie / prefixes | `clinic_*` | `rest_*` |

### Secrets and environment (each project, freshly generated)
New `PASSWORD_PEPPER`, file-encryption key, session/OTP secrets, mail/SMS creds, own `.env` and `.env.example`. Never copied from CHAMS.

### Oracle (both)
Own Oracle account per application — **SELECT-only**, requested from the DBA (the current CHAMS account is DBA-level and should not be reused). Same `withOracleReadOnly()` guard. Own `ORACLE_*` env, own worker process, own analytics schema. Rest's datasets target diet/admission data; Clinic's are defined later.

### Clinic ↔ CHAMS link
- A CHAMS migration (**needs approval**) creates read-only views, e.g. `chams.v_clinic_employees` (id, code, name, department, designation, status — exposing no sensitive fields: no salary, bank or government IDs).
- A dedicated MySQL user `clinic_ro` gets `SELECT` on those views only.
- Clinic env: `CHAMS_DB_HOST/PORT/USER/PASSWORD/NAME`; a second, read-only pool; one repository (`chamsEmployeeRepository`) is the only code that touches it.
- Clinic `users.chams_employee_id` (no cross-schema FK). The service validates the employee exists and is active when linking, and re-checks at login that the employee is still active (my call: a terminated employee cannot sign in to Clinic).
- Clinic still owns its own passwords, roles, two-factor and audit.

### Build order (my call)
1. Strip CHAMS once into Clinic's folder; get lint/build green.
2. Copy that stripped base to Rest; rename.
3. Clinic: add the CHAMS views (approval), the second pool and the user→employee link.
4. Rest: nothing extra at foundation level.
Each project then has its own `CLAUDE.md` (trimmed), `Version.MD` starting at 0.1.0, and its own docs.

## Left to the builder
Exact file-by-file strip list, `db:migrate` renumbering (fresh baseline vs keeping history — my call: fresh baseline per project, since there is no data to preserve), seed roles/permissions for each app, nav entries, `git init` (needs user's OK).

## Decisions from the user (resolved open items)
- Clinic's departments and designations **also come from CHAMS**: the read-only views cover employees, departments and designations (`v_clinic_departments`, `v_clinic_designations`). Clinic does not keep its own org masters for these; its tables reference CHAMS ids (validated by service, no cross-schema FK). Campus/organization/building masters are not shared unless a later need arises.
- File engine (SFTP storage): **Clinic only**. Rest drops the file engine, its tables, settings and dependencies' usage.
- Clinic reaches CHAMS on the **same MySQL server** as its own schema, using the dedicated `clinic_ro` user (SELECT on the views only). Dev and production each use their own server's CHAMS schema; credentials come from `.env`.
