# IP discharge entry, discharge summary and the pending steps — design (for approval)

Status: **built (2026-12-12), migration `0141` written, not yet run.** Differences from the proposal: credit payments are ordinary payments in the IP ledger (numbered receipts), so there is **no `ip_credit_collections` table**; pending medicine *return* requests do not exist in the system (a return is immediate), so the modal lists service orders, investigation orders and active medicine orders. A mistaken entry can be reversed while no discharge bill is made; the receipt step is done only when the balance is zero.

## What you asked for
1. **Discharge summary becomes its own menu.** It can be written *before* the patient is discharged; it can be **approved only after** the discharge entry exists.
2. **Discharge entry** (menu "Discharge entry") lists all admitted patients. The last column has a **Discharge** button that opens a modal:
   - left: the **pending requests** of the patient (pharmacy requests, pharmacy return requests, investigation orders still pending, service orders pending ...) each with **Cancel**, plus "Cancel all pending";
   - right: patient details; at the bottom **Discharge reason** (dropdown, the existing 8 types), **Discharge date and time**, **Save**.
3. Saving only **marks the patient discharged**, and **the room is checked out at once** (bed released). What stays pending: **discharge summary** (until approved), **discharge billing**, then **receipt collection**.
4. When the discharge bill is complete the receipt step is pending; when the receipt is made, the process is complete. Summary approved completes the summary step.
5. **Credit patients (insurance / corporate):** when the discharge bill is complete everything is complete, and the unpaid amount moves to a new **Pending credit collection** screen, to be collected later.

## How it works today (what changes)
- One table `ip_discharges` holds type, summary, doctor approval, clearances, completion. Complete = approval + clearances + final bill + nothing open, in one step.
- Discharge billing (`ipDischargeBillService`) works only while the admission is still `ADMITTED` with a live discharge entry.
- Because the patient is discharged first in your flow, billing and receipt must work on a **DISCHARGED** admission, and no new charge may be added after the entry (service, medicine, investigation, visit, surgery, advance screens already refuse non-ADMITTED admissions — to be confirmed in code).

## Proposed design (new tables, old ones kept)

### New tables (migration — needs your OK)
- `ip_discharge_entries` — one per admission: `admission_id` (unique), `campus_id`, `discharge_type` (existing 8), `discharged_at` (the date/time typed), `entered_by/at`, `summary_status` (PENDING / APPROVED), `billing_status` (PENDING / DONE / NOT_REQUIRED), `receipt_status` (PENDING / DONE / NOT_REQUIRED), `credit_status` (NONE / PENDING / COLLECTED), `credit_amount` (DECIMAL). Never deleted; a wrong entry is corrected by a reversal with a reason (admission goes back to ADMITTED, bed is **not** re-taken automatically — see decision 3).
- `ip_discharge_summaries` — one per admission, editable until approved: the summary sections now on `ip_discharges`, `approved_by/at`. Can exist before the entry.
- `ip_credit_collections` — the payments collected later against a credit discharge bill (amount, mode, reference, receipt no., who, when). Append-only; cancel with a reason.
- `ip_admissions` gets no new column (status DISCHARGED and discharged_at already exist).

The old `ip_discharges` / clearances stay for history; the old Discharge screens leave the menu.

### Screens
| Menu | Screen | Notes |
|---|---|---|
| Discharge entry | admitted-patient list (reuses `AdmissionTable` + filters) + **Discharge** column → modal (above). Below: a tab "Discharged — pending" listing entries with their three step badges. |
| Discharge summary | list of admitted + discharged patients with summary status; open one to write, **Save** any time; **Approve** enabled only when a discharge entry exists. Print stays. |
| Discharge billing | existing screen, now works on a discharged patient; completing the bill sets `billing_status=DONE`; cash patients then wait for **receipt**; credit patients: `credit_status=PENDING`, `receipt_status=NOT_REQUIRED`, all complete. |
| Pending credit collection | list of credit discharge bills with balance; **Collect** → payment (mode, reference) → receipt print. |

### Rules
- Entry modal: the pending requests it lists are the real open ones (medicine orders awaiting issue, medicine returns not yet processed, investigation orders `ORDERED`, service orders pending). **Save is refused while any is pending** — cancel each or "Cancel all pending" first (each cancel audited with a reason). Date/time cannot be before admission or in the future.
- Save, in one transaction: insert entry, mark admission DISCHARGED, release the bed, finalize room rent up to the entered date/time, audit.
- Approve summary: needs the summary required sections written and a discharge entry.
- Credit = admission `insurance_type` is not CASH.
- Permissions: reuse `IP.DISCHARGE.*` (ADD for entry and summary, APPROVE.ADD for approval); new `IP.CREDITCOLL.ACCESS/VIEW/ADD` for the credit screen — to be added to the catalogue.

## Decisions I need
1. **Migration approval** for the three tables above (CLAUDE.md: schema changes need approval).
2. **Pending requests list:** I will include medicine orders awaiting issue, medicine return requests, ORDERED investigations and pending service orders. Anything else to include?
3. **Wrong discharge entry:** allow a reversal (reopens the admission, asks for a reason) — or none, fix by admin only?
4. **Cash patient with balance still unpaid at receipt:** receipt step done only when the balance is zero (recommended), or whenever any receipt is made?
5. **Existing discharged/in-progress data** (old `ip_discharges` rows): leave as is and not show in the new lists (recommended).

## Build order after approval
migration → entry service/repo/modal list → summary menu → discharge billing on discharged admissions + status updates → credit collection screen → nav/permissions → tests written (not run) → Version.MD.
