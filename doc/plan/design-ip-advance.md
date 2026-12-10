# Design: IP advance (IP billing, step 2 of 5)

Status: **approved** — 2026-12-06 (the user answered the two open points: the series needs a prefix, `AD` by default and changeable under Clinic → Masters → Numbering; an advance is blocked as soon as a discharge entry exists). Source: `design_templates/IP_Billing/ip_advance.png`. Follows step 1 (`design-ip-room-types-and-rent-by-head.md`).
Nothing here is built until this document is approved and a plan is written from it.

## Why

The IP billing page can already take an advance, but only as one option of a "Receive money" dialog: one payment mode, the shared receipt series, no
patient panel. The clinic's advance desk works from a dedicated screen: find the patient by number, see who they are, take one advance that may be split
across cash, cheque / DD / bank transfer and card, give it an advance number and a description, and print it. The part bill (step 3) also needs a clean list
of the advances an admission has paid.

## Decisions already made (by the user)

- Approach A: **one advance header + one ledger entry per payment mode** (below).
- Cheque, DD and Bank transfer stay as separate payment types on the screen.
- The calls in the approach message (card data, rights, keep the old option, numbering, left-out items) are taken as agreed.

## Goals

1. A screen **IP advance** (Billing → IP advance, `/ip/advances`): open a patient by IP no or UHID, take an advance, print it, cancel it.
2. One advance can be split across **cash**, **cheque / DD / bank transfer** and **card**; the total is the sum.
3. Each advance has its own number (series `IP_ADVANCE`), a date, a description (default "Amount received towards advance") and who took it.
4. The advance shows in the IP account exactly like today's advances: the outstanding, refunds, the final bill and the reports change nothing.
5. Earlier advances of the admission are listed on the screen with Print and Cancel.

## Non-goals

- The OP / Billing / Pharmacy / IP checkboxes (an advance here is IP only) and "Collect payment from POS".
- Storing the card number, its expiry date or the name on card (see Card data).
- Deposits and payments against the outstanding: they stay on the IP billing page. The old "Advance" choice in that dialog is **kept** (nothing removed).
- Refunding an advance: unchanged, on the IP billing page.

## Approaches considered

- **A (chosen):** `ip_advances` header; each paying mode becomes one `ADVANCE` entry of the existing ledger, linked to the header. The account maths,
  refund limits, final bill and reports keep reading one ledger.
- B: a separate advance ledger. Rejected: two ledgers to merge, and room for the totals to disagree.

## Design

### Data (migration 0133, to be approved with the plan)

- `ip_advances(id, campus_id, admission_id, advance_no, advance_date DATE, description VARCHAR(150), total DECIMAL(12,2), status ACTIVE|CANCELLED,
  cancelled_at/by, cancel_reason, created_at, created_by)`; unique `(campus_id, advance_no)`; index `(admission_id, created_at)`.
- `ip_account_entries` gains nullable `advance_id` (FK) and the instrument details: `instrument_type` (CHEQUE, DD, TRANSFER), `bank` VARCHAR(80),
  `instrument_date` DATE, `card_last4` CHAR(4), `machine` VARCHAR(40). The existing `mode` (VARCHAR(4)) takes `CHQ`, `DD`, `TRF` besides `CASH`, `UPI`, `CARD`.
  Existing rows are untouched (the new columns are NULL).
- Numbering: a new series `IP_ADVANCE` (prefix `AD`, width 6) in `numbering-series.js` and the default prefixes seed.
- Rights (module IP): `IP.ADVANCE.ACCESS / VIEW / ADD / PRINT / CANCEL.ADD`. Super admin and Admin get all; they are added to the catalogue.

### Ownership (rule 2)

The ledger belongs to `ipBillService`. The new feature `ip-advance` owns `ip_advances` and the screen and calls two new methods of `ipBillService`, both
inside the advance's own transaction and with the admission locked as today:
`addAdvanceEntries(actor, conn, admission, advanceId, lines)` and `cancelAdvanceEntries(actor, conn, admission, advanceId, reason)` (the latter uses the same
"money already given back or adjusted" check as cancelling any entry). No other module writes the ledger.

### Rules

- Only an admission that is ADMITTED **and has no discharge entry** (an INITIATED, APPROVED or COMPLETED row of `ip_discharges`) can take an advance. A cancelled discharge entry opens it again. An advance already taken can still be cancelled while the admission stands (the ledger rule decides).
- At least one mode has an amount above 0; each amount is money text (2 decimals); the total is worked out on the server, never trusted from the form.
- **Cash:** amount only. **Cheque / DD / Bank transfer:** type, reference number (cheque or DD number or transfer id) and bank are required; instrument date
  optional. **Card:** approval / receipt number required; last 4 digits and swiping machine optional.
- **Card data:** only the last 4 digits, the approval number and the machine are kept. The full card number, expiry and name on card are never stored
  or sent to the server.
- A save writes the header, its entries, the audit rows (`IP_ADVANCE_TAKEN`) and takes the number, all in one transaction. Saving twice by a double click
  cannot take two advances (the form disables itself and the number is taken inside the transaction).
- **Cancel** needs a reason and only works while none of its money was refunded or adjusted. It cancels the header and every entry together
  (`IP_ADVANCE_CANCELLED`); the advance stays on record as cancelled.
- An advance cannot be edited: a correction is cancel and take again.

### Screen

Billing → **IP advance** (`/ip/advances`; `?patient=<IP no or UHID>` after a search), built like the Service entry screen:

- Search box "Patient number (IP no or UHID)"; not found shows a clear message (not admitted, or discharged).
- Patient panel: name, gender, age, address, mobile, UHID, IP no, bed, consultant, advances taken so far and the current outstanding / credit.
- Form: Advance number (shown after saving), date, Total, Cash, Cheque/DD/Transfer block, Card block, Description; Save and Clear.
- After saving: a receipt print page (`PrintSheet`, like the existing receipt) and the list of the admission's advances below the form with Print and Cancel.
- Works at mobile width; entry fields use shadcn Field / Input / Select; no card numbers anywhere.

### Code touched

New `src/features/ip-advance/` (validation, repository, service, actions, components, pages, tests); `ip-bill` (two service methods and repository
helpers, constants for the new modes), `numbering-series` constants and seed, `permission-catalogue`, `nav.js` (Billing group), route files under
`(portal)/(ip)/ip/advances/`, print route. The IP billing receipt page also prints the new instrument details when an entry has them.

## Risks

- A new mode set (`CHQ`, `DD`, `TRF`) reaches code that lists modes: the ledger display and the receipt must show them; covered in the plan.
- The cancel rule must not let an advance be cancelled after the money was refunded: it reuses the existing ledger check, tested.

## Left to the builder

Layout widths, wording, the print layout, and the exact list of swiping machine names (free text in step 2; a master later if wanted).

## Open points for the user

None left: the prefix is `AD` (changeable in the Numbering master) and the discharge-entry block is decided above.
