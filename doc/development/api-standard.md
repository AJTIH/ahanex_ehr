# API Standard

Version: 1.0

## 1. Standard response shape

Establish this early — it's what makes the web app and mobile app easy to maintain against the
same API (see [`../architecture/architecture.md`](../architecture/architecture.md) §4).

### Success

```json
{
  "success": true,
  "data": {}
}
```

### List / paginated

```json
{
  "success": true,
  "data": [],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 150
  }
}
```

### Error

```json
{
  "success": false,
  "message": "Task not found.",
  "code": "TASK_NOT_FOUND"
}
```

Every error response has a stable machine-readable `code` in addition to a human-readable
`message`, so clients can branch on `code` without string-matching `message`.

## 2. Validation

Never trust input coming from:

```
Web browser
Mobile application
API client
Query parameters
Request body
Headers
File uploads
```

Validation happens at the API boundary (see
[`../architecture/data-flow.md`](../architecture/data-flow.md)), using `zod` schemas from
`features/<domain>/validations/` (or the top-level `src/validations/` only when a schema is genuinely
shared by several domains). Validation checks *shape and type*, not business rules — e.g. "due date is a valid
date" is validation; "assignee belongs to the chosen department" is a business rule
that belongs in the service layer.

One schema per resource/operation, named for what it validates:

```javascript
// features/task/validations/task-validation.js
import { z } from "zod";

export const createTaskSchema = z.object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(5000).optional(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]),
    dueDate: z.string().date().optional(),
    assigneeUserIds: z.array(z.number().int().positive()).min(1),
    departmentId: z.number().int().positive().optional(),
});
```

A failed `zod` parse is converted to the standard error response shape at the controller boundary
— never let a raw `ZodError` reach the client:

```javascript
const parsed = createTaskSchema.safeParse(requestBody);

if (!parsed.success) {
    return {
        success: false,
        message: "Invalid request data.",
        code: "VALIDATION_ERROR",
        errors: parsed.error.flatten().fieldErrors,
    };
}
```

`errors` is the only place field-level detail belongs in an error response — `message`/`code` stay
generic and stable so clients can branch on `code` alone.

## 3. Error handling

### Never silently swallow errors

```javascript
// Never do this
try {
    await saveTask(task);
} catch (error) {
}
```

### Never expose internal errors to clients

```json
// Bad — leaks internal implementation
{
  "error": "ER_DUP_ENTRY: Duplicate entry '123' for key..."
}
```

```json
// Good — stable, safe to show a user
{
  "success": false,
  "message": "Task reference already exists.",
  "code": "TASK_ALREADY_EXISTS"
}
```

The full internal error (stack trace, raw DB error) goes to the server log (see
[`logging.md` section below](#4-logging)), never to the HTTP response body.

## 4. Logging

Log levels: `DEBUG`, `INFO`, `WARN`, `ERROR`.

```javascript
logger.info("Task created", { taskId });
```

Never log:

```
Passwords or password hashes
Session / reset tokens
API keys, SMTP and Oracle credentials
Salary, bank, government-ID, medical or disciplinary data
Other sensitive authentication data
```

See [`security-standard.md`](./security-standard.md) for the full security-logging rules.

## 5. HTTP status codes

Use standard, predictable status codes — `200`/`201` for success, `400` for validation failure,
`401` for unauthenticated, `403` for unauthorized, `404` for not found, `409` for conflict
(e.g. duplicate), `500` only for genuinely unexpected server errors. The response `code` field
carries the specific business meaning; the HTTP status carries the general category.
