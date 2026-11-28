# PWA / Offline Standard

Version: 2.0

**Status: CHAMS is not a PWA, and has no offline mode.** The concept document does not call for one;
mobile access is planned as a React Native / Expo app over the same server logic
([`../architecture/architecture.md`](../architecture/architecture.md) §4). No service worker, web app
manifest or `@serwist/next` is installed. (The reference ERP this project was bootstrapped from used a
shell-only PWA; it was deliberately left out here to keep Phase 1 small — add it only by decision.)

## 1. Non-goal that stays binding: no offline transactions

**Do not implement background sync, an offline write queue, optimistic offline mutations, or any
IndexedDB-based mutation store** — in the web app or in the Expo app. Every create / update / approve /
cancel operation needs a live round-trip to the server.

This follows from rules already binding on the platform:

- Approvals, task status changes and document publishes are validated against *current* server state
  (who is the approver now, is the document still in review, did the delegation change). A write queued
  offline would be validated against stale data, with no safe way to replay it.
- Audit rows are written in the same transaction as the change; segregation-of-duties checks need the
  live approval chain; sensitive-data access must be authorized and logged at the moment of access.

If a user is offline they **cannot** perform any mutating action. The UI says so (the login and form
components already disable submit buttons through `useOnlineStatus()` and show an offline notice) — it
never pretends to accept the action and fails later.

## 2. If installability is added later

Treat it as a decision requiring approval (new dependency). Constraints it must respect:

| Resource | Allowed strategy |
|---|---|
| Hashed build assets, self-hosted fonts, icons | Cache-first |
| Login / static shell pages with no business data | `StaleWhileRevalidate` |
| **Any API route or Server Action** | **Network-only, never cached** |
| **Any page rendering live business data** (dashboards, tasks, HR records, documents, BIS reports) | **Network-only** |

Rule of thumb: **cache the shell, never the data.** Employee, payroll, document and medical-adjacent
data must never land in a browser cache or a service-worker cache.

## 3. Related documents

- [`../architecture/architecture.md`](../architecture/architecture.md)
- [`security-standard.md`](./security-standard.md)
- [`form-standard.md`](./form-standard.md) §4 — how forms show the offline state
