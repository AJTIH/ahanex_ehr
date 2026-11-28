# Next.js Server/Client Component Standard

Version: 1.0

This project defaults to **Server Components everywhere**. `'use client'` is the exception, applied
to the smallest possible file, never to a whole page/layout because *one* element on it needs
interactivity.

## 1. Default rule

> **Every file is a Server Component unless it specifically needs client-only capability.**

Add `'use client'` to a file only if that file itself needs:

- State or event handlers (`useState`, `onClick`, `onChange`, ...)
- Lifecycle/effects (`useEffect`)
- Browser-only APIs (`localStorage`, `window`, `navigator.geolocation`, ...)
- A custom hook that itself needs any of the above
- `useActionState` / `useFormStatus` / `useOptimistic` (React hooks used for Server Action UX)

If none of those apply, leave the file as a plain Server Component (no directive, `async function`
allowed for direct data fetching).

## 2. Never promote a whole page to Client to get one interactive piece

**Do not** do this:

```javascript
// app/dashboard/page.js
'use client'   // ❌ the whole dashboard now ships as client JS

export default function DashboardPage() {
    const [filter, setFilter] = useState('ALL');
    // ...fetches, renders, everything
}
```

Instead, **extract only the interactive piece into its own small Client Component**, and keep the
page itself a Server Component that fetches data and composes pieces together:

```javascript
// app/dashboard/page.js — Server Component (default, no directive)
import DashboardHeader from './dashboard-header';           // Server Component
import StockFilterControls from './stock-filter-controls';  // Client Component (owns its own state)
import { getStockSummary } from '@/features/stock/services/stockService';

export default async function DashboardPage() {
    const stock = await getStockSummary();

    return (
        <div>
            <DashboardHeader stock={stock} />
            <StockFilterControls />
        </div>
    );
}
```

```javascript
// app/dashboard/stock-filter-controls.js
'use client'

import { useState } from 'react';

export default function StockFilterControls() {
    const [filter, setFilter] = useState('ALL');
    // ...only this piece ships as client JS
}
```

This applies at every level, not just top-level pages: if a component is 95% static and 5%
interactive (e.g. a card with one "expand" toggle), split the interactive 5% into its own leaf
Client Component and keep the rest as a Server Component around it.

## 3. Why this matters here

- Once a file has `'use client'`, **everything it imports and directly renders joins the client
  bundle**. A `'use client'` at the top of a large page silently drags its entire import tree into
  client JavaScript. Keeping the directive on small leaf files keeps bundles small.
- Server Components can fetch data and read secrets (API keys, DB credentials) directly — see
  [`../database/database-standard.md`](../database/database-standard.md) and
  [`security-standard.md`](./security-standard.md) — without ever exposing them to the browser.
  Only environment variables prefixed `NEXT_PUBLIC_` reach the client; keep server-only reads
  (`process.env.DB_PASSWORD`, etc.) inside Server Components/Server Actions/repositories, never in
  a `'use client'` file.
- A Server Component can still be **passed as a child/prop** into a Client Component (e.g. a
  `<Modal>` Client Component wrapping a server-rendered `<Cart>`) — this is the correct way to keep
  server-rendered content inside an interactive shell without converting the content itself to
  client code.

## 4. Server Actions for mutations

Prefer a Server Action (`'use server'`) over a client-side `fetch()` to an API route for form
submissions from the web app.

This section covers Server Actions themselves (the server-side entry point). For how to build the
*form* that calls one — `useActionState` vs. React Hook Form, field arrays, explicit
loading/success/error/validation states — see [`form-standard.md`](./form-standard.md), which is
the authoritative doc for form handling.

**Server Actions still go through the same layers as an API route** — see
[`../architecture/data-flow.md`](../architecture/data-flow.md). A Server Action is a second kind of
Controller: it validates, checks auth, and calls exactly one service function. It must never
contain business logic itself, and it must call the **same** service used by the equivalent
`app/api/...` route — see the "one API, multiple clients" rule in
[`../architecture/architecture.md`](../architecture/architecture.md) §4. The mobile app (React
Native/Expo) cannot call Server Actions, so any logic reachable from a Server Action must also be
reachable through a normal API route for mobile — the Server Action is a web-only *entry point*
onto shared logic, never a place to write logic that only the web app gets.

### Rules

