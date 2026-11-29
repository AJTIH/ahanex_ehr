# Design — Consultation booking at registration (doctor, session, token / slot, fees)

Status: **approved 2026-11-29 (owner answered the five decisions below); building step by step** · drafted 2026-11-28.
Request (owner, 2026-11-28): the registration form must also take the **doctor**, the **consultation session** (morning / evening), a **token number or a time slot**, the **consultation fee** and the **registration fee**, with the **doctor's information in a card on the right side**. For this, a **Doctor master**, a **Consultation fee master** and a **Consultation settings** screen are needed.
Related: [`plan-patient-registration.md`](./plan-patient-registration.md) (built), requirements §3.2 and §8.4 (appointment / token / consultation workflow).

## Intent and why

At the front desk one form should register a patient and book the consultation, so the patient leaves with a UHID, a doctor, a session and a token (or time) and knows what to pay. The same booking must also work for a returning patient (a revisit creates a visit, never a new patient).

## Goals / non-goals

**Goals:** doctor master; fee master; consultation settings (sessions, each doctor's weekly schedule, token or slot); a *Consultation* part on the register form with a doctor card; the same part on a "New visit" screen for an existing patient; fees stored on the visit as the amounts charged that day.
**Non-goals (later plans):** refunds, cancellations, discounts and GST, the day-end cash report (billing plan); (payment *collection* at registration is now in scope, see Decisions); the doctor's consultation screen (diagnosis, prescription); online booking by patients; SMS reminders; doctor leave / holiday calendar (start with "not working today" by turning the day off).

## Recommended design (my calls, for you to correct)

### Data (new migration after `0088`; needs your approval before it is applied)

| Table | What it holds |
| --- | --- |
| `doctors` | Name, department (existing departments master), qualification, speciality, medical council registration no., photo (plain upload, same as patient photo), optional link to a login user, active flag. A doctor is **not** an employee record and not a user by default. |
| `consultation_sessions` | The sessions of the day: **Morning** and **Evening** by default, each with a start and end time. Editable names and times; a session can be switched off. |
| `doctor_schedules` | One row per doctor + weekday + session: booking mode **TOKEN** or **SLOT**, and either *maximum tokens* or *slot length in minutes*. No row = the doctor does not sit in that session that day. |
| `consultation_fees` | Fee master: per doctor, per visit type **NEW** and **REVISIT**, an amount (`DECIMAL`) with an effective-from date (history is kept; the newest row not after the visit date is used). A doctor without a row uses the clinic default fee (a row with no doctor). |
| `consultation_settings` | One row per campus: **registration fee** (charged once, when a new patient is registered), **free revisit window in days** (0 = no free revisit; a revisit inside the window is charged the fee below, default 0), **how many days ahead** a visit can be booked (default 0 = today only), **token / slot rules** such as allowing walk-in beyond the last token. |
| `op_visits` | The booking: visit number (new numbering series `OP_VISIT`, already reserved), patient, doctor, visit date, session, **token number** or **slot start/end**, visit type NEW / REVISIT, **consultation fee, registration fee and total as charged** (snapshots, `DECIMAL`), payment status **PENDING** until the billing module collects it, status, who and when. A unique key stops two patients taking the same token or slot. |
| `op_token_counters` | The last token issued per doctor + date + session, bumped in the booking transaction like `document_sequences` (no `MAX()+1`). |

### Screens

1. **Clinic → Masters → Doctors** (list, add, edit, deactivate; photo). Master pattern.
2. **Clinic → Masters → Consultation fees**: default fee, per-doctor fees (NEW / REVISIT), history of changes. Master pattern.
3. **Clinic → Settings → Consultation settings**: the sessions (name, start, end, on/off); the weekly schedule per doctor (grid: weekday × session → TOKEN with max tokens, or SLOT with minutes, or off); the registration fee; the revisit rules; days ahead.
4. **Register patient** gets a *Consultation* card (after the contact / address cards) and the **doctor info card on the right** (large screens; below the form on mobile):

```
 Personal details ...                       ┌ Dr. A. Kumar ───────────┐
 Contact ...                                │ [photo]  MBBS, MD       │
 Consultation                               │ General Medicine        │
   Doctor      [ Dr. A. Kumar        v ]    │ Reg. no. 12345          │
   Date        [ today               v ]    │ Today: Morning 09–13    │
   Session     ( ) Morning  ( ) Evening     │        Evening 17–20    │
   Token       Next token: 14  (of 40)      │ Tokens left (Morning):26│
   -- or --                                 │ Consultation fee  ₹300  │
   Time slot   [ 10:20 10:30 10:40 ... ]    │ Registration fee  ₹100  │
   Consultation fee   ₹300                  │ Total             ₹400  │
   Registration fee   ₹100  (new patient)   └─────────────────────────┘
   Total              ₹400
```

   The doctor chooses which sessions and modes are offered (from the schedule); a TOKEN session shows the *next token*, a SLOT session shows the free slots. Fees are shown, not typed (an authorized override can come with billing).
5. **New visit** for an existing patient (button on the patient record and in the search list): the same Consultation card without the registration fee (revisit rules apply).

### Rules

- Saving the register form is **one transaction**: patient (UHID) + visit (visit number, token / slot) + fee snapshot + audit. If the token or slot was just taken, the user is told and offered the next one; nothing is half-saved.
- The registration fee is charged only when a **new** patient is registered. A revisit is charged the REVISIT fee, or nothing inside the free-revisit window (if switched on).
- Token and slot are bounded: a session cannot take more than its maximum tokens (walk-in override only if the setting allows it, with its own permission).
- Fee, doctor, session and schedule changes never rewrite old visits (amounts are stored on the visit).
- Permissions (all configurable): `CLINIC.DOCTOR.*`, `CLINIC.FEE.*`, `CLINIC.CONSULT_SETTING.*` (Access / View / Add / Edit as fits), `VISIT.ACCESS / VIEW / ADD`; reception gets `VISIT.ADD` and view of doctors and fees, administrators get everything. Audit rows list field names and ids, never names or amounts of other people.

## Approaches considered

- **A (recommended): booking is part of registration and of a separate "New visit", sharing one Consultation component and one `visitService.book()`.** One place for token / slot / fee rules; registration just calls it after creating the patient.
- B: put booking only on the register form and add revisits later. Faster to build, but revisit would need a second copy of the same rules.
- C: a full appointment system (advance booking, calendars, cancellations). Right for a bigger clinic, too much for "register and take a token"; the *days ahead* setting leaves the door open.

## Decisions (owner, 2026-11-29) — these change the design above

1. **Payment is collected at registration now: cash, UPI or card.** The Non-goal "collecting payment" is dropped for the registration desk. New table `visit_payments` (append-only: receipt number from the `PAYMENT` series, amount, mode CASH / UPI / CARD, a reference such as the UPI transaction id or card approval code, who and when). More than one payment per visit is allowed (split or part payment); the visit shows **Paid / Part paid / Unpaid** computed from its payments, never typed. Refunds, cancellations, discounts, GST and the day-end cash report stay for the billing plan; until then nothing here is edited or deleted.
2. **Token or slot is chosen per doctor and session** (the schedule row decides), as designed.
3. **Registration fee: a new patient only**, once. It is a fee-master row of type REGISTRATION, so it can also differ by category.
4. **Doctors link to a login: yes, optional.** One login can belong to at most one doctor.
5. **Fees differ by patient category: yes.** The fee master is keyed by fee type (REGISTRATION / CONSULTATION_NEW / CONSULTATION_REVISIT) + doctor (or all doctors) + category (or all categories) + effective-from date; a Staff or Senior citizen discount is just a row with a smaller amount (or 0). The amount used is the most specific row in force on the visit date: doctor + category, then doctor, then category, then the clinic default. The registration fee ignores the doctor. If no row applies, booking is refused with "No fee set" rather than charging 0 by accident. Fee rows are never edited: a change is a new row with a later effective date.

6. **Cancelling a visit refunds the consultation receipt only (owner, 2026-11-29).** The patient stays registered and keeps the patient number (UHID); the registration fee is not refunded. The money received counts as paying the registration fee first, and only what was paid beyond it goes back (a revisit has no registration fee, so everything goes back). After a cancellation the patient can book again: the next booking is a first-visit consultation without a second registration fee.

7. **Every page has its own right (owner, 2026-11-29; migration `0091`).** Patients list `PATIENT.ACCESS`, Register patient `PATIENT.REGISTER.ACCESS`, Patient record `PATIENT.RECORD.ACCESS`, Edit patient `PATIENT.UPDATE.ACCESS`, New visit `VISIT.NEW.ACCESS`, the Visits tab `VISIT.ACCESS`; the Doctors, Fees, Consultation settings, Numbering, Patient categories and Relationships pages already had theirs. A page right only opens the page: the action rights (add, view, edit, cancel, refund ...) are still checked by the services on the server. A button or link to another page shows only to a user who holds that page's right, and saving returns to the list when the user may not open the record. Roles that held an action right were given the page right that goes with it, so nobody lost access.

My calls while building: the Doctors master keeps a free-text **speciality** (no link to the hospital departments master), because the clinic's doctors are not the hospital's departments; the registration fee and the revisit rules live in the fee master and `consultation_settings` (free-revisit days, days ahead, allow walk-in over the token limit), not as separate screens.

## Decisions that were asked (answered above)

1. **Payment.** (a) *Record the fees only; collect the money later in the billing module* (recommended: the billing / receipt / refund rules are a separate, larger design), or (b) *collect cash / UPI / card at registration now* (needs payment, receipt and cash-collection tables and a till report).
2. **Token or slot** per doctor and session (recommended, as above), or the whole clinic uses one of them?
3. **Registration fee**: charged once for a new patient, never again (recommended) — or also again after a lapse (for example every year)?
4. **Doctors and logins**: a doctor is a master record only for now, with an optional link to a login user so the doctor can later see their own queue (recommended)?
5. **Fees**: do you need different fees by patient category (for example Staff free, Senior citizen half)? Not in this design; it would be a column on the fee master.

## Build order (each step ends lint + build; tests written, not run)

Progress: **steps 1 to 7 built 2026-11-29** (steps 6 and 7: the register form books the first consultation with a Consultation card, a payment section and the doctor info card on the right; the New visit screen `/clinic/patients/[id]/visits/new`; the patient record's Visits tab with Cancel; **cancelling a visit frees its token or slot (migration `0090`) and gives money back with a recorded refund**; registration now always includes the consultation, owner decision 2026-11-29). Earlier: **steps 1 to 5 built 2026-11-29** (step 5: the booking service, `src/features/visit`: `availability`, `quote`, `book`, `createVisit` (called by `patientService.register` in the same transaction when a `consultation` is given), `addPayment`, `get`, `listForPatient`; thin Server Actions in `visit-actions.js`; no screens yet) (step 4: Consultation settings, `/clinic/masters/consultation`: sessions, each doctor's weekly schedule, booking rules; `schedule-rules.js` already has `weekdayOf` and `slotsFor` for the booking service) (step 3: the Consultation fees master, `/clinic/masters/fees`, with `feeService.quote()` ready for the booking service) (migration `0089` with every table of this design, permissions, seed of the two sessions and the settings row; the Doctors master with photo and optional login link). Run `npm run db:migrate` then `npm run db:seed`.

1. Migration + permissions + seed (sessions Morning 09:00–13:00 and Evening 17:00–20:00 as proposals).
2. Doctors master (with photo).
3. Consultation fees master.
4. Consultation settings screen (sessions, schedules, registration fee, revisit rules).
5. `visitService.book()` (token / slot, fee snapshot, audit) + availability read for the form.
6. Consultation card + doctor info card on the register form; "New visit" screen.
7. Tests, docs, `Version.MD`.

## Left to the builder

Exact column types and indexes, validation messages, the order of weekdays, and the slot generation rule (slots from the session start in steps of the slot length, none past the session end).
