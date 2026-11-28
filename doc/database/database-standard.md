# Database Standard

Version: 2.0

Applies to all MySQL 8 access via `mysql2/promise`. There is no ORM in this project, so these rules
stand in for the guardrails an ORM would otherwise provide. They implement concept-document §12
("Database design principles") and §11 ("Technology and performance direction").

## 1. General SQL rules

- **Always use parameterized queries. Never build SQL by string concatenation.**

```javascript
// Never
const query = `SELECT * FROM tasks WHERE id = ${taskId}`;

// Always
const [rows] = await connection.execute("SELECT id, title, status FROM tasks WHERE id = ?", [taskId]);
```

- Never store database credentials in source code — read from `process.env` (see
  [`../development/security-standard.md`](../development/security-standard.md)).
- Use transactions for multi-step critical operations (§3).
- Add indexes based on actual query patterns, not speculatively; avoid over-indexing write-heavy tables.
- Avoid `SELECT *` in production queries — always specify the columns.
- Use consistent names — see [`naming-standard.md`](./naming-standard.md).
- Document complex queries (CTEs, multi-table aggregations) with a short comment explaining *why*.
- **Operational lists are paginated** (`LIMIT`/`OFFSET` or keyset) and tested against realistic
  volumes. Never return unbounded result sets to a screen.
- **Do not copy the legacy `medi_hrm`, `medi_walt` or `meliora` schemas.** They are reference sources
  for requirements only (concept §12 and §14); map data into the new, validated model.

## 2. Repository responsibility

A repository function does database access only — no business rules. See
[`../architecture/data-flow.md`](../architecture/data-flow.md).

```javascript
// features/<domain>/repositories/<domain>Repository.js  (src/repositories/ only for common code, e.g. auditRepository)
import { db } from "@/lib/db/mysql";

export async function findById(id, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, username, display_name, status FROM users WHERE id = ? LIMIT 1",
    [id],
  );
  return rows[0] ?? null;
}
```

Every repository function that can take part in a transaction accepts an optional `conn` (defaulting
to the pool). Business rules ("throw if not found", "cannot approve own request") belong in the
service that calls the repository.

## 3. Transactions

Multi-step operations that must succeed or fail together run in one transaction via
`withTransaction()` (`src/lib/db/transaction.js`):

```javascript
await withTransaction(async (conn) => {
  await documentRepository.approveDraft(documentId, userId, conn);
  await taskRepository.insertFollowUp(task, conn);
  await auditService.record({ eventType: "UPDATE", ... }, conn);
});
```

Required for: approval decisions, task creation with assignees / checklist, recurring-task occurrence
generation, employee activation from an accepted candidate, document version publish, role / permission
changes, document-number issuance, and any operation that writes an audit row alongside business data
(audit rows are written **in the same transaction** as the change they describe). Payroll-related
operations (when in scope) are always transactional.

## 4. Decimal, money and time

- Money and quantity columns use `DECIMAL`, never `FLOAT`/`DOUBLE`. Money: `DECIMAL(18,2)`; rates and
  unit costs `DECIMAL(18,6)`; quantities `DECIMAL(18,3)`. The base currency and rounding rules are an
  **open question** ([`../plan/open-questions.md`](../plan/open-questions.md)) — until decided, store
  the currency code next to any money column.
- The MySQL pool is created with `decimalNumbers: false` so decimals arrive as strings, not lossy JS
  floats. Never do arithmetic on money values with raw JS `Number` without deliberate handling.
- Store timestamps as `DATETIME(3)` in **UTC**; convert for display using the campus timezone
  (`campuses.timezone`, default `Asia/Kolkata`). Dates with no time-of-day meaning (date of birth,
  joining date, expiry date) are `DATE`.

## 5. Platform data rules (project-specific, load-bearing)

### 5.1 A user account is not an employee

`users` holds login identity, status, lockout and password state only. `persons` / `employees` /
`candidates` (HR phase) hold the human. The link is explicit and optional (`users.person_id`, added
when the HR master exists). A candidate who is hired keeps one `persons` row — recruitment history is
preserved, not duplicated into a new profile.

### 5.2 Effective-dated history

