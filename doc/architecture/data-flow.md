# Data Flow & Layer Responsibilities

Version: 2.0

## Request lifecycle

Every request into the system — web app, mobile app, scheduled job — follows the same pipeline:

```
Request
   ↓
Validation           (shape of the input — zod schema)
   ↓
Authentication        (who are you? — DB-backed session)
   ↓
Authorization          (what may you do, on which campus / department / record?)
   ↓
Controller               (Server Action / route handler — thin, no logic)
   ↓
Service                    (business rules, workflow, audit, calculations)
   ↓
Repository                   (SQL, CRUD)
   ↓
Database
```

Input-shape validation happens at the boundary. **Never put business logic inside a validation
schema.** Authorization is re-checked in the service for the specific record — a hidden button or a
passing page-level check is never enough.

## Layer responsibilities

### Controller (Server Action / route handler)

Parses the request, establishes the authenticated user, triggers validation, calls **exactly one**
service function, and shapes the response (see [`../development/api-standard.md`](../development/api-standard.md)).
Not responsible for business rules, SQL or calculations.

### Service

Business rules and business validation, authorization for the specific record, workflow transitions,
calculations, `withTransaction()` orchestration, `auditService.record()` calls, raising domain errors
(e.g. `errors.notFound("Task not found.")`). Not responsible for SQL, HTTP status codes/headers, or UI.

### Repository

SQL only: queries, CRUD, running inside a transaction connection when given one. Not responsible for
business rules, validation or response shaping.

## Why this separation matters here

CHAMS operations are multi-step and must be auditable: an approval decision that updates a request,
writes an approval action, creates a follow-up task and notifies the next approver; an employee
activation that links candidate history, documents and a user account. Keeping SQL in repositories and
rules in services is what makes those transactions reviewable and testable in isolation.

## Cross-module links

Modules connect through shared engines, not through each other's tables:

- A **task** links to its source with `source_module` + `source_id`. The database cannot enforce a
  polymorphic foreign key, so the **service validates that the source record exists and that the actor
  may link to it** — never assume the pair guarantees integrity.
- A **document** links to employees, assets, buildings, incidents, etc. through explicit link tables.
- A module calls another module's **service**, never its repository.

## Background work

Scheduled work (recurring-task generation, escalation, expiry reminders, BIS extraction) runs outside
web requests, calls the same services, and must be **idempotent** (safe to re-run) and observable
(last successful run, failures). See [`bis-architecture.md`](./bis-architecture.md) for the ETL case.

## AI recommendations are not part of this pipeline

AI output (summaries, trend explanations, forecasts) is **read-only decision support**. A human
reviews it before anything re-enters this pipeline as a normal authenticated, authorized write. Never
wire an AI result directly into a service/repository write path.
