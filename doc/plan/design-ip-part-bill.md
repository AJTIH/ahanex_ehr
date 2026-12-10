# Design: IP part bill (IP billing, step 3 of 5)

Status: **approved** — 2026-12-06 (the user answered: the advance desk always opens empty, no pre-filled amount; a past "up to" date is allowed). Source: `design_templates/IP_Billing/IP_Partbill Screen.png`. Follows step 1 (room types) and step 2 (IP advance).
Nothing here is built until this document is approved and a plan is written from it.

## Why

While a patient is admitted, the desk needs to know what the stay has cost so far, up to a date, so it can ask the family for the next advance. The IP billing
page shows only the account as it stands now, and its categories are the service groups, with room rent as one lump. The clinic's part bill shows the charges
by procedure category (ICU bed charge, nursing service, surgeon fee, consulting fees ...), up to a chosen date, with the advance paid and what is still payable.

## Decisions already made (by the user)

- The part bill exists **only to work out and ask for the advance**. It has **no number of its own**: no new numbering series and no saved bill record.
- **No payment on the part bill.** Money is taken only through the IP advance desk (step 2).
- It is for a patient who is still admitted and **only until the discharge entry is made**. After that the discharge billing step takes over.
- The IP billing page and its interim bill stay as they are in this step.

## Goals

1. A screen **Part bill** (Billing → Part bill, `/ip/part-bill`): open a patient by IP no or UHID, pick the "up to" date, see the charges from admission through that day.
2. Charges grouped by **procedure category**: room rent by charge head (step 1), services and investigations by their procedure category, medicines as "Pharmacy".
   Each row: gross, discount, net; a total row.
3. The money block: net charges, account discount, **advances and other money received up to that date**, and **Patient payable** (or **Credit** when the patient has paid more).
4. Each category expands to the lines behind it (date, description, amount) so the desk can check them.
5. A printable page of the same figures, headed "Part bill — not a numbered bill", with the up-to date and the time it was printed.
6. A **Take advance** link to the IP advance desk with the patient opened. The advance desk always opens empty: nothing is pre-filled.

## Non-goals

- A bill number, a saved part bill or its history; payment on this screen; package mapping and billing; change insurance / scheme / room category; tax columns;
  the F-key buttons. Visits are built in step 5 and join the part bill then (the calculation is written as a list of charge sources so adding one is one entry).
- Making the IP billing page available only after the discharge entry (discharge billing step).

## Approaches considered

- **A (chosen): calculate on demand, no table.** The service reads the charges of each source up to the date and returns the figures; nothing is stored except
  the audit rows. No schema change.
- B: a saved, numbered part bill. Rejected by the user: the part bill is only a tool for asking for the advance.

## Design

### What "up to a date" means

The up-to date is a clinic date (Asia/Kolkata). It defaults to today, cannot be before the admission day or in the future, and counts everything dated **through the
end of that day**. Only lines that stand now are counted (a line cancelled later is not counted even for a past date), which keeps a past-date figure consistent with
the current record.

| Source | Counted when |
| --- | --- |
| Room rent (`ip_room_charges`, ACTIVE) | `charge_date <= upTo`; category = the charge head name (`procedure_category_id`), "Room rent" for an old line without one |
| Services (`ip_service_entries`, ACTIVE) | `performed_at` on or before the end of the up-to day; category = `category_name` |
| Investigations (`ip_investigation_orders`, COLLECTED / RESULTED / APPROVED) | `collected_at` on or before the end of the day; category = the procedure category of the test; charged at `rate` |
| Medicines (`ip_medicine_issues`) | `issued_at` on or before the end of the day, at `rate`, less the quantity returned (`ip_medicine_returns`) up to then; category "Pharmacy" |
| Money received (`ip_account_entries`, ACTIVE) | `created_at` on or before the end of the day: advances, payments and deposits adjusted, less advances refunded; discounts of the account the same way |

Money is summed in paise. **Patient payable** = net charges − account discount − money received (a negative result is shown as **Credit**). The same formula the IP account
uses, applied to the lines up to the date, so with the date set to today the figures match the IP billing page.

### Data and rights

- **No new tables or columns.** One small migration (**0134**) inserts the rights only: `IP.PARTBILL.ACCESS / VIEW / PRINT` (Super admin and Admin), and they are added to the catalogue.
- Reading the screen is audited (`IP_PART_BILL_VIEWED`: admission, up-to date, net and payable; no line detail). Opening the print page is audited too (`IP_PART_BILL_PRINTED`).

### Ownership (rule 2)

New feature `src/features/ip-part-bill/` with a service that only **reads** the other parts' tables through repository queries of its own (the same way the IP billing
service reads the charges); it writes nothing. It reuses `ipBillService.accountSummary`-style money rules (`computeAccount`) for the totals.

### Rules

- Needs the patient to be ADMITTED; refused with "A discharge entry exists, so a part bill cannot be made. Use discharge billing." once a discharge entry
  (anything but a cancelled one) exists.
- The date is validated on the server (clinic date, within the stay). A bad date falls back to today.
- Lists are bounded: at most 1000 lines per source in the expanded details; the totals are computed in SQL over all lines.

### Screen

- Search box (reused from Service entry), then the patient strip (name, age / gender, UHID, IP no., bed, consultant, admitted on) and an **Up to** date field (default today, max today).
- The category table (Category, Gross, Discount, Net) with a total row; a row opens to its lines. Below it the money block and **Patient payable / Credit**.
- Buttons: **Print part bill**, **Take advance** (shown with the IP advance right, links to `/ip/advances?patient=<IP no>`).
- Works at mobile width; uses shadcn components; a discharge-entry patient sees the refusal message instead of the figures.

### Code touched

New `src/features/ip-part-bill/` (repository, service, validation of the date, components, pages, tests); `nav.js` (Billing group: Part bill, and the "Part billing" entry leaves the "soon" list); `permission-catalogue.js`; routes under `(portal)/(ip)/ip/part-bill/`.

## Risks

- Several sources use different date columns and time zones: the clinic day boundary is converted once, in one helper, and tested at the midnight edges.
- A past-date figure can differ from what the screen would have shown on that day if a line was cancelled later (documented; the screen says "lines that stand now").

## Left to the builder

Column widths, the layout of the print page, wording, and the expandable row design.

## Open points for the user

None left: the advance desk opens empty, and a past up-to date is allowed (within the stay, not before the admission day).
