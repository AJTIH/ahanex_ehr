# Design: IP discharge billing

Status: **draft for approval** — 2026-12-08. Source: `design_templates/IP_Billing/Final_Discharge_Billing.png`. Follows the five IP billing steps.
Nothing here is built until this document is approved and a plan is written from it.

## Why

Once a patient's discharge entry is made, the cashier has to settle the stay. Today that is spread over three screens (final bill on Discharge entry, payment and
discount on IP billing, categories on the part bill, which stops at that point), and the saved final bill groups by service group with a net amount only. The clinic's
discharge bill shows the whole stay by procedure category and settles it in one place.

## Decisions already made (by the user)

- **One discharge billing screen on the existing account engine** (approach A): one Save records the discount and the money and makes the numbered final bill.
- The screen opens **after the discharge entry is made** (the doctor's approval is not needed to open it).

## Goals

1. Screen **Discharge billing** (Billing → Discharge billing, `/ip/discharge-billing`): open a patient by IP no or UHID.
2. The stay by **procedure category**: gross, discount, net, each opening to its lines, with a total row (the same grouping as the part bill).
3. The money block: net charges, account discount, advances and payments received, deposit held, and **Patient payable** (or **Credit**).
4. **Save final bill:** optionally a discount (amount and reason), the held deposit used against the bill, and a payment (amount, mode, reference), then the numbered final bill, all in one transaction.
5. **Print** the final bill (procedure categories with gross, discount, net, and the money) and the payment receipt.
6. The saved final bills of the admission are listed; after the patient has left, the screen is read-only and reprints them.

## Non-goals

- Insurance / corporate split, co-pay, tax, package billing, claim numbers, discount authority, "keep as advance", the F-key panels (their screens exist already).
- Refunds: a credit is shown and refunded with the existing refund action on IP billing; the refund requisition is a later step.
- Discharge billing does not give the billing clearance or discharge the patient: those stay on Discharge entry, with today's rules (nothing owed, no credit, no deposit held).
- No change to the part bill or to interim bills.

## Approaches considered

- **A (chosen):** one screen over the existing ledger and final bill; the bill lines gain gross and discount.
- B: the same screen, view only. Rejected: the cashier still moves between three places.
- C: a separate final bill record. Rejected: duplicates the bill and the account.

## Design

### When it opens

| State of the admission | Screen |
| --- | --- |
| Admitted, no discharge entry (or only a cancelled one) | "Make the discharge entry first." (the part bill is the tool until then) |
| Admitted, discharge entry under way | Figures and Save |
| Discharged | Read-only: the saved final bills, print |

### Data (migration 0137, to be approved with the plan)

- `ip_interim_bill_lines`: add `gross_amount` and `discount_amount` (nullable; older bills and interim bills keep NULL); widen `category` to 150 characters (a procedure category name can be that long).
- `ip_interim_bills`: add `request_id CHAR(36)` with a unique key per campus (double-submit guard).
- Rights `IP.DISCHARGEBILL.ACCESS` and `IP.DISCHARGEBILL.VIEW` (Super admin and Admin). Saving needs the existing `IP.DISCHARGE.BILLING.ADD`; a payment or the deposit also needs `IP.BILL.ADD`; a discount `IP.BILL.DISCOUNT.ADD`; printing `IP.BILL.PRINT`.

### Ownership (rule 2)

`ipBillService` stays the only writer of the ledger and the bills. The new feature `src/features/ip-discharge-bill/` owns the screen and a service that checks the rights and the discharge entry, then calls `ipBillService` and `roomRentService` inside one transaction. The category grouping is read with the part bill's queries and rule (`listSources`, `buildPartBill`), not copied.

**Every final bill** is saved with procedure-category lines, also the ones made from Discharge entry (its "Make the final bill" button and the automatic remake on completing), so one stay never has two kinds of final bill.

### Save

Input: `{ requestId, expectedNet, discount?: { amount, reason }, useDeposit?: amount, payment?: { amount, mode, reference } }`.

1. Lock the admission; it must be ADMITTED with a discharge entry that is not completed or cancelled.
2. Finish the room rent (as making the final bill does today).
3. If the charges' net now differs from `expectedNet` (the figure on the cashier's screen), refuse: "The charges changed. Check the figures and save again." Nothing is written.
4. Discount (not more than what is owed), then deposit used (not more than held or owed), then payment (not more than what is still owed), each with its existing ledger rule, number and audit.
5. Save the numbered final bill of the account as it then stands, and audit it.

- A part payment is allowed: the bill shows the balance, and the billing clearance is still refused until nothing is owed.
- Saving with nothing entered just makes the bill. If charges change afterwards, saving again makes a new final bill; the earlier one stays on the record and the newest one counts.
- Any failure rolls back all of it, including the room rent finished in step 2. One exception, found while building (2026-12-08): after a refusal in step 3 the room rent that is due is recorded in its own transaction, otherwise a new rent day would never reach the screen and every save would be refused.

### Screen (`/ip/discharge-billing?patient=<number>`)

- Header: patient, age / gender, UHID, IP no., bed, consultant, admitted on, discharge type and the date of the discharge entry.
- Category table, money block, then the settle form (discount, deposit when one is held, payment) with the figure that will remain, and **Save final bill**.
- After saving: the bill number with **Print bill** and **Print receipt**. When a credit remains, a link to IP billing to refund it.
- Mobile: stacked; shadcn; light and dark.

### Code touched

New `src/features/ip-discharge-bill/`; `ip-bill` (final bill lines by procedure category, `request_id`, in-transaction methods for discount, deposit and payment shared with today's actions, the statement page shows gross and discount when stored); `ip-discharge` (no behaviour change beyond the bill lines); `nav.js` (Billing → Discharge billing; it leaves the "soon" list); `permission-catalogue.js`; migration 0137; `Version.MD`.

## Risks

- Sharing the discount, deposit and payment rules between the old actions and Save changes working code: the existing tests are kept and extended.
- The category figures and the account come from different queries: Save refuses if their totals differ, and an integration test holds them equal.

## Left to the builder

Layout widths, wording and the print design.

## Open point for you

The **IP billing** page stays available during the whole stay, as today (it is where refunds, deposits, interim bills and insurance approvals are recorded). You earlier mentioned IP billing only after the discharge entry: this design applies that rule to the **new Discharge billing screen only**. Say so if you also want the old IP billing page locked until the discharge entry.
