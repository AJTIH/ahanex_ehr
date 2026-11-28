---
name: master-crud-pattern
description: File-by-file template and checklist for building or reviewing a master-data CRUD feature in CHAMS (any reference/lookup table with a list + add + edit screen — campuses, buildings, rooms, departments, designations, task categories, document categories, leave types, and every future one). Use this whenever the user asks to add a new master/lookup table with a UI, add a "master" screen under Settings, build a simple reference-data CRUD, or when reviewing/fixing a master feature that looks inconsistent with the rest of the app (e.g. uses native `<select>`, `useActionState`, or a hand-rolled `<table>` instead of the established pattern). Push through this before inventing a new form/table/dialog shape from scratch — this repo has one master pattern and every master must match it exactly, not just "something reasonable."
---

# Master-data CRUD pattern

A "master" here is any small reference/lookup table administered through Settings — campuses, buildings,
rooms, departments, designations, task categories, document categories, leave types,
document sequences, etc. This repo standardises on **one** UI/file shape for all of
them. Don't re-derive a shape from general React/Next.js instinct — follow this one.

**Screen design template:** the add/edit form of every master copies the current **Add user** screen
(`src/features/user/`) — see `doc/development/ui-standard.md` §10. Layout is fixed; don't redesign it per master.

**Reference implementation:** `src/features/role/` is the closest existing example of the list → form →
row-actions → info-dialog shape and of the action → service → repository wiring (`runAction` +
`unwrapAction`, service object taking `actor`, audit in the same transaction). `src/features/user/` is the
richer variant with assignments. Roles also show the `is_active` flag (Active checkbox on edit, badge in
the table). The first pure reference-data master built (Departments, planned in
`doc/plan/phase-1-platform-foundation.md`) becomes the canonical reference: build it strictly to this
document, review it, then record its path here. Don't add optional extensions (detail page, filters) to
that first master unless it genuinely needs them — keep the reference minimal.

**Config-driven variants (many similar lists, one set of files):** `src/features/doc-master/` (3 Doc lists) and `src/features/hr-master/` (18 HR lookup lists with an optional parent and an optional extra field). Use this shape when the lists have the same fields; the config file is the only place that names tables and columns.

## The file set

One master = one `src/features/<name>/` folder with exactly these files. Layering follows the
repo-wide rule: **page/action (controller) → service (business rules) → repository (DB only)**.
A domain that owns several related masters (e.g. `organization` → campuses + buildings + rooms) is still one
feature folder with one service file; each master gets its own table/form/row-actions/pages files.

```
<name>/
├── repositories/<name>Repository.js — raw SQL via db.execute(), no business logic
├── services/<name>Service.js        — `<name>Service` object: permission, zod parse, rules, transaction + audit
├── validations/<name>-validation.js — createXSchema + updateXSchema (update = create.partial())
├── actions/<name>-actions.js        — "use server"; runAction(actor => one service call) + revalidatePath
├── components/<name>-form.jsx       — "use client"; RHF + zodResolver, used by both new/edit pages
├── components/<name>s-table.jsx     — TanStack columns + <DataTable>
├── components/<name>-row-actions.jsx— dropdown (View?/Edit/Delete) + delete AlertDialog
└── pages/
    ├── <name>-page.js               — list (Server Component, calls the service directly)
    ├── create-<name>-page.js        — /new
    └── edit-<name>-page.js          — /[id]/edit
```

