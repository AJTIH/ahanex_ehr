# Coding Standard

Version: 1.0

Applies to all JavaScript code (Next.js, Node.js, React, React Native/Expo). See
[`../architecture/architecture.md`](../architecture/architecture.md) for where code belongs, and
this document for how it should be written.

## 1. JavaScript basics

```javascript
const user = await getUserById(userId);
```

- Use `const` by default.
- Use `let` only when reassignment is required.
- **Never use `var`.**
- Prefer strict equality `===` / `!==`. Avoid implicit type coercion.
- Avoid deeply nested objects when unnecessary.
- Avoid clever one-liners when they reduce readability.
- Prefer descriptive variable names over short/ambiguous ones.

```javascript
// Good
const activeTasks = tasks.filter(task => task.isActive);

// Avoid
const x = p.filter(a => a.a);
```

## 2. Naming standards

### Functions

Use descriptive, verb-led names:

```
getUserById()
createTask()
updateTask()
deleteTask()
validateTask()
calculateTotal()
generateInvoice()
```

Avoid vague names unless meaning is genuinely obvious from context:

```
user()
process()
data()
handle()
doSomething()
```

File and component naming conventions are in
[`../architecture/folder-structure.md`](../architecture/folder-structure.md).

## 3. Function rules

Do **not** enforce a fixed line count (e.g. "10–30 lines") — this leads to artificial splitting.

> Functions should contain one clear responsibility and should remain as small as reasonably
> possible. Extract logic when a function becomes difficult to understand, test, or reuse.

```javascript
async function createTask(taskData) {
    const validatedTask = validateTask(taskData);

    const task = await taskRepository.create(validatedTask);

    return task;
}
```

This is good as-is. Don't artificially split an 8-line function into five functions.

## 4. Early returns

Prefer early returns over nested conditionals:

```javascript
// Avoid
if (user) {
    if (user.isActive) {
        return getDashboard(user);
    } else {
        return getInactiveMessage();
    }
}

// Prefer
if (!user) {
    return getUserNotFoundResponse();
}

if (!user.isActive) {
    return getInactiveUserResponse();
}

return getDashboard(user);
```

This is especially valuable in API/controller code with multiple guard conditions.

## 5. `else` is allowed

Do not follow a blanket "never use `else`" rule — it produces awkward code for no benefit.

> Prefer early returns to reduce unnecessary nesting. Use `else` when it makes the logic clearer
> (e.g. two genuinely parallel, mutually exclusive branches that both return a similarly-shaped
> value).

## 6. Magic numbers

```javascript
// Bad
if (retryCount > 5) {

// Good
const MAX_RETRY_COUNT = 5;

if (retryCount > MAX_RETRY_COUNT) {
```

Don't create constants for meaningless/obvious values (`const ZERO = 0;` is not useful).

## 7. Magic strings

```javascript
// Bad
if (user.role === "ADMIN") {

// Better
const USER_ROLE_ADMIN = "ADMIN";

if (user.role === USER_ROLE_ADMIN) {
```

Centralize business constants per domain — see the `constants/` layout in
[`../architecture/folder-structure.md`](../architecture/folder-structure.md). This matters
particularly for the status/enum values used throughout CHAMS (task status and priority, approval
decisions, document status, employment status, AI recommendation status, etc. — see [`../database/naming-standard.md`](../database/naming-standard.md)).

## 8. Async/await

Always use `async`/`await`. Do not use `.then()`/`.catch()` chains in application code.

**Don't write a try/catch that adds no value:**

```javascript
// Adds nothing — remove it
async function getTask(taskId) {
    try {
        const task = await taskRepository.findById(taskId);
        return task;
    } catch (error) {
        throw error;
    }
}

// Prefer
async function getTask(taskId) {
    return taskRepository.findById(taskId);
}
```

Use `try/catch` when you actually handle, transform, log, or add context to the error — the
error-handling rules themselves live in [`api-standard.md`](./api-standard.md) §3.

## 9. React standards

- Use functional components only. No class components.
- Keep components focused — one component, one job.
- Avoid putting business logic directly inside UI components; push it into a hook + service call.
- Prefer derived values over duplicated state. Don't store a value in state when it can be
  calculated from existing state/props.
- Keep reusable UI components (`components/ui/`) independent of business logic — these are
  shadcn/ui primitives; see [`ui-standard.md`](./ui-standard.md) before hand-building one.
- **Default to Server Components; add `'use client'` only to the smallest file that actually needs
  it** — this has its own dedicated standard, [`nextjs-standard.md`](./nextjs-standard.md), which
  also covers Server Actions. Form-specific rules (React Hook Form vs. `useActionState`) are in
  [`form-standard.md`](./form-standard.md).

```javascript
// Avoid
function TaskList() {
    // 300 lines of API calls, calculations, validation, formatting, UI
}

// Prefer
TaskList
    ↓
useTasks()
    ↓
task-service
    ↓
API
```

### `useEffect` rule

Do not use `useEffect` simply because something needs to be calculated.

```javascript
// Bad
const [total, setTotal] = useState(0);

useEffect(() => {
    setTotal(quantity * price);
}, [quantity, price]);

// Good
const total = quantity * price;
```

Use `useEffect` primarily for genuine side effects (subscriptions, imperative DOM/native APIs,
syncing with something outside React's render).

## 10. Related documents

- [`api-standard.md`](./api-standard.md) — response shape, error handling, validation
- [`security-standard.md`](./security-standard.md) — env vars, secrets, auth/authz
- [`git-standard.md`](./git-standard.md) — branching and commit messages
- [`testing-standard.md`](./testing-standard.md) — what to test first
- [`definition-of-done.md`](./definition-of-done.md) — completion checklist
