# IP Service entry screen redesign

Status: approved and built (2026-12-11).

## Intent
The service desk sees what was entered, day by day, and adds a new entry with the patient's details beside the lines.

## Main screen (IP → Service entry)

```
Service entry
[IP no / UHID ______] [Add service entry] [IP admission list] [Orders waiting (3)]

From [11/12/2026]  To [11/12/2026]
| Date, time | Service # | IP no | UHID | Patient | Total | Entered by | Edit | Delete |
```

- The description line under the heading, the "Admissions" card and the "Orders waiting" card are removed.
- The list has one row per Service #. It starts on today; the range is limited to 31 days and the list is paged.
- **IP admission list** opens a dialog of admitted patients, searched by IP no, UHID, name, mobile, address, ward / room / bed. Picking one opens Add service entry.
- **Orders waiting** opens a dialog of the orders not yet entered, with "Enter service" and cancel.

## Add service entry

```
| Lines (left)                                  | Patient and doctor (right)      |
| Service | Doctor | Time | Qty | Amount | Disc | Name, IP no, UHID, age / sex    |
| ...                                           | Mobile, address, ward / bed     |
| Total                     [Save] [Clear]      | Consultant, admitting doctor,   |
|                                               | department, admitted on         |
| Earlier entries of this admission (below)     |                                 |
```

- All current line fields stay. "Rate" is labelled **Amount**: it fills from the procedure, can be changed inside the procedure's limits, and the line total is quantity × amount.
- On narrow screens the patient card moves above the lines.
- "Order a service" stays on this view.

## Edit and delete
- **Delete** cancels every standing line of the entry with one reason (right `IP.SERVICE.CANCEL.ADD`).
- **Edit** opens the entry's lines in a dialog over the list. Saving asks for a reason, cancels the old entry and creates a new one with a new Service #, in one transaction: if the new lines are refused, nothing is cancelled. Needs the cancel and add rights, plus the discount right if the entry has a discount.
- Both only while the patient is still admitted. Nothing is removed from the record.

## Approaches considered for Edit
1. Cancel and re-enter (**chosen**): full history, no database change; the Service # changes.
2. Change lines under the same Service #: keeps the number, needs new server logic.
3. No Edit, delete only: simplest, but the desk retypes.

## Decisions made by the builder (correct if wrong)
- Doctor visit entries stay on the Visit entry screen and are not in this list.
- Lines saved before Service # numbering are not in the list; they still show on the admission's services page.
- "Ward" means the room / bed and nursing station of the patient's current bed.
- Anyone who may view services will see the patient's mobile and address in the dialog and the card.

## Not changing
No new tables or permissions. The admission's own services page keeps working.

## Change (2026-12-11): no orders

Service entry records services already done. The ordering UI, the "Orders waiting" list and the Service entry policy setting are removed, and a waiting order no longer blocks a discharge. The order table, the service methods and permission codes stay.
