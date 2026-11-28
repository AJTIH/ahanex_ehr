# UI Component Standard

Version: 1.0

**shadcn/ui** (built on Radix UI primitives + Tailwind CSS) is the UI component library for this
project. This document covers how it's used here; general React rules are in
[`coding-standard.md`](./coding-standard.md), Server/Client boundary rules in
[`nextjs-standard.md`](./nextjs-standard.md), form-specific usage in
[`form-standard.md`](./form-standard.md), and the **color palette/theme tokens** in
[`ui-theme.md`](./ui-theme.md) — read that before running shadcn's `init` step, since it replaces
the CLI's placeholder colors.

## 1. What shadcn/ui is, here

Unlike a normal npm UI library, shadcn/ui components are **generated into the codebase**, not
installed into `node_modules`. Running its CLI copies a component's source into
`components/ui/` (see [`../architecture/folder-structure.md`](../architecture/folder-structure.md)),
where it becomes ordinary project code you own and can read/modify.

```bash
npx shadcn@latest add button
npx shadcn@latest add dialog
```

**Implications:**

- The Radix primitives come from the single, already-approved `radix-ui` package, so generating
  another shadcn component that only uses installed packages needs no new approval. Check first with
  `npx shadcn view <name>` (its `dependencies` list). If the component would install a **new** npm package
  (e.g. `react-day-picker`, `embla-carousel-react`), **stop and get the user's approval before installing**
  — [`security-standard.md`](./security-standard.md) §10.

### Strict shadcn rule

Every UI element is a shadcn component when shadcn has one. Order of choice:

1. a shadcn component already generated in `src/components/ui/`;
2. a shadcn component not generated yet whose dependencies are installed — generate it;
3. **only if shadcn has no such component**, an alternative composed from shadcn parts in
   `src/components/common/`, with a comment saying why.

Never use a native `<select>`, `<input type="checkbox">`, `<input type="radio">`, `<table>` or a
hand-written field-error `<p>` in a feature component — use `Select`, `Checkbox`, `RadioGroup`,
`DataTable`/`Table` and `Field`/`FieldError`. Don't add behaviour switches or business logic to a
generated `components/ui/` file; put a composite in `components/common/` instead.
- Once generated, a component in `components/ui/` is project code — follow
  [`coding-standard.md`](./coding-standard.md) for any edits to it, same as any other file.
- **Don't hand-write a UI primitive that shadcn already provides.** Before building a custom
  Button/Dialog/Select/Table/etc., check whether `npx shadcn add <component>` covers it.

## 2. Styling

**Tailwind CSS v4** is the only styling approach — no CSS-in-JS library, no separate component
library (MUI, Ant, Bootstrap, etc.) alongside shadcn. This project has **no `tailwind.config.js`**
— Tailwind v4 is CSS-first, so all configuration (color tokens, radius, dark mode) lives in
`src/app/globals.css`: plain CSS custom properties in `:root`/`.dark`, registered as Tailwind
utilities via a `@theme inline { --color-x: var(--x); }` block. Never add per-component inline
style overrides or a second source of color values — see
[`ui-theme.md`](./ui-theme.md) for the actual tokens and why they're set that way.

## 3. Server/Client boundary

Many shadcn components (`Dialog`, `DropdownMenu`, `Select`, `Popover`, `Tabs`, ...) are built on
Radix primitives that need client-side state/context, so they ship with `'use client'` already in
their generated source. This is expected and does not violate the Server-Component-by-default rule
in [`nextjs-standard.md`](./nextjs-standard.md) — the rule is about *your* pages/feature
components, not about every leaf UI primitive.

What still applies:

- A **static** shadcn component (`Card`, `Badge`, `Separator`, `Table` markup, ...) has no
  `'use client'` directive and can be rendered directly from a Server Component.
- An **interactive** shadcn component (`Dialog`, `Select`, ...) is a Client Component boundary —
  use it the same way any Client Component is used from [`nextjs-standard.md`](./nextjs-standard.md)
  §2: import it directly into a Server Component page/section, don't promote the whole page to
  `'use client'` just because one section has a `<Dialog>` in it.
- `components/ui/` primitives stay free of business logic (already required by
  [`coding-standard.md`](./coding-standard.md) §9) — a shadcn `Button` doesn't know what a
  "task" is; compose business meaning in `features/<domain>/` components that use it.

## 4. Forms

Form UI is built from shadcn's **`Field`** component (`src/components/ui/field.jsx`): `Field` wraps
each control, `FieldLabel` labels it, `FieldError errors={[errors.x]}` shows its validation message,
`FieldDescription` adds help text, and `FieldSet`/`FieldLegend` group radios or checkboxes. The
controls are shadcn `Input`, `Textarea`, `Select`, `Checkbox` and `RadioGroup` (the last three inside a
React Hook Form `Controller`). See [`form-standard.md`](./form-standard.md) §5 and the reference
`role-form.jsx` / `user-form.jsx`. shadcn's older `Form` wrapper (`FormField`/`FormItem`/…) is not
used — `Field` is its replacement and works with React Hook Form and `useActionState` alike.

## 5. Theming

Color tokens (light and dark mode) are documented separately in
[`ui-theme.md`](./ui-theme.md), sourced directly from the project's reference design. Use the CSS
variables defined there (`--primary`, `--background`, etc.) rather than hardcoding a hex/Tailwind
color class in a component — e.g. `bg-primary text-primary-foreground`, not `bg-[#3874ff]
text-white`. This is what lets `.dark` mode work automatically across every component without
per-component dark-mode overrides.

