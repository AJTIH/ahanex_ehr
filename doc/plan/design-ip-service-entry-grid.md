# Design: IP service entry grid (IP billing, step 4 of 5)

Status: **draft for approval** — 2026-12-07. Source: `design_templates/IP_Billing/Service_entry.png`. Follows steps 1–3 (room types, IP advance, part bill).
Nothing here is built until this document is approved and a plan is written from it.

## Why

Today the desk enters one service at a time in a dialog. A patient usually has several services done together (a set of investigations, a procedure with its
consumables). The clinic's service entry screen takes all of them in one grid and one save, under one **Service #** the desk can quote, look up later and print.

## Decisions already made (by the user)

- Each save gets a **Service #**: a numbered *service entry* that groups the lines saved together, listed under View Previous and printable (series `SE`, changeable in the Numbering master).
- The columns of the template that the system has no concept for are **left out** (see Non-goals).
- A discount % column is available only to users who hold the discount right, and a discount needs a reason.

## Goals

1. On Service entry, once a patient is opened, an inline **grid**: add rows (procedure, doctor, units, rate, discount %), see each row's amount and the total, and **Save** them all.
2. **All or nothing:** one transaction writes the numbered service entry and every line; if any row is refused, nothing is saved and the message names the row.
3. A button **Add pending orders** loads the admission's waiting doctor's orders into the grid as rows; saving them fulfils those orders.
4. The same rules as the single entry today, per row: active procedure, rate within the procedure's lowest–highest, quantity 1–99, active doctor, a date not in the future and not before the admission, and the campus policy on entering a service without an order.
5. **Previous entries:** the admission's services grouped by Service # (date, who entered, lines, total), each with Print slip; a line can be cancelled as today. Lines saved before this change (no number) are listed under "Earlier lines".
6. **Print slip** of one service entry.

## Non-goals

- The co-pay, tax head, tax %, authority, insurance and package columns, and the "Type: Multiple" field: the system has no co-pay, tax, scheme or package concept yet.
- Cancelling a whole service entry in one action (lines are cancelled one by one, as now); editing a saved line (a correction is cancel and enter again, as now).
- Changing how services are charged: the part bill and the IP bill read the same lines as before.

## Approaches considered

- **A (chosen):** an inline grid; a small numbered header table; each line keeps its own row in `ip_service_entries` with a link to the header.
- B: keep the dialog and add a "multiple" mode. Rejected: still one screen per service and no place for a Service #.
- C: a grid with no number. Rejected by the user: the template has a Service # and View Previous.

## Design

### Data (migration 0135, to be approved with the plan)

- `ip_service_batches(id, campus_id, admission_id, service_no VARCHAR(20), entry_at DATETIME(3), request_id CHAR(36) NULL, created_at, created_by)`; unique
  `(campus_id, service_no)` and `(campus_id, request_id)` (the double-submit guard, as for advances); index `(admission_id, created_at)`. The header is never
  edited or deleted; its state is derived from its lines.
- `ip_service_entries` gains nullable `batch_id` (FK to the header, index). Existing rows stay NULL.
- Numbering series `IP_SERVICE` (prefix `SE`, width 6) in `numbering-series.js` and the default prefixes seed.
- Right `IP.SERVICE.PRINT` (print a service slip), granted to Super admin and Admin; the discount keeps `IP.SERVICE.EDIT`, orders `IP.SERVICE.ORDER.ADD`, entering `IP.SERVICE.ADD`, cancel `IP.SERVICE.CANCEL.ADD` (unchanged).

### Ownership (rule 2)

`ipServiceService` stays the only writer of `ip_service_entries`, orders and the new header. The one-line `perform` is split: its checks and the insert move into an
internal `performIn(actor, conn, admission, row)` that both `perform` (kept, used by tests and callers) and the new `enterBatch` call, so the rules live in one place.

### Rules

- `enterBatch(actor, admissionId, input)`: right `IP.SERVICE.ADD`; `input = { requestId, entryDate, entryTime, rows: [{ orderId?, procedureId, quantity, rate, doctorId?, performedDate?, performedTime?, discountPercent?, discountReason? }] }`, 1–30 rows.
- The admission must be ADMITTED. The entry date and time default to now (clinic clock); a row without its own date takes the entry's; no row may be in the future or before the admission.
- A row with `orderId` must be a waiting order of this admission for the same procedure; each order may appear once; it is marked performed in the same transaction (and refused 409 if someone else just handled it). A row without an order follows the campus "allow entry without an order" policy.
- **Discount:** `discountPercent` (0–100, up to 2 decimals) needs `IP.SERVICE.EDIT`, and a reason when above 0; the discount amount is worked out on the server from the amount (paise, rounded), never taken from the form. A user without the right who sends a discount is refused.
- The same procedure may appear in several rows (different doctors, times).
- One transaction: take the number (`IP_SERVICE`), insert the header, insert each line (with `batch_id`), fulfil the orders, audit `IP_SERVICE_BATCH_ENTERED` (number, row count, total; no clinical detail) and each line's existing audit event.
- A second save with the same `requestId` is refused (409 "already saved").
- Reading the previous entries and printing a slip are audited like other IP reads (`IP_SERVICE_SLIP_PRINTED`).

### Screen (Service entry, `/ip/services?patient=<number>`)

- Header strip: patient, IP no., room type / room / bed, consultant, nursing station, admitted on, **Service #** ("given when saved") and the **Entry date / time** field.
- The grid: Date, Procedure (searchable, shows its category and group), Doctor (defaults to the consultant), Units, Rate (defaults to the standard rate, editable within the limits), Disc % (only with the right, with a reason field that appears when above 0), Amount, remove. A total row. **Add row**, **Add pending orders**, **Save**, **Clear**.
- Below: **Previous entries** (grouped by Service #, expandable lines, totals, Print slip, cancel line) and **Earlier lines**; the waiting orders panel (with the cancel-order action, as now).
- Mobile: each row stacks as a card; shadcn components; works in light and dark.
- The old "Enter service" dialog is replaced by the grid; the existing orders list, overview and per-admission page keep working.

### Code touched

`ip-service` (service, repository, validation, actions, components: grid, previous entries, slip page; the `perform` split), `numbering-series` constants and seed,
`permission-catalogue`, route `(portal)/(ip)/ip/services/slip/[id]/`, tests (unit, integration), `Version.MD`.

## Risks

- A grid with many rows and server checks per row: bounded at 30 rows and one transaction; each row's procedure is looked up once.
- Refactoring `perform` risks changing today's behaviour: its existing unit and integration tests are kept and extended.
- Discount entered at save time bypasses the later "discount a line" action: both write the same columns and need the same right and a reason.

## Left to the builder

Column widths, keyboard handling inside the grid (Enter to add a row), the slip layout and wording.

## Open points for the user

None: the prefix is `SE` (changeable in the Numbering master), a row's date defaults to the entry date, and the discount follows the existing `IP.SERVICE.EDIT` right.