1. **Always verify authentication and authorization inside every Server Action**, even when the
   form only renders on an already-authenticated page. Don't rely on the page boundary alone.
2. **Validate with the same `zod` schemas from `features/<domain>/validations/`** used by API routes —
   see [`api-standard.md`](./api-standard.md) §2. The service runs the parse (and the permission +
   data-scope check), so the Server Action and the API route cannot drift apart. Never trust
   `FormData` any more than a JSON request body.
3. Return validation/business errors as data, never throw them across the server/client boundary:
   in a production build Next.js replaces a thrown action's message with a generic one. CRUD actions
   use `runAction()` (returns `{ __actionError }`, rethrown on the client by `unwrapAction()`);
   `useActionState` auth forms return `{ error, fieldErrors }`. Reserve `throw` for genuinely
   unexpected failures.
4. Keep the Server Action itself thin — authenticate, call the one service function, revalidate,
   return a result. All business logic stays in the service layer.

### Example

Two real patterns exist in this codebase — pick by form type (see
[`form-standard.md`](./form-standard.md) §1).

**Sign-in / password form (`useActionState`)** — `src/features/auth/actions/auth-actions.js` +
`src/features/auth/components/forgot-password-form.js` (also `src/app/login/login-form.js`):

```javascript
// auth-actions.js
"use server";
export async function forgotPasswordAction(_prev, formData) {
  const failure = await run(() => passwordService.requestReset({ email: formData.get("email") }));
  return failure ?? { success: true }; // generic success: identical whether or not the account exists
}

// forgot-password-form.js
"use client";
const [state, formAction, pending] = useActionState(forgotPasswordAction, null);
// <form action={formAction}> ... <Button disabled={pending || !online}> ...
```

**Master/CRUD form (React Hook Form + `runAction`)** — `src/features/user/actions/user-actions.js`:

```javascript
"use server";
export async function createUserAction(data) {
  return runAction(async (actor) => {            // authenticates; converts expected errors to a result
    const result = await userService.create(actor, data);   // service validates + authorizes + audits
    revalidatePath("/users");
    return result;
  });
}
```

```javascript
// user-form.jsx (client)
await unwrapAction(createUserAction(payload)); // throws an Error carrying the service's message
```

Rules shown above: the action authenticates, calls **one** service function, never contains business
logic, and returns `{ error, fieldErrors }` / a result object instead of throwing expected failures.
Only same-site relative paths are accepted as post-login redirect targets (`safeNext` in
`features/auth/actions/auth-actions.js`) — never redirect to a client-supplied absolute URL.

Use `useFormStatus` (in its own small leaf Client Component, e.g. a `SubmitButton`) instead of
`useActionState`'s `pending` value when only a nested button/indicator needs the pending state.

## 5. Third-party client-only components

If a third-party component uses client-only features (`useState`, etc.) but doesn't ship its own
`'use client'` directive, wrap it in a small local Client Component rather than marking the
importing page as client:

```javascript
// app/ui/carousel.js
'use client'

import { Carousel } from 'acme-carousel';

export default Carousel;
```

```javascript
// app/gallery/page.js — stays a Server Component
import Carousel from '@/app/ui/carousel';

export default function Page() {
    return <Carousel />;
}
```

## 6. Checklist before writing `'use client'`

```
[ ] Does this specific file use useState, useEffect, or another stateful/effect hook?
[ ] Does this specific file attach an event handler (onClick, onChange, ...)?
[ ] Does this specific file read a browser-only API (window, localStorage, geolocation...)?
[ ] Does this specific file need useActionState/useFormStatus/useOptimistic?
```

If every box is unchecked, remove the directive (or never add it) and extract whatever piece
*does* need it into its own file instead.

## 7. Related documents

- [`../architecture/data-flow.md`](../architecture/data-flow.md) — Server Actions as a second
  Controller entry point onto the same Service/Repository layers
- [`ui-standard.md`](./ui-standard.md) — shadcn/ui components, most of which are themselves
  pre-built Client Component boundaries
- [`form-standard.md`](./form-standard.md) — form library choice, validation, dynamic field arrays
- [`api-standard.md`](./api-standard.md) — the shared `zod` validation schemas and error shape
- [`security-standard.md`](./security-standard.md) — env vars, secrets, auth vs. authz
- [`coding-standard.md`](./coding-standard.md) §9 — general React rules (functional components,
  `useEffect` for side effects only, derived values over duplicated state)