## 6. Icons

Use `lucide-react` (already in the intended stack — see
[`../architecture/architecture.md`](../architecture/architecture.md)) — it's shadcn's default icon
set, so component examples/docs line up with what's actually installed. Don't add a second icon
library.

## 7. Accessibility

Radix (and therefore shadcn) primitives handle keyboard navigation, focus management, and ARIA
attributes correctly by default. Don't bypass a shadcn component with hand-rolled `<div>`s for
something it already covers (e.g. a custom dropdown built from `onClick`/`useState` instead of
`Select`/`DropdownMenu`) — that silently reintroduces accessibility bugs shadcn already solved.

## 8. Related documents

- [`ui-theme.md`](./ui-theme.md) — the color palette and CSS variables referenced in §5
- [`nextjs-standard.md`](./nextjs-standard.md) — Server/Client boundary rules that still apply
  around shadcn's interactive components
- [`form-standard.md`](./form-standard.md) — React Hook Form + zod over the plain shadcn
  primitives, the standard way to build form UI
- [`../architecture/folder-structure.md`](../architecture/folder-structure.md) — where generated
  components live (`components/ui/`)
- [`security-standard.md`](./security-standard.md) §10 — dependency approval for new packages

## 9. Data tables

**TanStack Table** (`@tanstack/react-table`) is the standard for every data table in the app —
list pages, detail-page line-item tables, anywhere rows need sorting. It's a headless library (no
markup/styles of its own): it drives column/row/sort state, and shadcn's generated
`components/ui/table.jsx` primitives (`Table`, `TableHeader`, `TableRow`, `TableHead`,
`TableBody`, `TableCell`) still supply the actual markup and Tailwind styling — TanStack Table
never replaces shadcn's `Table`, it sits in front of it.

Don't hand-roll a `<table>`/`<thead>`/`<tbody>` for a data grid — use the shared
`DataTable` component at `src/components/common/data-table.jsx`, which wires the two together
once (`useReactTable` + `getCoreRowModel`/`getSortedRowModel`, rendered through shadcn's `Table`
primitives, with a click-to-sort header and an empty-state message). Optional props switch on
client-side search (`searchPlaceholder`), pagination (`pageSize`) and a filter slot (`toolbar`). This
paging only slices rows already sent to the browser — the **server** query must still be bounded and
paginated (CLAUDE.md rule 16):

```jsx
"use client";

import { DataTable } from "@/components/common/data-table";

const columns = [
  { accessorKey: "code", header: "Code" },
  { accessorKey: "name", header: "Name" },
  {
    accessorKey: "due_date",
    header: "Due",
    cell: ({ getValue }) => (getValue() ? dateFormat.format(new Date(getValue())) : "—"),
  },
];

<DataTable columns={columns} data={tasks} emptyMessage="No tasks yet — create one above." />
```

Because `DataTable` renders through `useReactTable` (stateful sort), it's a Client Component —
same rule as any other interactive shadcn primitive in §3: pass server-fetched data into it as a
prop from the Server Component page, don't promote the whole page to `'use client'`. Column
definitions (the `columns` array) stay plain data/JSX and can live directly in the Server
Component page next to the query, or in a small colocated `columns.js` if a page's column list
gets long enough to be worth splitting out — they are not business logic, so they don't belong in
`services/`.

Keep cell formatting (currency, dates, badges) inside a column's `cell` renderer rather than
pre-formatting values in the service/repository layer — keep presentation concerns in the UI layer.

## 10. Master settings screens — the "Add user" template

Every master / settings add-and-edit screen is built on the current **Add user** design
(`src/features/user/pages/create-user-page.js`, `components/user-form.jsx`). Don't invent a new layout:

1. **Page header** — ghost back-arrow icon button, `h1` (`font-heading text-2xl font-bold`), one-line subtitle.
2. **One `Card`** — `CardHeader` (bordered) with an identity block (avatar/initial + live name + hint) and a
   `CardAction` for status; `CardContent` as a `sm:grid-cols-2` grid of shadcn `Field`s.
3. **Fields** — `FieldLabel` (required marker on mandatory ones), the control, `FieldDescription` hint,
   `FieldError`; wide fields span both columns.
4. **Actions** — save/cancel with the shared saving overlay; add and edit use the same form component.
5. **Related blocks** (assignments, permissions) are further `Card`s below, not tabs or new pages.

Role permissions follow the module → menu → Access/View/Add/Edit/Run tree described in
`doc/plan/phase-1-platform-foundation.md` (M1-0).

## 11. Employees are identified by Emp No only — never show the Emp ID

**Rule (owner decision 2026-11-24).** The **Emp No** (`employees.employee_no`) is the only employee number a person ever sees: in tables, columns,
search boxes and placeholders, headers, cards, dialogs, descriptions, help texts, notifications, approval summaries, exports and print-outs.
The **Emp ID** (`employments.emp_id`, the number that stays across terms) is an **internal key**: it may live in the database, services,
imports and audit values, but it is **not displayed** and **not a search target**, and nothing on screen says "Emp ID". When a screen needs to name
an employee, write `Emp No <number> - <name>`.

How to apply: a new screen, column or message that identifies an employee uses `employee_no`; a "worked here before" style link shows the
person's last Emp No. Add a component test that the screen does not contain the text "Emp ID".