Also add route-level `loading.js` files next to each page route (`src/app/(portal)/(settings)/<plural-name>/loading.js`
for a Settings screen — use the owning module's route group otherwise,
`new/loading.js`, `[id]/edit/loading.js`, and `[id]/loading.js` if there's a detail page) — see
"Loading skeletons" below.

### Shared building blocks (create once, with the first master)

These live in `src/components/common/` and `src/lib/` and are reused by every master. Build them
with the first master; never fork a copy per master.

- `data-table.jsx` — TanStack Table over shadcn `Table` (search, pagination, `toolbar` slot, empty message)
- `saving-overlay.jsx`, `master-info-dialog.jsx`, `pending-link-icon.jsx`
- `master-list-skeleton.jsx`, `master-form-skeleton.jsx`
- `back-button.jsx`, `back-to-settings-button.jsx`
- `src/lib/errors.js` — `AppError`, `errors.*` factories, `isDuplicateEntryError`, `toActionErrorMessage`
- `src/lib/action-result.js` — `actionError` (server) / `unwrapAction` (client)
- `src/lib/auth/run-action.js` — `runAction(fn)`: authenticates and returns expected failures as data
- `src/lib/auth/authorization.js` — `requirePermission`, `requirePagePermission`, `hasPermission`
- `src/lib/notify.js` — `notifySaved`, `notifyDeleted`, `notifyError`, `notifyWarning` (wrapper over `sonner`)
- `src/services/auditService.js` — `auditService.record(entry, conn)`

All of these already exist (`sonner` and `@tanstack/react-table` are installed) — reuse them, never fork
a per-master copy. Any *further* package is a dependency decision: flag it first
(`doc/ai/ai-development-rules.md`).

### Repository

Plain `db.execute()` calls, named `createX`, `getXById`, `listX`, `updateX`. No validation, no
`AppError`, no business rules — just SQL with parameters. Every function takes an optional last
argument `conn = db` so the service can run it inside `withTransaction()`. `updateX` uses
`COALESCE(?, column)` per field so a partial update payload only touches the fields it actually
received, and always re-fetches with `getXById` before returning. List/detail queries name their
columns (no `SELECT *`), and `listX` is bounded (`LIMIT`) per CLAUDE.md rule 16.

### Service

One exported object per feature (`export const departmentService = { … }`); every method takes the
authenticated `actor` first. Order inside a write: **permission → validate → business rules → one
transaction (write + audit)**. Authorization lives here, not only in the action, because the API route
for the mobile app calls the same service.

```js
export const departmentService = {
  async create(actor, input) {
    await requirePermission(actor, "ORG.DEPARTMENT.MANAGE");   // 1. authorize (+ data scope)
    const data = createDepartmentSchema.parse(input);          // 2. validate shape
    await assertParentDepartmentInCampus(data);                // 3. business rules
    try {
      return await withTransaction(async (conn) => {           // 4. write + audit, one transaction
        const department = await departmentRepository.createDepartment(data, conn);
        await audit(actor, conn, { eventType: "DEPARTMENT_CREATED", entityType: "department",
          entityId: department.id, newValues: { code: department.code, name: department.name } });
        return department;
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) {
        throw new AppError("A department with this code already exists.", {
          code: "DEPARTMENT_CODE_ALREADY_EXISTS", status: 409,
        });
      }
      throw error;
    }
  },
};
```

(`audit()` is the small local helper `roleService.js` uses: it adds `actorUserId`, `campusId` and the
request IP, then calls `auditService.record(entry, conn)`.)

Every master needs a `get(actor, id)` that throws `AppError("X not found.", { code: "X_NOT_FOUND",
status: 404 })` when missing — `edit-<name>-page.js` catches that exact code to call `notFound()`.
**Deactivate, never hard-delete** (`updateX(id, { isActive: false }, conn)`, column `is_active`): other
tables (users, tasks, employees, documents) reference master rows and a deleted row would break
traceability. The service must also refuse to deactivate a row that is still in use where that matters
(e.g. a department that still has active employees or open tasks — check first). Deactivation is
audited like any other change.

### Validation — zod, not manual checks

`updateXSchema = createXSchema.partial().extend({ isActive: z.boolean().optional() })`. For an
optional numeric field the user can leave blank, don't use `z.coerce.number()` — coercing `""`
gives `0`, silently turning "not set" into a real zero. Instead let the form convert blank to
`null` itself (`setValueAs: (v) => (v === "" ? null : Number(v))`) and make the schema
`.optional().nullable()`. Codes (`code`) are trimmed, upper-cased
and length-limited in the schema. Money inputs follow `doc/database/database-standard.md` §4.

### Actions — one per operation, through `runAction`

```js
"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { departmentService } from "@/features/department/services/departmentService";

export async function createDepartmentAction(data) {
  return runAction(async (actor) => {                          // authenticates
    const result = await departmentService.create(actor, data); // exactly one service call
    revalidatePath("/departments");
    return result;
  });
}
```

`runAction` authenticates and converts expected failures (`AppError`, `ZodError`, forbidden) into an
`{ __actionError }` result; the client turns that back into an `Error` with `unwrapAction()`. Never
`throw` an expected failure out of an action: in a production build Next.js replaces a thrown
action's message with a generic one, so the user would never see "code already exists". Unexpected
errors still throw and are logged without leaking SQL.

The action does **not** call `requirePermission` itself — the service does, so the web action and the
mobile API route share one authorization path. `revalidatePath("/<plural-name>")` runs inside the
callback after every successful mutation. Delete actions call the service's deactivate method, never a
raw DB delete. Permission codes follow `MODULE.ACTION` / `MODULE.ENTITY.ACTION`
(`doc/database/naming-standard.md`); don't invent a code without adding it to the permission seed.

### Form component — the one every master must match

Client component, React Hook Form + `zodResolver`, shadcn `Field` wrappers around shadcn controls
(`Input`, `Textarea`, `Select`+`Controller`, `Checkbox`+`Controller`) inside a `<Card>`. Strict shadcn:
no native `<select>`/checkbox/radio, no hand-written `FieldError`. Structure:

```jsx
<form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
  <SavingOverlay show={pending} />
  <Card>
    <CardHeader>
      <CardTitle>Basic information</CardTitle>
      <CardAction>
        <MasterInfoDialog title="..." whatIsIt="..." whatItsFor="..." example={...} />
      </CardAction>
    </CardHeader>
    <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      <Field className="gap-1" data-invalid={Boolean(errors.code)}>
        <FieldLabel htmlFor="code" className="text-xs">Code</FieldLabel>
        <Input id="code" {...register("code")} aria-invalid={Boolean(errors.code)} />
        <FieldError className="text-xs" errors={[errors.code]} />
      </Field>
      {/* ...one such Field per field. Active flag (edit only): */}
      <Controller control={control} name="isActive" render={({ field }) => (
        <Field orientation="horizontal" className="self-end pb-2">
          <Checkbox id="isActive" checked={field.value} onCheckedChange={(c) => field.onChange(c === true)} />
          <FieldLabel htmlFor="isActive" className="text-xs font-normal">Active</FieldLabel>
        </Field>
      )} />
    </CardContent>
  </Card>
  {submitError && <p role="alert" className="text-sm text-destructive">{submitError}</p>}
  <div className="flex items-center gap-2">
    <Button type="submit" disabled={pending}>{pending ? "Saving..." : isEdit ? "Save changes" : "Create ..."}</Button>
    <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
  </div>
</form>
```

**Form spacing (compact, required on every master register/edit form):** `<form>` uses `gap-4`
between the card, error and buttons; the field grid is `grid gap-x-4 gap-y-3`; each `Field` takes
`className="gap-1"` (its default is `gap-2`); every `FieldLabel` and `FieldError` takes
`className="text-xs"` (the Active checkbox's label is `"text-xs font-normal"`). Don't change the
`Field`/`Label` primitives themselves — dialogs and other non-master forms keep their defaults.

`isEdit = Boolean(existingRecord)` picks the schema and the submit label; `onSubmit` wraps the
action call in `startTransition` from `useTransition`, always as `await unwrapAction(xAction(payload))`,
and pushes to the list route on success. Field errors use shadcn's `FieldError` from
`@/components/ui/field` (`errors={[errors.x]}`). The submit button is disabled when
`pending || !online` (`useOnlineStatus()`).
**`SavingOverlay`** is required on every master form, rendered first inside the `<form>`, fed the same
`pending` flag as the submit button — it's a full-screen blocking overlay so a double-click can't
double-submit while the Server Action is in flight. (Being online is assumed: a master form must
disable submit and say it needs a connection when offline — `doc/development/pwa-standard.md` §4.)

**`MasterInfoDialog` is required on every master's form**, in the `CardHeader`'s `CardAction`, even
when the master feels self-explanatory. Write real `whatIsIt`/`whatItsFor` copy and an `example` (a
`<pre>` block or a couple of realistic sample rows). Example copy, e.g. for the department
master: *what it is* — "A unit of the organisation that owns people, work and budgets"; *what it's for* —
"Tasks, approvals, role scopes and reports are grouped by department; a department can have a parent
to express the reporting hierarchy"; *example* — `NURS  Nursing  (parent: —)`, `NURS-ICU  Intensive Care  (parent: NURS)`.

### Table + row actions

`<name>s-table.jsx` defines TanStack `columns` (plain data — formatting like `Badge` for status/enum
fields lives in a column's `cell`, not pre-formatted in the service) and renders
`<DataTable columns={columns} data={items} searchPlaceholder="..." pageSize={10}
emptyMessage="No ... yet — add one to get started." toolbar={optional filters} />`.

`<name>-row-actions.jsx` is a `DropdownMenu` (View if there's a detail page / Edit / Delete) plus an
`AlertDialog` for delete (deactivate) confirmation. The delete handler must call
`event.preventDefault()` in the `AlertDialogAction`'s `onClick` and only close the dialog
(`setDeleteOpen(false)`) after the Server Action resolves — otherwise a failed delete closes the
dialog anyway and the error has nowhere to display. The dropdown's **Edit** item uses
`<PendingLinkIcon icon={Pencil} />` in place of a bare `<Pencil />` — it swaps to a spinner for that
one link while its navigation is pending (via `useLinkStatus`), so a slow edit-page fetch doesn't
leave the row looking unresponsive.

### Toast notifications (create / update / delete / error)

Every master form and row-actions file fires a toast through `src/lib/notify.js` — never call
`toast()` from `sonner` directly, so wording, icon and timing stay identical across all screens.
The `<Toaster />` is mounted once in `src/app/layout.js` (top-right, `richColors`, `closeButton`) —
don't add a second Toaster or override its position per page.

`entity` is the lower-case singular noun shown to the user ("campus", "department"); `name` is
the record's display name and is optional (falls back to "The <entity> has been ...").

Form `onSubmit` — toast **before** `router.push()` (the root-level Toaster survives navigation), and
keep the inline `submitError` `<p>` alongside the error toast:

```jsx
try {
  if (isEdit) await unwrapAction(updateDepartmentAction(department.id, payload));
  else await unwrapAction(createDepartmentAction(payload));
  notifySaved({ entity: "department", name: data.name, isEdit });
  router.push("/departments");
} catch (error) {
  const message = error?.message ?? "Something went wrong. Try again.";
  setSubmitError(message);
  notifyError("Couldn't save department", message);
}
```

Row-actions `handleDelete` — success toast after `setDeleteOpen(false)`; on failure the dialog stays
open with its inline `deleteError` **and** an error toast:

```jsx
await unwrapAction(deleteDepartmentAction(department.id));
setDeleteOpen(false);
notifyDeleted({ entity: "department", name: department.name, verb: "deactivated" });
// in catch:
setDeleteError(message);
notifyError("Couldn't deactivate department", message);
```

Durations: success 3s, warning 5s, error 6s — set in `notify.js`, not per call. Don't add info,
loading or `toast.promise` toasts to a master (`SavingOverlay` already covers in-flight state).

### Pages

- **List** (`<name>-page.js`): Server Component, calls `listX()` from the service directly (no client
  fetch), renders inside `<Card><CardHeader><div className="flex items-center gap-2">
  <BackToSettingsButton /><CardTitle>X ({items.length})</CardTitle></div>
  <CardAction><Button asChild><Link href="/x/new"><Plus />Add x</Link></Button></CardAction>
  </CardHeader><CardContent><XTable .../></CardContent></Card>`. `BackToSettingsButton` is required on
  every Settings master's list page — the sidebar does not list every master directly (see the
  `/settings` menu page), so this is the only way back to that menu short of the browser's back button.
- **Create** (`create-<name>-page.js`) and **Edit** (`edit-<name>-page.js`): a small header (icon +
  title + one-line description + a ghost "X to close, back to list" button) above `<XForm />` /
  `<XForm x={existing} />`. Edit fetches with the service and calls `notFound()` on the `X_NOT_FOUND`
  `AppError` code. The close button's `<X />` icon takes
  `className="text-primary/70 group-hover/button:text-primary"` (the `Button` primitive already
  carries `group/button`) — the `--primary` treatment, not the categorical chart palette.

### Loading skeletons

Every master route gets a route-level `loading.js` next to its `page.js`, rendering the matching
skeleton from `src/components/common/`:
- `<plural-name>/loading.js` → `<MasterListSkeleton />`
- `<plural-name>/new/loading.js` and `<plural-name>/[id]/edit/loading.js` → `<MasterFormSkeleton />`
- `<plural-name>/[id]/loading.js` → a `MasterListSkeleton`-shaped equivalent for detail pages that
  have one.

Each is a two-line file: `import { MasterListSkeleton } from "@/components/common/master-list-skeleton"; export default function Loading() { return <MasterListSkeleton />; }`
— don't hand-build a bespoke skeleton per master.

### Back navigation

- **`BackButton`**: generic "go up one level" control — used on a master's **detail** page, pointed at
  that master's own list route (`<BackButton href="/departments" label="Back to warehouses" />`),
  placed to the left of the title in the header's `flex items-start gap-2` wrapper.
- **`BackToSettingsButton`**: a fixed-destination wrapper around `BackButton` pointed at `/settings`,
  used on every master's **list** page.
- Both render an `ArrowLeft` coloured `text-primary/70 group-hover/button:text-primary` — the app's one
  navigation accent.

### Icon accent colors

Lists of distinct icons (the `/settings` menu page's links, the sidebar's top-level nav rows) use the
categorical, theme-aware palette in `src/constants/icon-accents.js` — cycling
`ICON_ACCENTS[i % ICON_ACCENTS.length]` across the list so neighbouring items read as distinct
categories. Each entry is `{ rest, hover }`: dimmed at rest (`text-chart-N/60`) so a dense icon list
doesn't turn into confetti, full colour on hover. A single repeated navigation control uses
`--primary` instead. A new master doesn't need to touch `icon-accents.js`; its entries pick up a colour
from their position in the cycle.

### Nav entry

`src/constants/nav.js` holds the module registry (`modules[]`): each module has `groups` (live
links) and `soon` (planned, rendered disabled). **Master/reference-data screens belong to the Settings &
Master module** (`key: "settings"`): add `{ title: "X", url: "/x", icon: SomeLucideIcon }` to the
`items` of the matching `groups` entry (`{ label: "Security", items: [...] }`; create e.g. an
"Organisation" group and drop it from `soon` when its first screen ships). Also add the route's URL to
the module's `prefixes` (so `moduleForPath()` resolves the sidebar) and the new permission's prefix
(e.g. `"ORG."`) to `permissionPrefixes` (so a role holding only that right can open the module). Don't
create a new module for a master — only a genuinely new domain area gets its own `modules[]` entry.

## Optional extensions (only when the master actually needs them)

- **Detail/view page** (`<name>-detail-page.js`, linked from the table's code/name cell and a "View"
  row action): add this only when a master has enough related data to justify a page beyond inline edit
  — e.g. a campus showing its buildings and departments, or a department showing its staff and open work.
  A master with just a handful of scalar fields (designation, task category) doesn't need one. When
  you do add one, give it a `BackButton` and its own `<name>s/[id]/loading.js`. **Card spacing:** the
  page's outer wrapper is `flex flex-col gap-3` and any side-by-side card row is
  `grid gap-3 lg:grid-cols-2` — never `gap-4` or wider between cards. `InfoRow` lists inside a card
  stay `flex flex-col gap-2` (or `grid gap-2 sm:grid-cols-2`).
- **Filters toolbar** (`<name>-filters.jsx`, passed as the table's `toolbar` prop): a client component
  reading/writing `useSearchParams` for server-side filtering. Add only when a master has a field worth
  filtering by (e.g. department status, campus), not by default.

## Card density and figure colours

The gap rule applies to every page in the app. It covers the space **between** cards and page blocks
only; form / field spacing (`gap-4`, `gap-x-4 gap-y-3`) and the padding inside a card are unchanged.
The font-colour rule is for report / dashboard figures.

- **Gaps:** page wrapper `flex flex-col gap-3` (create / edit pages, detail pages, dashboards and
  their loading skeletons); every card row `grid grid-cols-1 gap-3 lg:grid-cols-2` (figure-tile row
  `gap-3 sm:grid-cols-2 xl:grid-cols-4`). Never `gap-4` / `gap-5` / `gap-6` between cards.
- **Font colour carries meaning**, using the theme chart tokens (they have light and dark values) as
  full literal class names so Tailwind keeps them: `text-chart-1` blue = open / in-progress
  work and headcount, `text-chart-4` sky = informational counts, `text-chart-2` green = completed / on
  track / compliant, `text-chart-3` amber = pending / due soon / awaiting approval, `text-chart-5` red =
  overdue, breached SLA, expired or rejected. Zero or empty cells stay `text-muted-foreground`. A
  figure compared with a plan or standard turns red when it falls short and green otherwise (e.g. actual
  vs target for a KPI). Keep one `TEXT` tone map per view rather than
  scattering class strings.

## Seed data

Every master gets its example rows seeded into `database/seed.js`, idempotently (`INSERT IGNORE ...`
keyed on the unique code, or an upsert) — never a one-shot, non-idempotent demo script. Resolve foreign
keys by code (`SELECT id FROM campuses WHERE code = 'TMC'`), never by hard-coded IDs. This lets the app
be browsed with real-looking data immediately after a fresh migration. Seed rows for Phase 1 are listed
in `doc/plan/phase-1-platform-foundation.md`.

## Build checklist

Use this for any new master:

```
[ ] Flag schema change, get go-ahead (never add a migration silently)
[ ] Migration (new file, never edit an applied one — doc/database/migration-standard.md)
[ ] Repository
[ ] Service object (permission + zod validation + business rules + withTransaction + audit
    + AppError on conflict/not-found); `is_active` deactivate, never delete
[ ] Validation schemas (create + update)
[ ] CRUD Server Actions (runAction → one service call → revalidatePath; forms use unwrapAction)
[ ] Form component with MasterInfoDialog + SavingOverlay + notifySaved/notifyError toasts
[ ] Table + row actions (dropdown with PendingLinkIcon on Edit + deactivate AlertDialog + notifyDeleted/notifyError toasts)
[ ] List page with BackToSettingsButton; create/edit pages with accented close icon
[ ] loading.js for each route (MasterListSkeleton / MasterFormSkeleton)
[ ] Nav entry in the Settings module's matching group (+ prefixes, permissionPrefixes)
[ ] Permission codes added to the permission seed
[ ] Seed example rows in database/seed.js (idempotent)
[ ] Tests (copy the shape of features/role/test + integration): service (permission incl. wrong
    campus, validation, duplicate -> 409, not found, deactivate not delete, audit row in the same
    transaction), form (FieldError validation, server error, pending, offline, locked code on edit),
    table (Active/Inactive from is_active), repository integration (is_active round-trip), and an e2e
    spec (create, duplicate, edit, deactivate/activate, read-only user refused)
[ ] `npm run test:all` passes (or lint + test + build, plus integration/e2e as relevant);
    phase checklist and Version.MD updated
```

## What NOT to do

- Don't use `useActionState` + native `<select>` + a hand-rolled `<table>` for a master.
  `useActionState` is only for the sign-in / password screens (`doc/development/form-standard.md` §1);
  every master uses React Hook Form so all master screens behave identically.
- Don't skip `MasterInfoDialog` because the master "feels obvious" — the person filling the form isn't
  always the person who understands why the table exists.
- Don't hard-delete a master row from a Server Action — deactivate (`isActive = false`) so nothing that
  already references it breaks.
- Don't `throw` an expected failure from a Server Action or call `requirePermission` only in the
  action — use `runAction` and authorize in the service.
- Don't call `toast()` from `sonner` directly in a master, or skip the toast on save/update/delete/error
  — go through `src/lib/notify.js`.
- Don't invent a new module for a master — it belongs in Settings.
- Don't build a transactional document (approval request, task, recruitment requisition, document version) with this pattern. Masters
  are plain reference data; transactional records go through their own service inside `withTransaction()` (with an audit
  event) and have their own plan file.
