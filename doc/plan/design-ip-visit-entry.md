# Design: IP daily doctor visit entry (IP billing, step 5 of 5)

Status: **approved** — 2026-12-07, with one addition by the user: a **direct consultation fee** is entered through Visit entry (see the Amendment; it takes precedence where it differs). Source: `design_templates/IP_Billing/` (Visit entry screen). Follows steps 1–4 (room types, IP advance, part bill, service entry grid).
Nothing here is built until the plan written from it (`plan-ip-visit-entry.md`) is approved.

## Why

A consultant or visiting doctor sees an admitted patient most days and the stay is charged a visit fee for each visit. Today the desk would have to enter each visit as an
ordinary service, picking the fee from the whole procedure list. The clinic's Visit entry screen is a short, dedicated form: open the patient, choose the visit type and doctor, save.

## Decisions already made (by the user)

- **Approach A:** a visit is a **service line** (a row of `ip_service_entries`) so it joins the part bill, the IP bill and the slips with no change to them.
- The visit types come from a **visit-category setting** (procedure categories the clinic marks as visit categories).
- **One visit per doctor, per visit type, per clinic day.**

## Goals

1. Screen **Visit entry** (Daily Service Entry → Visit entry, `/ip/visits`): open an admitted patient by IP no or UHID (the Service entry lookup), then enter a visit.
2. Fields: **Visit type** (a procedure of a visit category), **Doctor** (defaults to the consultant), **Date and time** (default now, clinic clock), **Rate** (defaults to the procedure's standard rate, editable within its lowest–highest), optional **Discount %** with a reason.
3. Save writes one service line under a numbered **Service #** (the same `IP_SERVICE` series), through the same per-line rules as step 4.
4. **Previous visits:** the admission's visits grouped by day, with doctor, visit type, amount, who entered; a visit can be cancelled (as a service line is today).
5. **Summary:** visits counted per doctor and visit type, with the total fee, for the admission.
6. A **Visit categories** setting (Settings → IP) to mark which procedure categories are visit categories.

## Non-goals

- Scheme, co-pay, tax head, discount authority and discount category: the system has none of these concepts.
- A separate visit table, a visit fee rule engine or doctor-wise fee schedules (the rate is the procedure's, editable inside its limits).
- Editing a saved visit (a correction is cancel and enter again, as for services).
- Changing the part bill, the IP bill or the slip: they read the service lines as before.
- Doctor change and the clinical doctor rounds (progress notes) stay separate; a round carries no charge.

## Amendment: direct consultation fee

The desk can enter a consultation fee **without a visit-type procedure**: the visit type list always offers **Consultation fee (new)** and **Consultation fee (revisit)**, even when no visit category is set.

- The amount is pre-filled from the **Consultation fee master** (doctor, patient category, today) and may be changed or typed when none is set. It must be above 0; the procedure rate limits do not apply. The audit keeps the master amount beside the amount charged.
- It is saved as a service line with **no procedure**: code `CONS`, name as chosen above, group and category **Consulting fees**, quantity 1. Migration 0136 therefore also makes `ip_service_entries.procedure_id` nullable (this replaces "No change to `ip_service_entries`"). The part bill, IP bill, discharge summary, reports and slips read the stored names, so they need no change.
- Same-day rule: one live direct consultation fee per doctor per clinic day (new and revisit count as the same).
- A doctor is required (as for every visit). Discount, Service #, cancel, previous visits and summary work as for other visits.

## Approaches considered

- **A (chosen): visit as a service line.** One new small setting table; everything else reuses the service engine.
- B: separate visit tables with their own charge. Rejected: the part bill and the IP bill would each need a new charge source, with no benefit for a fee that is a rate for a visit.

## Design

### Data (migration 0136, to be approved with the plan)

- `ip_visit_categories(id, campus_id, procedure_category_id, is_active, created_at, created_by, updated_at, updated_by)`; unique `(campus_id, procedure_category_id)`. A category is marked or unmarked by switching `is_active`; rows are never deleted.
- No change to `ip_service_entries`: a visit is recognised by its procedure's category being a visit category (not by a flag on the line), so a visit entered as an ordinary service in a visit category is also counted by the same-day rule. A line's category is the one stored at entry (`category_name`/procedure category), so a later change of the setting never rewrites old lines.
- Rights (granted to Super admin and Admin): `IP.VISIT.ACCESS` (open the page), `IP.VISIT.VIEW` (see the visits of an admitted patient; audited), `IP.VISIT.ADD` (enter a visit), `IP.VISIT.CANCEL.ADD` (cancel one), and `IP.VISITCAT.MANAGE` (the setting).
  A discount on a visit needs `IP.SERVICE.EDIT` as for services.

### Ownership (rule 2)

`ipServiceService` stays the only writer of `ip_service_entries`. It gains an internal method `enterVisit(actor, admissionId, input)` that checks `IP.VISIT.ADD` (not `IP.SERVICE.ADD`) and then calls the shared `performIn` routine inside its own transaction, with the same numbered header as `enterBatch` (one line). The new feature `src/features/ip-visit/` owns the visit-category setting, the screen, the previous-visits and summary reads, and calls `ipServiceService`; it never writes the service tables. Cancelling a visit calls the existing service cancel path with the `IP.VISIT.CANCEL.ADD` right.

### Rules

- `input = { requestId, procedureId, doctorId?, performedDate?, performedTime?, rate?, discountPercent?, discountReason? }`.
- The admission must be ADMITTED; the date is not in the future and not before the admission (clinic clock).
- The procedure must be active and belong to an **active visit category** of the campus; otherwise refused ("This is not a visit type").
- **Same-day rule:** within one admission, one doctor may have only one live (not cancelled) visit of the same visit type (procedure) on a clinic day; a second is refused with 409 and the message names the doctor and the type. A different visit type, or the same type for another doctor, is allowed. The check runs inside the transaction under the admission lock so two desks cannot both pass it.
- Rate within the procedure's lowest–highest; the discount is worked out on the server in paise from the percent; a discount needs `IP.SERVICE.EDIT` and a reason. The campus rule on entering a service without an order does **not** apply to a visit (a visit is not ordered).
- Saved under a `Service #` (series `IP_SERVICE`), audited `IP_VISIT_ENTERED` plus the line's existing audit event. A second save with the same `requestId` is refused (409 "already saved").
- Reads (previous visits, summary) are audited as other IP reads (`IP_VISITS_VIEWED`: admission, counts; no clinical detail).

### Screen (`/ip/visits?patient=<number>`)

- Header strip as Service entry: patient, IP no., room type / room / bed, consultant, nursing station, admitted on.
- Form: Visit type (searchable select of visit-category procedures, showing its standard rate), Doctor, Date, Time, Rate, Disc % (with the right, reason appears when above 0), Save.
- Below: **Previous visits** (by day: doctor, type, amount, entered by, Service #, cancel) and **Summary** (per doctor and type: count, total).
- Settings → IP → **Visit categories**: list of procedure categories with a switch.
- Mobile: stacked form; shadcn components; light and dark.

### Code touched

New `src/features/ip-visit/` (constants, validation, repository for the setting and the previous-visit reads, service, actions, components, pages, tests); `ip-service` service (`enterVisit`, a read-only same-day check query in its repository); `permission-catalogue.js`; `nav.js` (Daily Service Entry → Visit entry; Settings → IP → Visit categories); routes `(portal)/(ip)/ip/visits/` and the settings route; migration 0136; `Version.MD`.

## Risks

- The same-day rule reads the category at check time: if a category is later unmarked, old visits stay on the bill but no longer count toward the rule. Documented; acceptable.
- Visits entered through the ordinary service grid in a visit category are subject to no same-day rule (the rule is checked only on Visit entry): the grid is a general tool.

## Left to the builder

Column layout, wording, the empty states, and whether the summary is a table or cards.

## Open points for the user

None: the setting and the same-day rule are as you approved; a visit follows no order policy; the discount follows `IP.SERVICE.EDIT`.
