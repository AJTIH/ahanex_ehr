# Design: IP room shift

Status: **draft for approval** — 2026-12-10. There is no screen template for this; it is proposed from the code as it stands (you asked me to propose). Follows the
IP billing steps and discharge billing. Nothing here is built until this document is approved and a plan is written from it.

## Why

Moving a patient to another room changes what the stay costs, and today that is not handled well:

- The bed transfer (Bed board → Transfer, and the Bed card on the admission) always stamps **"now"**: a move made at the ward at 14:00 but entered at 17:00, or
  the next morning, is recorded and billed from the wrong time.
- The person moving the patient **cannot see the money**: the rate of the old and the new room, and what the shift will do to the rent.
- **A rent day already charged is never repriced.** Room rent lines are never edited, and even a cancelled line keeps its period key, so a day charged in the old room
  (rent is worked out on demand, so the line for today can exist before the shift) stays at the old room's price after the shift. The rent rule says a day goes to
  the room the patient is in at the end of the day; the data does not follow it.
- There is no list of the shifts of an admission in the billing area.

## Goals

1. Screen **Room shift** (IP → Billing → Room shift, `/ip/room-shift`): open a patient by IP no or UHID, see the current room and the shifts so far.
2. Shift the patient to an **available bed**, with the **date and time** the patient actually moved (default now) and a **reason**.
3. Before saving, show the **rent effect**: the day rate of the room now and of the new room (room rent head, for this patient's payer), and the rent lines that
   will be replaced.
4. On save, in **one transaction**: end the stay, start the new one at the chosen time, put the old bed to cleaning, and **reprice the rent** from the shift date so
   the stay is charged as the rent policy says for the rooms the patient really lay in.
5. Rent lines replaced by a shift are **cancelled with the reason "Room shift"**, never edited; the new lines are new rows. Discounts given on a replaced line are
   listed on the screen so the cashier can give them again.
6. Same-room-type shifts (bed to bed in the same ward) are allowed and cost nothing extra; they still change the bed on the record.

## Non-goals

- Shift requests / approvals between ward and billing (the shift is entered by the person who holds the right).
- Changing the room rent rates, the policy, add-ons (extra bed, attendant bed) or the discount rules.
- Insurance room-eligibility limits ("room rent cap"), package rooms.
- Transfers to **another hospital** (that is a discharge type).
- Shifts of a patient with no bed (that is Allocate on the bed board).

## Approaches considered

- **A (proposed): a billing-aware Room shift screen over the existing bed transfer.** The screen orchestrates; the bed service stays the only writer of beds and
  stays; the room rent service stays the only writer of rent lines. A shift can be dated, shows its rent effect, and reprices the rent in the same transaction.
- B: only add a date field to the existing transfer dialog. Rejected: the person still cannot see the money, and a charged day is still never repriced.
- C: make rent lines editable. Rejected: breaks "a line is never edited" and the audit trail of the rent.

## Design

### Rights (migration 0138: rights only)

`IP.ROOMSHIFT.ACCESS` (open the page), `IP.ROOMSHIFT.VIEW` (see a patient's rooms and the rent effect; the read is audited), `IP.ROOMSHIFT.ADD` (shift a patient).
A shift **dated before today** also needs `IP.ROOMSHIFT.BACKDATE.ADD`, because it reprices charges already made. Super admin and Admin get all four.

### The screen (`/ip/room-shift?patient=<number>`)

- Header: patient, age / gender, UHID, IP no., consultant, admitted on, payer.
- **Current room** card: building / floor / room / bed, room type, since when, day rate of the room rent head now.
- **New room** form: available bed (searchable, showing room type and day rate), **Shifted on** date and time (default now; not in the future; not before the
  current stay began), reason. A refused field says why.
- **Rent effect** panel (live, read only): "Charged so far: X. From the shift date the rent lines of these days are replaced: [date · old room · old amount →
  new room · new amount]. Change: +/- Y." Discounts on replaced lines are shown.
- **Save shift.** Afterwards: the new room, and a link to the rent page of the admission.
- **Shifts so far** list (from the stays): from, to, old room, new room, reason, who.
- Not available for a discharged patient or one whose discharge entry is made (the patient is leaving; the discharge release ends the stay). Mobile: stacked;
  shadcn; light and dark.

### Save (one transaction)

1. Lock the admission and the target bed. The admission must be ADMITTED with a bed and no discharge entry; the bed must be active and AVAILABLE; the shift time
   must fall inside the current stay and not be in the future.
2. Close the current stay at the shift time (reason TRANSFER, with the reason text), old bed → CLEANING; open the new stay at the shift time, new bed →
   OCCUPIED (the existing transfer rules, with the time given instead of "now").
3. **Reprice the rent:** work out the periods the new stays earn up to now (the existing rent rules). Every active rent line from the shift date whose bed or room
   type no longer matches its period is cancelled with the reason "Room shift"; its replacement is written as a new line under a new period key (the key of the
   period plus a suffix, so the cancelled line's key stays taken). Lines that still match are left alone. If a rate is missing for the new room, the whole save is
   refused naming the day.
4. Audit rows for the stay change and the repricing, in the same transaction; the audit names ids, rooms and amounts, never free-text reasons beyond the shift
   reason.

### Ownership (rule 2)

New feature `src/features/ip-room-shift/` (screen, rights, the preview, the orchestration). `ipBedService` stays the only writer of beds and stays and gains a
shift-time parameter on its transfer rule, callable inside the caller's transaction. `roomRentService` stays the only writer of rent lines and gains the
repricing method. Neither writes the other's tables.

### Data

No new tables. The stay's start and end already carry the times; the transfer reason is the stay's note. Migration 0138 adds only the rights. Rent lines keep their
columns; the replacement key fits the existing `period_key` (40 characters).

## Risks

- Repricing cancels rent lines and writes new ones: the first thing the review and the integration tests must hold equal is "the account before and after a shift
  differs only by the rent of the rooms". Shifting back and forth on the same day must also leave one active line for the day.
- A shift dated into days already on an **interim bill** does not change that bill (bills are never changed); the final bill takes the new rent.
- Day-rate preview and the saved lines must come from the same rules, or the preview misleads.

## Left to the builder

Layout, wording, the exact suffix of a replacement key, the print of the shift list.

## Open points for you

1. **Two doors.** If the Bed board's Transfer and the Bed card's Transfer keep working, a shift can be made there **without** the repricing and the date. My
   proposal: those two buttons open the Room shift screen for that patient instead (the bed board's allocate, status and setup stay). That changes existing
   screens, so it needs your approval. The alternative is to leave both doors and to reprice rent in the old transfer too, which keeps two ways to do one thing.
2. **Back-dating.** I propose any shift dated before today needs the separate `IP.ROOMSHIFT.BACKDATE.ADD` right, since it reprices charges already made. Say if one
   right is enough.
3. **Discounts on replaced lines** are shown but not carried over automatically. Say if they should be copied to the new line as the same percentage.