Changes to department, designation, reporting manager, shift, employment status and employment
category are **rows with `effective_from` / `effective_to`**, not overwritten columns. "Current" is
derived (`effective_to IS NULL`). Approval decisions, document versions and task status changes are
likewise append-only history tables.

### 5.3 Append-only records

`audit_events`, `task_status_history`, `document_versions`, KPI result snapshots and
BIS reconciliation results are **never updated or deleted** by application code. A correction is a
new row that references the one it supersedes.

### 5.4 Polymorphic source links have no foreign key

`source_module` + `source_id` (tasks → tickets / incidents / meetings / audits…, audit entity links)
cannot be enforced by the database. The **service layer must verify** that the referenced record exists
and that the actor may link to it. Where a link is high-value and single-target, prefer a dedicated FK
column or an explicit link table over a polymorphic pair.

### 5.5 Junction tables for many-to-many

Use explicit junction tables with their own `id` and a UNIQUE key over the pair:
`role_permissions`, `task_assignees`, `task_watchers`, `document_links`. Avoid comma-separated ids or
JSON arrays for relationships that need integrity.

### 5.6 Soft delete only when justified

Prefer a lifecycle `status` (e.g. `ARCHIVED`) plus retention rules over `deleted_at` everywhere. Master /
reference-data rows are deactivated with `is_active = 0`, never deleted
([`naming-standard.md`](./naming-standard.md) "Columns").
A table gets soft delete only with a stated reason; "keep everything forever" is not a retention
policy (concept §12). Define archive and authorized disposal per data class.

### 5.7 Sensitive data

Salary, bank details, government identifiers, medical and disciplinary information are **restricted
fields**: stored in separate tables or clearly marked columns, readable only through a dedicated
permission, access-audited, and never included in list queries, logs or audit `old_values`/`new_values`
in clear text. Secrets and tokens are stored only as SHA-256 hashes (sessions, reset tokens) or Argon2id
hashes (passwords, peppered), keyed hashes (two-factor recovery codes) or AES-256-GCM ciphertext
(two-factor secrets).

### 5.8 Document numbers

Business numbers (`TSK-2026-000001`, `REQ-…`, `TKT-…`, `DOC-…`) come from a `document_sequences` table:
`SELECT … FOR UPDATE` the `(campus_id, document_type, year)` row inside the transaction, increment,
commit. Never `SELECT MAX(...) + 1`. Gap policy is decided per document type.

### 5.9 Composite keys and NULL

Primary-key columns cannot be nullable, and a nullable column in a composite UNIQUE key allows
duplicates. Use a surrogate `id` plus a non-null scope column (see `user_role_assignments`), or
separate tables for global vs campus-scoped rows.

### 5.10 Files are not columns

Uploaded files live in protected object/file storage outside the public web root; the database stores
metadata (name, size, hash, MIME type, storage key, uploader). A file's existence or URL never grants
access — every download passes a server-side permission check. The metadata table is `stored_files`
(migration `0008`): the storage key is random (never user input), the wrapped encryption key and nonce are kept
with the row, `source_module` + `source_id` link it to its owner without a foreign key (5.4), and a deleted file
keeps its row (`status = DELETED`) so audit entries still resolve. Administrator options for the file engine live in `file_settings` (migration `0009`, one row per `setting_key` + `purpose`; `purpose = '*'` is global and is NOT NULL so the unique key works, 5.9). Secrets are never stored there. See `security-standard.md` §5.

## 6. Analytics (BIS) schema

The BIS analytics schema is **separate** from the operational schema (own database/schema, own DB
user, own migrations folder) even when both run on one MySQL server. Rules (staging → dimensions →
facts → summaries, ETL control tables, idempotent upserts keyed on source transaction IDs, watermarks,
reconciliation) are in [`../architecture/bis-architecture.md`](../architecture/bis-architecture.md).
The web app's operational DB user has **no** access to raw Oracle data and the BIS user has read-only
access to operational tables only where a report needs it.

## 7. Related documents

- [`naming-standard.md`](./naming-standard.md) — table / column / index naming
- [`migration-standard.md`](./migration-standard.md) — how schema changes are made and reviewed
