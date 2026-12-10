# Design: Room type master and room rent by charge head (IP billing, step 1 of 5)

Status: **draft for approval** — 2026-12-06. Source: `design_templates/IP_Billing/Room_TYpe_setting Master.png`, `Room Rent.png`, `IP_Partbill Screen.png`.
Nothing here is built until this document is approved and a plan is written from it.

## Why

Today a bed has one of 12 fixed categories (a list in the code) and one flat day rate per category. The clinic's room type has several
charges (room rent, nursing service, RMO, support care …) and its part bill groups money by those charges. Without them the part bill
cannot show what the design shows, and a new room type needs a code change.

## Decisions already made (by the user)

- **Room type becomes a real master** (Settings → IP settings), not a code list.
- **Each charge head of a room type is a procedure category** (the existing `procedure_categories`), so rent heads and bill headings are one list.
- **Approach A:** each head is charged as its own line (one room charge line per head per period), not computed at bill time.
- The 12 existing categories become 12 room types; today's category rates move across as the room-rent head. No rate is lost.

## Goals

1. A Room type master: add / edit / deactivate, with a grid of rates per procedure category (day rate, hourly rate).
2. Every bed has a room type. Bed setup, bed board, admission request and reports read the master, not the code list.
3. Room rent generates one line per head per period; heads with a rate of 0 or no rate produce no line.
4. A Room rent details table on the admission: each stay (bed, room type, from, to, rate, days or hours, total) as in the design.
5. Existing admissions are unaffected: no line is re-charged, no total changes.

## Non-goals (not in step 1)

Fields of the design that have no home in the system yet: tax code / tax splitter (no tax engine), share amount, colour, "bed release
from", "common occupy", "admitted room category wise rate", incharge mobile, shared room type, "bystander applicable" per head. They can be added later
as plain columns. Also not here: the part bill, advance, service-entry grid, visit entry (steps 2–5).

## Approaches considered

- **A (chosen):** a charge line per head per period. Discount, cancel and audit work per head; the part bill and the final bill read the same lines.
- B: keep rent as it is and compute other heads at bill time. Rejected: nursing / support care would not be real charges; bills could disagree.

## Design

### Data (migration 0132, to be approved with the plan)

- `room_types(id, campus_id, code, name, short_name, is_icu, is_active, audit columns)`; unique `(campus_id, code)` and `(campus_id, name)`.
  Seeded **from the old category codes** (`GENERAL`, `ICU` …) so the code of a room type equals the old category value.
- `room_type_rates(id, campus_id, room_type_id, procedure_category_id, bed_id NULL, payer, day_rate, hourly_rate, effective_from, created_at, created_by)`.
  Append-only like `room_tariffs`: a new rate is a new row from a date. `payer` (`ALL` or a payer) and `bed_id` (one bed's own rate) keep today's
  overrides. Unique `(room_type_id, procedure_category_id, bed_key, payer, effective_from)`.
- `beds.room_type_id` and `bed_allocations.room_type_id` (the type when allocated; the history snapshot). Backfilled from the old `category` text,
  then NOT NULL with a foreign key. The old `category` columns are left in place and no longer read; a later migration drops them.
- `room_rent_settings.room_rent_category_id`: the procedure category that is **the room-rent head**. The migration creates, per campus, the group
  "Accommodation" and the category "Room rent" if they are missing, and points the setting at it.
- `ip_room_charges` gains `room_type_id`, `procedure_category_id` and `rate_id` (the `room_type_rates` row used). `tariff_id` becomes nullable
  (add-ons still use `room_tariffs`; a room line has `rate_id`). Existing lines are backfilled: room type from their old item code, head = room rent.
- **Period keys stay unique and old keys do not change.** The room-rent head keeps today's key (`D2026-12-03`, `B3`, `C2`, `P…`); every other head
  appends `#<procedure_category_id>`. So nothing already charged is charged again.
- `room_tariffs` remains for the add-ons (extra bed, attendant bed, isolation) only. Its old room rows are copied into `room_type_rates` and ignored after.
- Rights: new `IP.ROOMTYPE.ACCESS / VIEW / ADD / EDIT` (Super admin and Admin; seeded in the migration, listed in `permission-catalogue.js`).

### Rules (pure functions, unit tested)

- **Rate resolution** is today's order (bed + payer, bed, type + payer, type) applied per `(room type, head)`.
- **Day rate** is the screen's "Min amount". **Hourly rate** is used only for part-day lines under the partial-day policy: line amount =
  `min(day rate, hourly rate × hours)`; hourly rate 0 means pro-rata of the day rate (as today). *(my call)*
- **Missing rate:** a missing rate for the **room-rent head** blocks discharge, as today. A missing or zero rate for any other head produces no line and
  is not an error. *(my call)*
- Periods and policies (calendar day, 24-hour, cut-off, partial day) are unchanged; they are computed once per stay and each head applies to every period.

### Screens

- **Settings → IP settings → Room types** (`/settings/ip/room-types`): master list → form that follows the master-crud pattern. The form has the basic
  fields (code, name, short name, ICU, active) and a **Room amount entry** grid: one row per procedure category (pick from the existing categories),
  day rate, hourly rate; one "rates apply from" date for the grid. Saving a changed amount writes a new dated row, never an update. A rate history is shown.
- **Room tariff page** (existing) keeps per-payer and per-bed overrides and the add-ons, now naming a room type and a head.
- **Admission → Room rent**: gains the **Room rent details** table (bed, room type, from, to, rate, days/hr, total per head, grand total).
- **Bed setup / bed board / admission request**: the category choice reads the active room types. The admission request stores the room type **code**
  (same values as before, so old requests stay valid).
- A room type cannot be deactivated while an active bed uses it.

### Code touched

`ip-bed` (setup, board, validation, service, repo), `ip-room-rent` (repo, service, rules, tariff view, admission page), `consultation`
(admission request choice + validation), `ip-report` (bed counts by type), `ip-admission` (bed allocation snapshot), constants that import
`BED_CATEGORIES`; new feature `src/features/ip-room-type/`; nav (Settings → IP settings); test fixtures (`createBed` takes a room type).

## Risks

- A migration that rewrites beds, allocations and charges: tested on a copy first; backfill is idempotent; totals of every admission compared before/after
  in an integration test.
- Per-head lines multiply the rows of long stays (a few per day); the list screens are paginated and bounded already.
- `procedure_categories` are campus masters: a room type can only use a category of its campus, and a used category cannot be deleted (it is deactivated only).

## Left to the builder

Column widths, the order of grid rows, wording of messages, and the exact shape of the details table, following the design image and the master-crud pattern.

## Open points for the user

1. Is hourly-rate behaviour above right (cap at the day rate)?
2. Is "no rate for a non-room-rent head = no line, no error" right?
3. Anything from the non-goals list needed in step 1 (for example "bystander applicable")?
