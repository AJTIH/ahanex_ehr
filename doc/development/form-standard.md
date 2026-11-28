# Form Handling Standard

Version: 1.0

This document governs how forms are built across the web app. It sits between
[`nextjs-standard.md`](./nextjs-standard.md) (Server Components/Server Actions) and
[`api-standard.md`](./api-standard.md) (validation/response shape) — read those first if you
haven't.

## 1. Library choice

- **React Hook Form** (+ `zodResolver`) is the default form management library.
- **Zod** is the default validation library (see [`api-standard.md`](./api-standard.md) §2 — the
  same schemas in `features/<domain>/validations/` are reused here, not duplicated).
- **`useActionState`** is used only for the pre-auth / credential screens (login, forgot, reset and
  change password), which post plain `FormData` and must work before a session exists — see
  [`nextjs-standard.md`](./nextjs-standard.md) §4.
- **`useFieldArray`** (from React Hook Form) is used for dynamic repeating fields — e.g. multiple
  checklist items on a task, several assignees, or the line items of a requisition.

### Decision guide

```
Sign-in / password screens (plain FormData, no session yet)
   → useActionState + Server Action returning { error, fieldErrors }

Master-data, admin and business-record forms (create / edit any record)
   → React Hook Form + zodResolver, submitted in useTransition with
     await unwrapAction(xAction(data))    — masters follow .claude/skills/master-crud-pattern

Repeating field groups, multi-step, conditional fields
   → React Hook Form + useFieldArray
```

One pattern per form type keeps every screen of the same kind identical — don't pick a different
hook for a new record form because it happens to have only two fields.

## 2. Validation must occur at the server boundary

Client-side validation (React Hook Form's `zodResolver`, HTML `required`/`type="email"`, etc.)
improves UX by giving immediate feedback, but **it never replaces server-side validation**. The
same `zod` schema — or an equivalent one covering the same rules — must run again wherever the
data lands on the server (Server Action or API route), exactly as for `useActionState` forms in
[`nextjs-standard.md`](./nextjs-standard.md) §4. A client can always bypass the browser and submit
directly to the server.

## 3. Layering rules

- **Form components must not directly access the database.** They call a Server Action or an API
  route, nothing lower.
- **Business logic remains in services**, database operations remain in repositories — the form is
  just another Controller-level entry point onto the same layers described in
  [`../architecture/data-flow.md`](../architecture/data-flow.md). A React Hook Form submit handler
  is not a place to write business rules.

## 4. Explicit state handling

Every form must explicitly handle, and visibly represent to the user:

```
Loading / submitting state
Success state
Error state (submission failure)
Validation state (field-level errors)
Offline state (no network — writes are never queued; see pwa-standard.md)
```

Don't leave any of these implicit — e.g. a submit button that doesn't disable while pending, or a
failed submission that fails silently, are both defects under this standard (see also
[`api-standard.md`](./api-standard.md) §3 on never silently swallowing errors). The offline state
specifically must say the action cannot proceed without a connection — never queue it, retry it
silently, or imply it succeeded; see
[`pwa-standard.md`](./pwa-standard.md) for why CHAMS has no offline mutations.

## 5. React Hook Form example (complex form)

Build every field with shadcn's `Field` component (`Field`, `FieldLabel`, `FieldError`,
`FieldDescription`, `FieldSet`, `FieldLegend` from `@/components/ui/field`) around shadcn controls
(`Input`, `Textarea`, `Select`, `Checkbox`, `RadioGroup`; the last three inside a React Hook Form
`Controller`). Strict shadcn applies ([`ui-standard.md`](./ui-standard.md) "Strict shadcn rule"): no
native `<select>`/checkbox/radio, no hand-written error `<p>`. The existing `user-form.jsx` and
`role-form.jsx` are the reference implementations — copy their shape. (The approved login page and the
password screens keep their `features/auth/components/password-field.js` helpers.)

```jsx
<Field className="gap-1" data-invalid={Boolean(errors.title)}>
  <FieldLabel htmlFor="title" className="text-xs">Title</FieldLabel>
  <Input id="title" {...form.register("title")} aria-invalid={Boolean(errors.title)} />
  <FieldError className="text-xs" errors={[errors.title]} />
</Field>
```

```javascript
// src/features/task/components/task-form.jsx
"use client";

import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useState, useTransition } from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { createTaskSchema } from "../validations/task-validation";
import { createTaskAction } from "../actions/task-actions";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";

export function TaskForm({ departments }) {
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const form = useForm({
    resolver: zodResolver(createTaskSchema),
    defaultValues: { title: "", departmentId: null, checklist: [{ text: "" }] },
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "checklist" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(createTaskAction(data)); // rethrows the service's expected errors
        notifySaved({ entity: "task", name: data.title });
      } catch (error) {
        setSubmitError(error.message);
        notifyError("Couldn't save task", error.message);
      }
    });
  }

  // ... render fields with <Label>/<Input>/<Select>, one row per `fields` entry, an "Add item"
  // button calling append({ text: "" }), a "Remove" button calling remove(index), the inline
  // submitError, and a submit button disabled while `pending || !online`.
}
```

```javascript
// src/features/task/actions/task-actions.js
"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { taskService } from "@/features/task/services/taskService";

// authenticate (runAction) -> exactly one service call (which validates with zod AND checks the
// permission for the record) -> revalidate. The client resolver is UX only (§2).
export async function createTaskAction(data) {
  return runAction(async (actor) => {
    const result = await taskService.create(actor, data);
    revalidatePath("/tasks");
    return result;
  });
}
```

## 6. Related documents

- [`nextjs-standard.md`](./nextjs-standard.md) — Server/Client boundary, `useActionState` pattern
  for simple forms, Server Actions as a Controller entry point
- [`ui-standard.md`](./ui-standard.md) — shadcn/ui primitives used to build form UI
- [`api-standard.md`](./api-standard.md) — shared `zod` schemas, standard response/error shape
- [`../architecture/data-flow.md`](../architecture/data-flow.md) — Controller → Service →
  Repository boundary that form submit handlers must respect
